import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useCacheStore } from './cache'
import { useAuthStore } from './auth'
import {
  checkBackendHealth,
  sendChatRequest,
  fetchChatHistory,
  fetchMyChatHistory,
  streamChatRequest,
  fetchTrace,
  ApiError,
} from '../services/apiService'
import type { VllmMetricsDTO, UsageInfo, ChatHistory } from '../types/api'
import type { ChatRequest } from '../types/api'
import type { BenchmarkGroup, InferenceTrace, TraceEvent } from '../types/observability'

export interface Message {
  id: string
  sender: 'user' | 'assistant'
  content: string
  timestamp: string
  isError?: boolean
  errorMessage?: string
  traceId?: string
  trace?: Partial<InferenceTrace>
  traceSaved?: boolean
  traceFetched?: boolean
  persistenceUnconfirmed?: boolean
  turnState?: 'streaming' | 'completed' | 'failed' | 'stopped' | 'disconnected'
  request?: ChatRequest
  canSendPlain?: boolean
  ownerId?: number | null
  cacheStatus: {
    hit: boolean
    similarity?: number
    latency: number
    tokens: number
    executionTimeMs?: number
    cacheHitRatioPercentage?: number
    vllmMetrics?: VllmMetricsDTO
    usage?: UsageInfo
  } | null
}

export interface ChatSession {
  id: string
  title: string
  messages: Message[]
  modelId: string
  createdAt: string
  backendSessionId?: string
  benchmarkGroup?: BenchmarkGroup
}

export interface LLMModel {
  id: string
  name: string
  provider: string
  description: string
  icon: string
}

function localId() {
  return crypto.getRandomValues(new Uint32Array(4)).join('-')
}

export const useChatStore = defineStore('chat', () => {
  const cacheStore = useCacheStore()
  const authStore = useAuthStore()

  // Connection & API state
  const isBackendLive = ref<boolean>(false)
  const apiMode = ref<'live' | 'mock'>('live')
  const isSyncingHistory = ref<boolean>(false)

  // Available models (Only Qwen/Qwen2.5-1.5B-Instruct backend model)
  const models = ref<LLMModel[]>([
    {
      id: 'Qwen/Qwen2.5-1.5B-Instruct',
      name: 'Qwen 2.5 1.5B (LMCache + vLLM)',
      provider: 'Backend vLLM Engine + LMCache',
      description: 'Mô hình chính thức chạy thực tế với kỹ thuật Prefix Caching & KV Cache GPU.',
      icon: 'pi pi-bolt',
    }
  ])

  const selectedModelId = ref<string>('Qwen/Qwen2.5-1.5B-Instruct')
  const sessions = ref<ChatSession[]>([])
  const activeSessionId = ref<string | null>(null)
  const isTyping = ref<boolean>(false)
  let activeTurn: { sessionId: string; controller: AbortController } | undefined
  const canStop = computed(() => isTyping.value && activeTurn?.sessionId === activeSessionId.value)
  const searchFilter = ref<string>('')

  // Recommended prompt cards for HUST students
  const recommendations = ref([
    {
      title: 'Prefix Caching LMCache',
      desc: 'Giải thích kỹ thuật Prefix Caching trong LMCache và vLLM',
      prompt: 'Giải thích kỹ thuật Prefix Caching trong LMCache và vLLM?'
    },
    {
      title: 'Đăng ký Tốt nghiệp',
      desc: 'Hướng dẫn quy trình nộp đồ án tốt nghiệp tại HUST',
      prompt: 'Quy trình và thời hạn đăng ký bảo vệ đồ án tốt nghiệp CNTT HUST gồm các bước nào?'
    },
    {
      title: 'Tối ưu hóa Cache LLM',
      desc: 'Giải thích kỹ thuật Semantic Caching trong luận văn',
      prompt: 'Trình bày cách triển khai Semantic Caching cho LLM và lợi ích của nó đối với chi phí API.'
    },
    {
      title: 'Quy chuẩn viết Báo cáo',
      desc: 'Quy chuẩn trình bày quyển luận văn đại học HUST',
      prompt: 'Quy chuẩn định dạng font chữ, giãn dòng và cấu trúc bìa đồ án tốt nghiệp của HUST như thế nào?'
    }
  ])

  const activeSession = computed(() => {
    return sessions.value.find(s => s.id === activeSessionId.value) || null
  })

  const filteredSessions = computed(() => {
    if (!searchFilter.value.trim()) return sessions.value
    const filter = searchFilter.value.toLowerCase()
    return sessions.value.filter(s => s.title.toLowerCase().includes(filter))
  })

  function saveToStorage() {
    try {
      localStorage.setItem('hust_chats_history', JSON.stringify({
        sessions: sessions.value.map(session => ({
          ...session,
          messages: session.messages.map(message => ({ ...message, trace: undefined, traceFetched: undefined })),
        })),
        activeSessionId: activeSessionId.value,
        selectedModelId: selectedModelId.value,
        apiMode: apiMode.value,
      }))
    } catch (error) {
      console.warn('Không thể lưu lịch sử Chat trên thiết bị.', error)
    }
  }

  function createNewSession(benchmarkGroup?: BenchmarkGroup) {
    // 1. If active session is already empty, just keep active session
    if (!benchmarkGroup && activeSession.value && !activeSession.value.benchmarkGroup && activeSession.value.messages.length === 0) {
      return activeSession.value
    }

    // 2. If any existing session is empty, switch to that empty session
    const existingEmpty = !benchmarkGroup && sessions.value.find(s => !s.benchmarkGroup && s.messages.length === 0)
    if (existingEmpty) {
      activeSessionId.value = existingEmpty.id
      saveToStorage()
      return existingEmpty
    }

    // 3. Otherwise, create a new session
    const newId = 'session_' + localId()
    const newSess: ChatSession = {
      id: newId,
      title: benchmarkGroup ? 'Chat benchmark' : 'Đoạn chat mới',
      messages: [],
      modelId: benchmarkGroup?.model ?? selectedModelId.value,
      createdAt: new Date().toISOString(),
      benchmarkGroup,
    }
    sessions.value.unshift(newSess)
    activeSessionId.value = newId
    saveToStorage()
    return newSess
  }

  // Initialize from LocalStorage
  const storedChat = localStorage.getItem('hust_chats_history')
  if (storedChat) {
    try {
      const parsed = JSON.parse(storedChat)
      sessions.value = parsed.sessions || []
      activeSessionId.value = parsed.activeSessionId || null
      
      const validModel = 'Qwen/Qwen2.5-1.5B-Instruct'
      selectedModelId.value = (parsed.selectedModelId && parsed.selectedModelId.includes('Qwen')) 
        ? parsed.selectedModelId 
        : validModel

      // Sanitize all legacy sessions that may have 'hust-gpt-4o'
      sessions.value.forEach(s => {
        if (!s.benchmarkGroup && (!s.modelId || !s.modelId.includes('Qwen'))) {
          s.modelId = validModel
        }
        s.messages.forEach(message => {
          if (message.turnState === 'streaming') message.turnState = 'disconnected'
        })
      })
      apiMode.value = 'live'

      // Clean up multiple empty sessions from legacy state
      let emptyCount = 0
      sessions.value = sessions.value.filter(s => {
        if (!s.benchmarkGroup && s.messages.length === 0) {
          emptyCount++
          return emptyCount === 1 // keep only 1 empty session max
        }
        return true
      })
      saveToStorage()
    } catch (e) {
      console.error('Failed to parse chat history', e)
    }
  }

  // If no sessions, create one default
  if (!activeSession.value && sessions.value[0]) {
    activeSessionId.value = sessions.value[0].id
  }
  if (sessions.value.length === 0) {
    createNewSession()
  }

  async function checkHealth(): Promise<boolean> {
    if (cacheStore.isBackendLive) {
      isBackendLive.value = true
      return true
    }
    const alive = await checkBackendHealth()
    isBackendLive.value = alive
    return alive
  }

  function selectSession(id: string) {
    activeSessionId.value = id
    const sess = sessions.value.find(s => s.id === id)
    if (sess) {
      if (!sess.benchmarkGroup) selectedModelId.value = sess.modelId
    }
    saveToStorage()
  }

  function renameSession(id: string, newTitle: string) {
    const sess = sessions.value.find(s => s.id === id)
    if (sess) {
      sess.title = newTitle.trim() || 'Không có tiêu đề'
      saveToStorage()
    }
  }

  function deleteSession(id: string) {
    sessions.value = sessions.value.filter(s => s.id !== id)
    if (activeSessionId.value === id) {
      const firstSess = sessions.value[0]
      if (firstSess) {
        activeSessionId.value = firstSess.id
      } else {
        createNewSession()
      }
    }
    saveToStorage()
  }

  /**
   * Sync chat history stored in PostgreSQL database into Pinia store sessions
   * Uses /api/v1/chat/history/me for logged-in user or /api/v1/chat/history?limit=50 for guest/admin
   */
  async function syncHistoryFromBackend(): Promise<number> {
    isSyncingHistory.value = true
    try {
      const ownerId = authStore.userId
      const token = authStore.token
      const previousSessionId = activeSessionId.value
      const histories: ChatHistory[] = authStore.isLoggedIn
        ? await fetchMyChatHistory()
        : await fetchChatHistory(50)

      if (authStore.token !== token) return 0
      if (histories && histories.length > 0) {
        const dbSessionId = ownerId == null ? 'session_postgres_history' : 'session_postgres_history_' + ownerId
        let dbSess = sessions.value.find(s => s.id === dbSessionId)

        // API returns createdAt DESC; reverse to order chronologically in conversation
        const chronological = [...histories].reverse()

        const mappedMessages: Message[] = chronological.flatMap(h => [
          {
            id: `msg_pg_${h.id}_u`,
            sender: 'user',
            content: h.prompt,
            timestamp: h.createdAt || new Date().toISOString(),
            cacheStatus: null,
          },
          {
            id: `msg_pg_${h.id}_a`,
            sender: 'assistant',
            content: h.response,
            traceId: h.traceId ?? undefined,
            ownerId,
            timestamp: h.createdAt || new Date().toISOString(),
            cacheStatus: {
              hit: (h.cacheHitRatioPercentage || 0) > 50 || (h.cachedTokens || 0) > 0,
              latency: (h.executionTimeMs ?? 0) / 1000,
              tokens: h.totalTokens ?? 0,
              executionTimeMs: h.executionTimeMs,
              cacheHitRatioPercentage: h.cacheHitRatioPercentage,
              usage: {
                promptTokens: h.promptTokens,
                completionTokens: h.completionTokens,
                totalTokens: h.totalTokens,
                cachedTokens: h.cachedTokens,
                cacheHitRatioPercentage: h.cacheHitRatioPercentage,
              },
            },
          },
        ])

        const sessionTitle = authStore.isLoggedIn
          ? `Lịch sử của ${authStore.username || 'tôi'}`
          : 'Lịch sử PostgreSQL (DB)'

        if (!dbSess) {
          dbSess = {
            id: dbSessionId,
            title: sessionTitle,
            messages: mappedMessages,
            modelId: selectedModelId.value,
            createdAt: new Date().toISOString(),
          }
          sessions.value.unshift(dbSess)
        } else {
          dbSess.title = sessionTitle
          dbSess.messages = mappedMessages
        }

        if (activeSessionId.value === previousSessionId && !activeSession.value?.benchmarkGroup
          && !activeSession.value?.messages.length) activeSessionId.value = dbSessionId
        saveToStorage()
        return histories.length
      }
      return 0
    } catch (err) {
      console.warn('Could not sync history from backend:', err)
      return 0
    } finally {
      isSyncingHistory.value = false
    }
  }

  // Fallback Knowledge Base for Offline / Demo Mode
  const knowledgeBase: Array<{ keywords: string[]; response: string }> = [
    {
      keywords: ['prefix caching', 'lmcache', 'vllm', 'kv cache', 'giải thích', 'explain'],
      response: `**Giải thích Kỹ thuật Prefix Caching trong LMCache & vLLM Engine:**\n\n1. **Khái niệm Prefix Caching**: Khi xử lý nhiều truy vấn có phần mở đầu (System Prompt, Context, hoặc tài liệu tham khảo) giống nhau, vLLM kết hợp với LMCache sẽ lưu trữ các trạng thái **Key-Value (KV) Cache** của các token đó trực tiếp trên bộ nhớ GPU/Host RAM.\n2. **Tái sử dụng KV Cache**: Thay vì phải thực hiện bước tính toán lại prompt (Prefill phase) tốn tài nguyên GPU đối với các đoạn text lặp lại, vLLM chỉ cần tải lại trạng thái KV Cache đã lưu từ trước.\n3. **Lợi ích Vượt trội**:\n   - **Giảm Time To First Token (TTFT)**: Thời gian nhận được token đầu tiên giảm tới 70-90% (từ vài giây xuống vài miligiây).\n   - **Tiết kiệm tài nguyên GPU**: Tăng throughput (số lượng request/giây) cho cùng một hạ tầng server vLLM.\n   - **Tối ưu chi phí API**: Tiết kiệm tổng số Tokens cần xử lý tính toán thực tế.\n\n*Hệ thống Backend Spring Boot của bạn đang kết nối trực tiếp với vLLM Engine để tính toán các chỉ số Prefix Cache Hit Ratio này!*`
    },
    {
      keywords: ['quy trình', 'đăng ký', 'đồ án tốt nghiệp', 'thủ tục', 'bảo vệ', 'graduation', 'registration'],
      response: `**Quy trình đăng ký và bảo vệ Đồ án tốt nghiệp (ĐATN) tại Trường CNTT&TT - Bách Khoa Hà Nội:**\n\n1. **Đăng ký đề tài**: Thực hiện trên hệ thống Quản lý đào tạo (SIS) vào tuần đầu tiên của học kỳ tốt nghiệp. Sinh viên cần điền thông tin đề tài và giảng viên hướng dẫn (GVHD).\n2. **Phê duyệt**: GVHD duyệt đề tài online trên SIS.\n3. **Thực hiện**: SV tiến hành nghiên cứu dưới sự chỉ đạo của GVHD trong 15-18 tuần. Hàng tuần phải gặp GVHD báo cáo tiến độ.\n4. **Nộp hồ sơ bảo vệ**: SV chuẩn bị các tài liệu gồm: Quyển báo cáo ĐATN (theo mẫu HUST), Bản nhận xét của GVHD (có chữ ký), Tờ quét đạo văn (mức trùng lặp cho phép dưới 20%).\n5. **Thông qua & Phản biện**: Bộ môn cử giảng viên phản biện chấm chéo quyển báo cáo.\n6. **Hội đồng chấm**: SV trình chiếu PowerPoint và demo phần mềm (nếu có) trước hội đồng chấm ĐATN gồm 3-5 thành viên.\n\n*Chúc bạn hoàn thành xuất sắc đồ án của mình!*`
    },
    {
      keywords: ['semantic caching', 'cách triển khai', 'llm cache', 'vector database', 'implement'],
      response: `**Cách triển khai Semantic Caching cho mô hình ngôn ngữ lớn (LLM):**\n\n1. **Sử dụng Embedding Model**: Khi người dùng gửi câu hỏi (Prompt $Q_{new}$), ta chuyển đổi nó thành một vector số thực (Embedding Vector $V_{new}$) bằng các mô hình embedding.\n2. **Tìm kiếm Vector tương tự**: Sử dụng cơ sở dữ liệu vector (như Redis, Milvus, Chroma, pgvector) để so sánh $V_{new}$ với các vector câu hỏi đã được lưu trong Cache từ trước.\n3. **Độ tương tự Cosine (Cosine Similarity)**: Đo khoảng cách góc giữa hai vector.\n   - Công thức: $Sim(V_1, V_2) = \\frac{V_1 \\cdot V_2}{||V_1|| \\, ||V_2||}$\n4. **Quyết định Hit/Miss**:\n   - **Nếu $Sim \\ge \\text{Threshold}$ (ví dụ 0.82)**: Xác định là **Cache Hit**. Trả về trực tiếp câu trả lời $A_{cached}$ tương ứng. Tốc độ phản hồi cực nhanh (~50ms) và không tốn phí API LLM.\n   - **Nếu $Sim < \\text{Threshold}$**: Xác định là **Cache Miss**. Gửi prompt tới API LLM để sinh câu trả lời mới, sau đó lưu cặp vector và câu trả lời $(V_{new}, Q_{new}, A_{new})$ vào Vector DB.`
    },
    {
      keywords: ['font chữ', 'giãn dòng', 'quy chuẩn', 'luận văn', 'định dạng', 'formatting', 'standards', 'cover'],
      response: `**Quy chuẩn định dạng báo cáo ĐATN chuẩn của Đại học Bách Khoa Hà Nội:**\n\n* **Phông chữ**: Times New Roman, cỡ chữ 13pt (hệ soạn thảo Unicode).\n* **Giãn dòng (Line spacing)**: Cài đặt ở chế độ 1.3 - 1.5 lines.\n* **Giãn đoạn (Paragraph spacing)**: Trước (Before) 6pt, Sau (After) 6pt.\n* **Căn lề (Page setup)**: Lề trên: 2.0 - 2.5 cm; Lề dưới: 2.0 - 2.5 cm; Lề trái: 3.0 - 3.5 cm; Lề phải: 1.5 - 2.0 cm.\n* **Đánh số trang**: Số trang được đánh ở giữa, phía dưới mỗi trang.`
    },
    {
      keywords: ['code', 'javascript', 'node.js', 'python', 'redis', 'sample code', 'caching setup', 'mã mẫu'],
      response: `**Mã mẫu triển khai Redis Caching đơn giản cho API Node.js / Python:**\n\n\`\`\`javascript\nconst express = require('express');\nconst Redis = require('ioredis');\nconst redis = new Redis(); // Redis local connection\n\nconst app = express();\napp.use(express.json());\n\napp.post('/api/chat', async (req, res) => {\n  const { prompt } = req.body;\n  const cacheKey = \`cache:prompt:\${prompt.trim().toLowerCase()}\`;\n  \n  // Check cache\n  const cachedResponse = await redis.get(cacheKey);\n  if (cachedResponse) {\n    return res.json({\n      response: cachedResponse,\n      cacheStatus: { hit: true, latencyMs: 5 }\n    });\n  }\n  \n  // Cache Miss -> Call LLM Engine\n  const llmResponse = await callLLMEngine(prompt);\n  await redis.set(cacheKey, llmResponse, 'EX', 3600); // 1 hr TTL\n  \n  return res.json({\n    response: llmResponse,\n    cacheStatus: { hit: false, latencyMs: 1250 }\n  });\n});\n\`\`\``
    }
  ]

  function generateFallbackResponse(prompt: string, modelName: string): string {
    return `Cảm ơn bạn đã gửi câu hỏi tới **LLM-HUST Assistant** (mô hình ${modelName}).\n\nPhản hồi tự động cho prompt:\n> "${prompt}"\n\nHệ thống đã tiếp nhận dữ liệu và sẵn sàng kết nối trực tiếp với backend Spring Boot (LMCache + vLLM Engine) qua cổng \`http://localhost:8080/api/v1\`. Mọi câu hỏi và câu trả lời trong phiên giao tiếp sẽ được tự động lưu vào PostgreSQL database (\`chat_history\`) và tính toán các chỉ số Prefix Cache Hit Ratio theo thời gian thực.`
  }

  function startBenchmarkChat(group: BenchmarkGroup) {
    if (!authStore.isLoggedIn) {
      authStore.isAuthModalOpen = true
      return
    }
    const existing = sessions.value.find(session => session.benchmarkGroup?.groupId === group.groupId)
    if (existing) selectSession(existing.id)
    else createNewSession(group)
  }

  function stopMessage() {
    if (activeTurn?.sessionId === activeSessionId.value) activeTurn?.controller.abort()
  }

  watch(() => authStore.token, () => activeTurn?.controller.abort())

  function applyTrace(message: Message, trace: InferenceTrace, persisted = false) {
    if (trace.traceId !== message.traceId) return
    if (message.trace?.traceCompleteness?.chatTerminal && !trace.traceCompleteness.chatTerminal) return

    message.trace = trace
    if (persisted) message.persistenceUnconfirmed = false
    message.traceSaved = persisted || message.traceSaved

    switch (trace.executionStatus) {
      case 'COMPLETED':
        message.turnState = 'completed'
        message.errorMessage = undefined
        break
      case 'FAILED':
        message.turnState = 'failed'
        message.errorMessage ??= trace.traceCompleteness.errorCode ?? 'Lượt chạy đã thất bại.'
        break
      case 'CANCELLED':
        message.turnState = 'stopped'
        message.errorMessage = undefined
        break
    }
  }

  async function loadMessageTrace(message: Message, recover = false) {
    const traceId = message.traceId
    const token = authStore.token
    if (!traceId || !token || (message.ownerId != null && message.ownerId !== authStore.userId)) return

    const attempts = recover ? 3 : 1
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (authStore.token !== token || message.traceId !== traceId) return
      try {
        const trace = await fetchTrace(traceId, AbortSignal.timeout(5000))
        if (authStore.token !== token || message.traceId !== traceId) return
        if (message.traceSaved && message.trace?.traceCompleteness?.chatTerminal) return
        applyTrace(message, trace)
        message.traceFetched = true
        saveToStorage()
        if (trace.traceCompleteness.chatTerminal && !trace.traceCompleteness.systemSnapshotsPending) return
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404) || attempt === attempts - 1) throw error
      }
      if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)))
    }
  }

  async function sendMessage(content: string, plain = false, previousRequest?: ChatRequest) {
    const currentSession = activeSession.value
    const prompt = content.trim()
    if (!currentSession || !prompt || isTyping.value) return
    const session = currentSession

    const group = session.benchmarkGroup
    const groupId = plain ? undefined : (previousRequest?.benchmarkGroupId ?? group?.groupId)
    if (groupId && !authStore.isLoggedIn) {
      authStore.isAuthModalOpen = true
      return
    }

    const token = authStore.token
    const request: ChatRequest = {
      prompt,
      model: previousRequest?.model ?? group?.model,
      maxTokens: previousRequest?.maxTokens ?? group?.outputTokens,
      benchmarkGroupId: groupId,
      sessionId: session.backendSessionId,
    }
    const timestamp = new Date().toISOString()
    const messageId = localId()
    session.messages.push({
      id: messageId + '_u', sender: 'user', content: prompt, timestamp, cacheStatus: null,
    })
    if (session.messages.length === 1) {
      session.title = prompt.length > 38 ? prompt.slice(0, 38) + '…' : prompt
    }
    const message = ref<Message>({
      id: messageId + '_a', sender: 'assistant', content: '', timestamp, cacheStatus: null,
      request, turnState: 'streaming', ownerId: authStore.userId,
    }).value
    session.messages.push(message)

    const turn = { sessionId: session.id, controller: new AbortController() }
    activeTurn = turn
    isTyping.value = true
    const { signal } = turn.controller
    const eventIds = new Set<string>()
    let sequence = 0
    let requestId: string | undefined

    function releaseComposer() {
      if (activeTurn !== turn) return
      activeTurn = undefined
      isTyping.value = false
    }

    function finishResponse() {
      releaseComposer()
      saveToStorage()
      void cacheStore.refreshBackendMetrics()
    }

    function onEvent(event: TraceEvent) {
      if (signal.aborted || authStore.token !== token || eventIds.has(event.eventId)
        || event.sequence <= sequence) return
      if (message.traceId) {
        if (event.traceId !== message.traceId || event.requestId !== requestId) return
      } else if (event.eventType !== 'REQUEST_STARTED') {
        return
      }
      eventIds.add(event.eventId)
      sequence = event.sequence

      switch (event.eventType) {
        case 'REQUEST_STARTED':
          message.traceId = event.traceId
          requestId = event.requestId
          session.backendSessionId = event.data.sessionId
          message.trace = { ...event.data, traceId: event.traceId, requestId, benchmarkGroupId: groupId }
          saveToStorage()
          break
        case 'TOKEN_GENERATED':
          message.content += event.data.response
          break
        case 'STAGE_STARTED':
        case 'STAGE_UPDATED':
        case 'STAGE_COMPLETED': {
          const stages = message.trace?.executionStages ?? []
          const index = stages.findIndex(stage => stage.stageId === event.data.stageId)
          if (index === -1) stages.push(event.data)
          else stages[index] = { ...stages[index], ...event.data }
          message.trace = { ...message.trace, executionStages: stages }
          break
        }
        case 'CACHE_INFORMATION':
          message.trace = { ...message.trace, cacheInformation: event.data }
          break
        case 'METRICS_UPDATED':
          message.trace = { ...message.trace, performanceMetrics: event.data }
          break
        case 'REQUEST_COMPLETED':
          applyTrace(message, event.data)
          finishResponse()
          break
        case 'REQUEST_FAILED':
          message.turnState = 'failed'
          message.errorMessage = event.data.message || 'Lượt chạy đã thất bại.'
          finishResponse()
          break
        case 'TRACE_UPDATED':
          if (event.data.code === 'TRACE_PERSISTENCE_UNCONFIRMED') {
            message.persistenceUnconfirmed = true
          } else {
            const { systemMetricsSnapshots, traceCompleteness } = event.data
            message.trace = {
              ...message.trace,
              systemMetricsSnapshots: systemMetricsSnapshots ?? message.trace?.systemMetricsSnapshots,
              traceCompleteness: traceCompleteness && message.trace?.traceCompleteness
                ? { ...message.trace.traceCompleteness, ...traceCompleteness }
                : traceCompleteness ?? message.trace?.traceCompleteness,
            }
          }
          break
        case 'TRACE_COMPLETED':
          applyTrace(message, event.data, true)
          finishResponse()
          break
      }
    }

    saveToStorage()
    try {
      if (plain) {
        const response = await sendChatRequest(request, signal)
        if (!signal.aborted) {
          message.content = response.response
          message.traceId = response.traceId ?? undefined
          session.backendSessionId = response.sessionId ?? session.backendSessionId
          if (!message.traceId && response.executionTimeMs != null && response.usage?.totalTokens != null
            && response.usage.cachedTokens != null) {
            message.cacheStatus = {
              hit: response.usage.cachedTokens > 0,
              latency: response.executionTimeMs / 1000,
              tokens: response.usage.totalTokens,
              executionTimeMs: response.executionTimeMs,
              cacheHitRatioPercentage: response.usage.cacheHitRatioPercentage,
              usage: response.usage,
            }
          }
          message.turnState = 'completed'
          finishResponse()
        }
      } else {
        await streamChatRequest(request, onEvent, signal)
      }
      isBackendLive.value = true
    } catch (error) {
      if (!signal.aborted && message.turnState === 'streaming') {
        if (error instanceof ApiError) {
          message.traceId ??= error.traceId ?? undefined
          message.errorMessage = error.status === 503 && !plain
            ? 'Chế độ theo dõi thực thi hiện không khả dụng.'
            : error.message
          message.canSendPlain = error.status === 503 && !plain && !groupId
          message.turnState = 'failed'
        } else if (plain) {
          message.errorMessage = 'Không thể kết nối tới máy chủ.'
          message.turnState = 'failed'
        }
      }
    } finally {
      if (message.turnState === 'streaming') {
        message.turnState = signal.aborted ? 'stopped' : 'disconnected'
      }
      releaseComposer()
      saveToStorage()
    }

    if (token && token === authStore.token && message.traceId && !message.traceSaved) {
      await loadMessageTrace(message, true).catch(() => {
        if (message.turnState === 'completed' && !plain) message.persistenceUnconfirmed = true
      })
    }
  }

  function retryMessage(assistantMsgId: string, plain = false) {
    const messages = activeSession.value?.messages ?? []
    const index = messages.findIndex(item => item.id === assistantMsgId)
    if (index < 0) return
    const request = messages[index]?.request
    const prompt = request?.prompt ?? messages.slice(0, index).reverse().find(item => item.sender === 'user')?.content
    if (prompt) return sendMessage(prompt, plain, request)
  }
  function executeOfflineSimulation(userPrompt: string, assistantMsgId: string) {
    if (!activeSession.value) return
    const currentSession = activeSession.value

    const chosenModel = models.value.find(m => m.id === selectedModelId.value) || models.value[0]
    const modelName = chosenModel?.name || 'Qwen 2.5 1.5B'

    const cacheResult = cacheStore.queryCache(userPrompt)

    if (cacheResult && cacheResult.hit) {
      setTimeout(() => {
        const msgIndex = currentSession.messages.findIndex(m => m.id === assistantMsgId)
        const targetMsg = msgIndex !== -1 ? currentSession.messages[msgIndex] : undefined
        if (targetMsg) {
          targetMsg.content = cacheResult.response
          targetMsg.cacheStatus = {
            hit: true,
            similarity: cacheResult.similarity,
            latency: cacheResult.latency,
            tokens: Math.round(cacheResult.response.length / 4) + 10,
            cacheHitRatioPercentage: 85.5,
            executionTimeMs: Math.round(cacheResult.latency * 1000),
          }
        }
        isTyping.value = false
        saveToStorage()
      }, 250)
    } else {
      const originalLatency = parseFloat((1.5 + Math.random() * 1.5).toFixed(2))
      let responseText = ''
      const promptLower = userPrompt.toLowerCase()
      const matchedKB = knowledgeBase.find(item =>
        item.keywords.some(keyword => promptLower.includes(keyword))
      )

      responseText = matchedKB ? matchedKB.response : generateFallbackResponse(userPrompt, modelName)
      const totalTokens = Math.round(responseText.length / 4) + 15

      const words = responseText.split(' ')
      let currentWordIndex = 0
      const totalStreamTime = 1000
      const wordDelay = Math.max(15, Math.floor(totalStreamTime / words.length))

      const streamTimer = setInterval(() => {
        const msgIndex = currentSession.messages.findIndex(m => m.id === assistantMsgId)
        const targetMsg = msgIndex !== -1 ? currentSession.messages[msgIndex] : undefined
        if (!targetMsg) {
          clearInterval(streamTimer)
          return
        }

        if (currentWordIndex < words.length) {
          const currentContent = targetMsg.content
          const newChunk = (currentWordIndex === 0 ? '' : ' ') + words[currentWordIndex]
          targetMsg.content = currentContent + newChunk
          currentWordIndex++
        } else {
          clearInterval(streamTimer)
          targetMsg.cacheStatus = {
            hit: false,
            latency: originalLatency,
            tokens: totalTokens,
            executionTimeMs: Math.round(originalLatency * 1000),
            cacheHitRatioPercentage: 0,
          }
          cacheStore.insertCache(userPrompt, responseText, totalTokens, originalLatency)
          isTyping.value = false
          saveToStorage()
        }
      }, wordDelay)
    }
  }

  function clearCurrentSession() {
    if (activeSession.value) {
      activeSession.value.messages = []
      saveToStorage()
    }
  }

  return {
    models,
    selectedModelId,
    sessions,
    activeSessionId,
    isTyping,
    canStop,
    searchFilter,
    recommendations,
    activeSession,
    filteredSessions,
    isBackendLive,
    apiMode,
    isSyncingHistory,
    checkHealth,
    syncHistoryFromBackend,
    createNewSession,
    selectSession,
    renameSession,
    deleteSession,
    sendMessage,
    retryMessage,
    stopMessage,
    loadMessageTrace,
    startBenchmarkChat,
    clearCurrentSession,
  }
})
