import type { BenchmarkMode, CacheMode, CacheSource, CacheState } from '../types/observability'

export const noData = 'Chưa có dữ liệu'
export const benchmarkModes: BenchmarkMode[] = ['WITHOUT_LMCACHE', 'WITH_LMCACHE']
export const modeLabels: Record<CacheMode, string> = {
  WITHOUT_LMCACHE: 'Không LMCache',
  WITH_LMCACHE: 'Có LMCache',
  UNKNOWN: 'Chưa xác định',
}

export const cacheStateLabels: Record<CacheState, string> = {
  COLD: 'Cold',
  WARM: 'Warm',
  MIXED: 'Hỗn hợp',
  UNKNOWN: 'Chưa xác định',
}

export const cacheSourceLabels: Record<CacheSource, string> = {
  NONE: 'Không có cache hit',
  GPU: 'GPU',
  L1_CPU_RAM: 'L1 · RAM',
  L2_REDIS: 'L2 · Redis',
  MIXED: 'Nhiều tầng',
  UNKNOWN: 'Chưa xác định',
}

export const hitLabels: Record<string, string> = {
  REPORTED_HIT_SOURCE_UNVERIFIED: 'Có hit, chưa xác định tầng',
  NO_REPORTED_HIT: 'vLLM báo 0 token dùng lại',
  UNAVAILABLE: 'Chưa có dữ liệu hit',
}

export const measurementLabels: Record<string, string> = {
  MEASURED: 'Đo trực tiếp',
  DERIVED: 'Tính từ số liệu đo',
  ESTIMATED: 'Ước lượng',
  UNAVAILABLE: noData,
}

const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
const signedFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })
const dateFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium' })

export function formatMeasure(value: number | undefined | null, unit = '', signed = false) {
  if (value == null || !Number.isFinite(value)) return noData
  return (signed ? signedFormat : numberFormat).format(value) + (unit ? ' ' + unit : '')
}

export function formatRunTime(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return noData
  return dateFormat.format(new Date(value))
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Không thể kết nối tới máy chủ.'
}

const differences: Record<string, string> = {
  PROMPT_TOKEN_IDS_UNAVAILABLE: 'Thiếu bằng chứng token IDs của prompt. Kiểm tra cấu hình trả prompt token IDs rồi chạy lại.',
  PROMPT_TOKEN_IDS_MISMATCH: 'Hai lượt có token IDs của prompt khác nhau.',
  OUTPUT_LENGTH_MISMATCH_OR_UNAVAILABLE: 'Số token đầu ra thực tế thiếu hoặc khác mục tiêu của nhóm.',
  CACHE_MODES_UNVERIFIED_OR_REVERSED: 'Mode cache của một lượt chưa xác minh hoặc cặp lượt chọn sai vị trí.',
  CACHE_PREPARATION_UNSPECIFIED: 'Chưa khai báo đầy đủ trạng thái cache trong quy trình thử nghiệm.',
  DISTINCT_DEPLOYMENTS_REQUIRED: 'Cần hai deployment ID khác nhau có metadata đã xác minh.',
  INFERENCE_NOT_COMPLETED: 'Có lượt inference chưa hoàn tất thành công.',
  END_TO_END_LATENCY_UNAVAILABLE: 'Một lượt thiếu tổng thời gian xử lý hợp lệ.',
  MODEL_MISMATCH: 'Model của một lượt khác model khai báo cho nhóm.',
}

const configurationFields: Record<string, string> = {
  GPU_CONFIGURATION: 'Cấu hình GPU',
  VLLM_VERSION: 'Phiên bản vLLM',
  MODEL_FINGERPRINT: 'Fingerprint của model',
  QUANTIZATION: 'Lượng tử hóa',
  MODEL_CONTEXT_LENGTH: 'Độ dài context',
  GPU_PREFIX_CACHING: 'GPU prefix caching',
  REQUESTED_MAX_TOKENS: 'Giới hạn token đầu ra',
  STREAMING_MODE: 'Chế độ streaming',
  TEMPERATURE: 'Temperature',
}

export function explainDifference(code: string) {
  const field = configurationFields[code.replace(/_MISMATCH_OR_UNAVAILABLE$/, '')]
  return differences[code] ?? (field ? field + ' khác nhau hoặc còn thiếu.' : 'Backend trả về điều kiện chưa được đáp ứng.')
}
