export type CacheMode = 'WITH_LMCACHE' | 'WITHOUT_LMCACHE' | 'UNKNOWN'
export type BenchmarkMode = Exclude<CacheMode, 'UNKNOWN'>
export type CacheState = 'COLD' | 'WARM' | 'MIXED' | 'UNKNOWN'
export type ExecutionStatus = 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
export type StageStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'SKIPPED' | 'FAILED' | 'UNKNOWN'
export type CacheSource = 'NONE' | 'GPU' | 'L1_CPU_RAM' | 'L2_REDIS' | 'MIXED' | 'UNKNOWN'

export interface ConfigurationSnapshot {
  cacheMode: CacheMode
  [field: string]: string | number | boolean | null
}

export interface ExecutionStage {
  stageId: string
  parentStageId: string | null
  sequence: number
  stageType: string
  displayName: string
  component: string | null
  description: string | null
  status: StageStatus
  startTime: string | null
  endTime: string | null
  durationMs: number | null
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  transferredBytes: number | null
  storageTier: CacheSource | null
  executionMode: 'SYNCHRONOUS' | 'ASYNCHRONOUS' | null
  measurementSource: string | null
  measurementType: string | null
  metadata: Record<string, string> | null
  errorMessage: string | null
}

export interface TokenUsage {
  promptTokens: number | null
  completionTokens: number | null
  totalTokens: number | null
  totalCachedTokens: number | null
  newlyComputedTokens: number | null
  gpuCachedTokens: number | null
  externalCachedTokens: number | null
  l1CachedTokens: number | null
  l2CachedTokens: number | null
  cacheHitRatioPercentage: number | null
  gpuCacheHitRatioPercentage: number | null
  externalCacheHitRatioPercentage: number | null
}

export interface PerformanceMetrics {
  timeToFirstTokenMs: number | null
  endToEndLatencyMs: number | null
  engineTimeToFirstTokenMs: number | null
  [field: string]: number | null
}

export interface CacheInformation {
  cacheHit: boolean | null
  cacheSource: CacheSource
  [field: string]: number | boolean | string | null
}

export interface SystemSnapshot {
  phase: string
  source: string
  scope: string
  sampledAt: string | null
  status: string
  samples: Record<string, number> | null
  estimatedCounterRatesPerSecond: Record<string, number> | null
}

export interface TraceCompleteness {
  chatTerminal: boolean
  systemSnapshotsPending: boolean
  unobservedStages: string[]
  errorCode: string | null
}

export interface InferenceTrace {
  traceId: string
  requestId: string
  sessionId: string
  benchmarkGroupId: string | null
  model: string
  startTime: string
  endTime: string | null
  executionStatus: ExecutionStatus
  cacheMode: CacheMode
  configurationSnapshot: ConfigurationSnapshot
  tokenUsage: TokenUsage
  performanceMetrics: PerformanceMetrics
  cacheInformation: CacheInformation
  executionStages: ExecutionStage[]
  systemMetricsSnapshots: SystemSnapshot[]
  measurementSources: Record<string, { source: string | null; type: string | null }>
  traceCompleteness: TraceCompleteness
}

interface EventData {
  REQUEST_STARTED: Pick<InferenceTrace, 'sessionId' | 'model' | 'cacheMode' | 'configurationSnapshot'>
  TOKEN_GENERATED: { response: string }
  STAGE_STARTED: ExecutionStage
  STAGE_UPDATED: ExecutionStage
  STAGE_COMPLETED: ExecutionStage
  CACHE_INFORMATION: CacheInformation
  METRICS_UPDATED: PerformanceMetrics
  REQUEST_COMPLETED: InferenceTrace
  REQUEST_FAILED: { code: string; message: string }
  TRACE_UPDATED: Partial<Pick<InferenceTrace, 'systemMetricsSnapshots' | 'traceCompleteness'>> & { code?: string }
  TRACE_COMPLETED: InferenceTrace
}

export type TraceEvent = {
  [Event in keyof EventData]: {
    eventType: Event
    eventId: string
    traceId: string
    requestId: string
    sequence: number
    timestamp: string
    data: EventData[Event]
  }
}[keyof EventData]

export interface BenchmarkGroupRequest {
  model: string
  outputTokens: number
  experimentalProtocol: string
  gpuCacheState: CacheState
  lmCacheState: CacheState
}

export interface BenchmarkGroup extends BenchmarkGroupRequest {
  groupId: string
  createdAt: string
}

export interface TraceSummary extends Pick<InferenceTrace,
  'traceId' | 'benchmarkGroupId' | 'model' | 'startTime' | 'executionStatus' | 'cacheMode'> {
  promptTokens: number | null
  completionTokens: number | null
  totalCachedTokens: number | null
  timeToFirstTokenMs: number | null
  endToEndLatencyMs: number | null
}

export interface TracePage {
  content: TraceSummary[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export interface BenchmarkComparison {
  groupId: string
  withoutTraceId: string
  withTraceId: string
  comparisonValidity: 'INVALID' | 'COMPARABLE_UNDER_DECLARED_PROTOCOL'
  differences: string[]
  experimentalProtocol: string
  baselineCacheHitVerification: string
  lmCacheHitVerification: string
  ttftDifferenceMs: number | null
  endToEndLatencyDifferenceMs: number | null
  performanceOverheadPercentage: number | null
  speedupRatio: number | null
  fasterMode: BenchmarkMode | 'TIE' | null
}
