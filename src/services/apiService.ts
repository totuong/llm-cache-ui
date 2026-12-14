import type {
  ChatRequest,
  ChatResponse,
  ChatHistory,
  CacheResponseDTO,
  SystemStatusDTO,
  VllmMetricsDTO,
  ResponseObject,
  RegisterRequest,
  LoginRequest,
  AuthData,
} from '../types/api'
import type {
  BenchmarkComparison,
  BenchmarkGroup,
  BenchmarkGroupRequest,
  BenchmarkMode,
  InferenceTrace,
  TraceEvent,
  TracePage,
} from '../types/observability'

// Base URL configuration (supports VITE_API_BASE_URL or relative '/api/v1' for Vite proxy)
function getApiBaseUrl(): string {
  const envUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
  return envUrl.endsWith('/api/v1') ? envUrl : envUrl + '/api/v1'
}

const API_BASE_URL = getApiBaseUrl()

const DEFAULT_HEADERS: Record<string, string> = {
  'ngrok-skip-browser-warning': '69420',
}

// 401 Unauthorized callback registration
type UnauthorizedCallback = () => void
let onUnauthorizedHandler: UnauthorizedCallback | null = null

export function setUnauthorizedHandler(handler: UnauthorizedCallback) {
  onUnauthorizedHandler = handler
}

export function getAuthToken(): string | null {
  return localStorage.getItem('accessToken')
}

export function getAuthHeaders(): Record<string, string> {
  const token = getAuthToken()
  const headers: Record<string, string> = {
    ...DEFAULT_HEADERS,
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }
  return headers
}

function handle401Unauthorized() {
  localStorage.removeItem('accessToken')
  if (onUnauthorizedHandler) {
    onUnauthorizedHandler()
  }
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public traceId?: string | null) {
    super(message)
  }
}

async function requireSuccess(response: Response, notFound?: string) {
  if (response.ok) return
  if (response.status === 401) {
    handle401Unauthorized()
    throw new ApiError(401, 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
  }
  const payload = await response.json().catch(() => null)
  const message = (response.status === 404 ? notFound : undefined)
    || payload?.message || payload?.detail || `Máy chủ trả về HTTP ${response.status}.`
  throw new ApiError(response.status, message, response.headers.get('X-Trace-Id'))
}

async function readData<T>(response: Response, notFound?: string): Promise<T> {
  await requireSuccess(response, notFound)
  const result: ResponseObject<T> = await response.json()
  if (result.status === 'ERROR') throw new Error(result.message)
  return result.data
}

/**
 * Fast health check helper to test if Spring Boot backend is reachable
 */
export async function checkBackendHealth(): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 4000)

    const res = await fetch(`${API_BASE_URL}/system`, {
      method: 'GET',
      headers: { ...DEFAULT_HEADERS },
      signal: controller.signal,
    })
    clearTimeout(timeoutId)
    return res.ok
  } catch (err) {
    return false
  }
}

/**
 * 1. Register User (/api/v1/auth/register)
 */
export async function registerUser(
  request: RegisterRequest
): Promise<AuthData> {
  const payload: Record<string, string> = {
    username: request.username.trim(),
    password: request.password,
  }
  if (request.email && request.email.trim()) {
    payload.email = request.email.trim()
  }

  const res = await fetch(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: { ...DEFAULT_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  let json: ResponseObject<AuthData> | null = null
  try {
    json = await res.json()
  } catch { }

  if (!res.ok || json?.status === 'ERROR') {
    const errorMsg = json?.message || `Đăng ký thất bại (Mã phản hồi: ${res.status})`
    throw new Error(errorMsg)
  }

  return json!.data
}

/**
 * 2. Login User (/api/v1/auth/login)
 */
export async function loginUser(
  request: LoginRequest
): Promise<AuthData> {
  const res = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { ...DEFAULT_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: request.username.trim(),
      password: request.password,
    }),
  })

  let json: ResponseObject<AuthData> | null = null
  try {
    json = await res.json()
  } catch { }

  if (!res.ok || json?.status === 'ERROR') {
    if (res.status === 401) {
      throw new Error(json?.message || 'Tài khoản hoặc mật khẩu không chính xác')
    }
    const errorMsg = json?.message || `Đăng nhập thất bại (Mã phản hồi: ${res.status})`
    throw new Error(errorMsg)
  }

  return json!.data
}

/**
 * 3. Call Synchronous Chat API (/api/v1/chat) 🔒
 */
export async function sendChatRequest(request: ChatRequest, signal?: AbortSignal): Promise<ChatResponse> {
  return readData(await fetch(API_BASE_URL + '/chat', {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  }))
}

/** Read execution SSE frames from a single POST. The caller owns cancellation and recovery. */
export async function streamChatRequest(
  request: ChatRequest,
  onEvent: (event: TraceEvent) => void,
  signal: AbortSignal,
) {
  const response = await fetch(API_BASE_URL + '/chat/stream?events=execution', {
    method: 'POST',
    headers: {
      ...getAuthHeaders(),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(request),
    signal,
  })

  await requireSuccess(response)
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new Error('Máy chủ không trả về luồng SSE.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const frames = pending.split(/\r?\n\r?\n/)
      pending = frames.pop() ?? ''
      for (const frame of frames) {
        const data = frame.split(/\r?\n/)
          .filter(line => line.startsWith('data:'))
          .map(line => line.slice(5).replace(/^ /, ''))
          .join('\n')
        if (data) onEvent(JSON.parse(data) as TraceEvent)
      }
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function fetchTrace(traceId: string, signal?: AbortSignal): Promise<InferenceTrace> {
  return fetch(API_BASE_URL + '/traces/' + encodeURIComponent(traceId), {
    headers: getAuthHeaders(),
    signal,
  }).then(response => readData(response, 'Không tìm thấy thông tin thực thi.'))
}

export function fetchTracePage(groupId: string, cacheMode: BenchmarkMode, page: number, signal?: AbortSignal, traceStartTime?: string): Promise<TracePage> {
  const query = new URLSearchParams({ benchmarkGroupId: groupId, cacheMode, page: String(page), size: '20' })
  const startTimeMs = traceStartTime ? Date.parse(traceStartTime) : NaN
  if (Number.isFinite(startTimeMs)) {
    query.set('from', new Date(startTimeMs - 1).toISOString())
    query.set('to', new Date(startTimeMs + 1).toISOString())
  }
  return fetch(API_BASE_URL + '/traces?' + query, { headers: getAuthHeaders(), signal }).then(response => readData(response))
}

export function createBenchmarkGroup(group: BenchmarkGroupRequest): Promise<BenchmarkGroup> {
  return fetch(API_BASE_URL + '/benchmark/groups', {
    method: 'POST',
    headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(group),
  }).then(response => readData(response))
}

export function fetchBenchmarkGroup(groupId: string, signal?: AbortSignal): Promise<BenchmarkGroup> {
  return fetch(API_BASE_URL + '/benchmark/groups/' + encodeURIComponent(groupId), {
    headers: getAuthHeaders(),
    signal,
  }).then(response => readData(response, 'Không tìm thấy nhóm benchmark.'))
}

export function compareBenchmark(groupId: string, withoutTraceId: string, withTraceId: string, signal?: AbortSignal): Promise<BenchmarkComparison> {
  const query = new URLSearchParams({ groupId, withoutTraceId, withTraceId })
  return fetch(API_BASE_URL + '/benchmark/comparison?' + query, {
    headers: getAuthHeaders(),
    signal,
  }).then(response => readData(response, 'Không tìm thấy cặp lượt chạy đã lưu trong nhóm.'))
}

export async function downloadTrace(traceId: string, format: 'JSON' | 'CSV') {
  const response = await fetch(API_BASE_URL + '/traces/' + encodeURIComponent(traceId) + '/export?format=' + format, {
    headers: getAuthHeaders(),
  })
  await requireSuccess(response, 'Không tìm thấy thông tin thực thi.')
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = 'trace-' + traceId + '.' + format.toLowerCase()
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
/**
 * 5. Fetch Logged-in User's Personal Chat History (/api/v1/chat/history/me) 🔒
 */
export async function fetchMyChatHistory(): Promise<ChatHistory[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/chat/history/me`, {
      headers: { ...getAuthHeaders() },
    })

    if (res.status === 401) {
      handle401Unauthorized()
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
    }

    if (res.status === 403) {
      console.warn('[Chat History] Máy chủ trả về HTTP 403 Forbidden cho /api/v1/chat/history/me (Tài khoản hiện tại chưa có quyền USER/ADMIN trên backend).')
      return []
    }

    if (!res.ok) {
      console.warn(`[Chat History] Máy chủ phản hồi mã ${res.status}`)
      return []
    }

    const result: ResponseObject<ChatHistory[]> = await res.json()
    if (result.status === 'ERROR') {
      console.warn('[Chat History] Lỗi từ API:', result.message)
      return []
    }
    return result.data || []
  } catch (err: any) {
    if (err?.message?.includes('401')) throw err
    console.warn('[Chat History] Không thể đồng bộ lịch sử cá nhân:', err?.message || err)
    return []
  }
}

/**
 * 6. Fetch Entire Chat History (Admin / All) (/api/v1/chat/history) 🔒
 */
export async function fetchChatHistory(
  limit: number = 50
): Promise<ChatHistory[]> {
  try {
    const res = await fetch(`${API_BASE_URL}/chat/history?limit=${limit}`, {
      headers: { ...getAuthHeaders() },
    })

    if (res.status === 401) {
      handle401Unauthorized()
      throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.')
    }

    if (res.status === 403) {
      console.warn('[Chat History] Máy chủ trả về HTTP 403 Forbidden cho /api/v1/chat/history (Yêu cầu quyền ADMIN trên backend).')
      return []
    }

    if (!res.ok) return []
    const result: ResponseObject<ChatHistory[]> = await res.json()
    if (result.status === 'ERROR') return []
    return result.data || []
  } catch (err: any) {
    if (err?.message?.includes('401')) throw err
    console.warn('[Chat History] Không thể tải toàn bộ lịch sử:', err?.message || err)
    return []
  }
}

/**
 * 7. Fetch vLLM Engine Prometheus Metrics (/api/v1/metrics)
 */
export async function fetchVllmMetrics(): Promise<VllmMetricsDTO> {
  const res = await fetch(`${API_BASE_URL}/metrics`, {
    headers: { ...DEFAULT_HEADERS },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to fetch vLLM metrics`)
  const result: ResponseObject<VllmMetricsDTO> = await res.json()
  if (result.status === 'ERROR') throw new Error(result.message)
  return result.data
}

/**
 * 8. Fetch LMCache Statistics (/api/v1/cache)
 */
export async function fetchCacheStats(): Promise<CacheResponseDTO> {
  const res = await fetch(`${API_BASE_URL}/cache`, {
    headers: { ...DEFAULT_HEADERS },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to fetch LMCache stats`)
  const result: ResponseObject<CacheResponseDTO> = await res.json()
  if (result.status === 'ERROR') throw new Error(result.message)
  return result.data
}

/**
 * 9. Reset LMCache Statistics (/api/v1/cache - DELETE)
 */
export async function resetCacheStats(): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/cache`, {
    method: 'DELETE',
    headers: { ...DEFAULT_HEADERS },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to reset cache stats`)
}

/**
 * 10. Fetch System Health & Engine Status (/api/v1/system)
 */
export async function fetchSystemStatus(): Promise<SystemStatusDTO> {
  const res = await fetch(`${API_BASE_URL}/system`, {
    headers: { ...DEFAULT_HEADERS },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}: Failed to fetch system status`)
  const result: ResponseObject<SystemStatusDTO> = await res.json()
  if (result.status === 'ERROR') throw new Error(result.message)
  return result.data
}
