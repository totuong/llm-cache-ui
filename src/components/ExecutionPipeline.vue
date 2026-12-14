<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Activity, ArrowRight, Check, Circle, CircleAlert, CircleHelp, Database, Download, GitBranch, Inbox, Layers3, LoaderCircle, Minus, Workflow } from 'lucide-vue-next'
import type { InferenceTrace } from '../types/observability'
import { downloadTrace } from '../services/apiService'
import { cacheSourceLabels, errorText, formatMeasure, formatRunTime, measurementLabels, modeLabels, noData } from '../utils/observability'
import ExecutionStages from './ExecutionStages.vue'

const props = defineProps<{
  trace: Partial<InferenceTrace>
  canExport?: boolean
  benchmarkHref?: { name: string; query: Record<string, string> }
  unconfirmed?: boolean
  showInitially?: boolean
}>()

const groups = [
  { id: 'request', label: 'Tiếp nhận', icon: Inbox, types: ['REQUEST_RECEIVED'] },
  { id: 'prepare', label: 'Chuẩn bị', icon: Layers3, types: ['TOKENIZATION'] },
  { id: 'cache', label: 'Kiểm tra cache', icon: Database, types: ['GPU_PREFIX_LOOKUP', 'EXTERNAL_CACHE_LOOKUP', 'L1_CACHE_LOOKUP', 'L2_CACHE_LOOKUP'] },
  { id: 'kv', label: 'Xử lý KV và prefill', icon: Workflow, types: ['SCHEDULING', 'KV_CACHE_RETRIEVAL', 'KV_CACHE_RESTORE', 'PREFILL', 'KV_CACHE_STORE'] },
  { id: 'response', label: 'Sinh và trả lời', icon: Activity, types: ['DECODE', 'RESPONSE_COMPLETED'] },
]
const groupStatuses = {
  PENDING: { icon: Circle, label: 'Chờ xử lý', tone: '' },
  RUNNING: { icon: LoaderCircle, label: 'Đang xử lý', tone: 'obs-accent' },
  FAILED: { icon: CircleAlert, label: 'Có lỗi', tone: 'obs-error' },
  COMPLETED: { icon: Check, label: 'Đã hoàn tất', tone: 'obs-good' },
  PARTIAL: { icon: CircleHelp, label: 'Có số liệu một phần', tone: '' },
  SKIPPED: { icon: Minus, label: 'Đã bỏ qua', tone: '' },
  UNKNOWN: { icon: CircleHelp, label: noData, tone: '' },
}

const stepsId = useId()
const selectedGroup = ref<string | null>(props.showInitially ? 'all' : null)
const exportStatus = ref('')
const exporting = ref(false)
const stages = computed(() => props.trace.executionStages ?? [])
const groupedStages = computed(() => groups.map(group => {
  const entries = stages.value.filter(stage => group.types.includes(stage.stageType) && stage.stageType !== 'KV_CACHE_STORE')
  const statuses = entries.map(stage => stage.status)
  const hasCompleted = statuses.includes('COMPLETED')
  let status: keyof typeof groupStatuses = 'UNKNOWN'
  if (statuses.includes('FAILED')) status = 'FAILED'
  else if (statuses.includes('RUNNING')) status = 'RUNNING'
  else if (statuses.includes('PENDING')) status = 'PENDING'
  else if (hasCompleted && (statuses.includes('UNKNOWN') || !group.types.filter(type => type !== 'KV_CACHE_STORE').every(type => entries.some(stage => stage.stageType === type)))) status = 'PARTIAL'
  else if (hasCompleted) status = 'COMPLETED'
  else if (statuses.length && statuses.every(value => value === 'SKIPPED')) status = 'SKIPPED'

  return { ...group, state: groupStatuses[status], running: status === 'RUNNING' }
}))

const visibleStages = computed(() => {
  const group = groups.find(item => item.id === selectedGroup.value)
  return group ? stages.value.filter(stage => group.types.includes(stage.stageType)) : stages.value
})
const stateLabel = computed(() => {
  if (props.trace.executionStatus === 'FAILED') return 'Có lỗi'
  if (props.trace.executionStatus === 'CANCELLED') return 'Đã hủy'
  if (props.trace.executionStatus === 'RUNNING') return 'Đang xử lý'
  if (props.trace.executionStatus === 'COMPLETED') {
    return props.trace.traceCompleteness?.systemSnapshotsPending
      ? 'Đã trả lời · Đang bổ sung số liệu'
      : 'Đã trả lời'
  }
  return noData
})
const cacheSource = computed(() => {
  const cache = props.trace.cacheInformation
  if (cache?.cacheHit && (!cache.cacheSource || cache.cacheSource === 'UNKNOWN')) {
    return 'Có cache hit · Chưa xác định tầng'
  }
  return cache?.cacheSource ? cacheSourceLabels[cache.cacheSource] : noData
})
const metrics = computed(() => {
  const { performanceMetrics: performance, tokenUsage: tokens } = props.trace
  return [
    { key: 'timeToFirstTokenMs', label: 'Token đầu tiên · Backend', value: performance?.timeToFirstTokenMs, unit: 'ms' },
    { key: 'endToEndLatencyMs', label: 'Tổng thời gian', value: performance?.endToEndLatencyMs, unit: 'ms' },
    { key: 'totalCachedTokens', label: 'Dùng lại từ cache', value: tokens?.totalCachedTokens },
    { key: 'cacheHitRatioPercentage', label: 'Tỷ lệ cache hit', value: tokens?.cacheHitRatioPercentage, unit: '%' },
  ]
})
const tokenDetails = computed(() => {
  const tokens = props.trace.tokenUsage
  return [
    { label: 'Prompt', value: tokens?.promptTokens },
    { label: 'Đầu ra', value: tokens?.completionTokens },
    { label: 'Tính mới', value: tokens?.newlyComputedTokens },
    { label: 'GPU', value: tokens?.gpuCachedTokens },
    { label: 'L1 · RAM', value: tokens?.l1CachedTokens },
    { label: 'L2 · Redis', value: tokens?.l2CachedTokens },
  ]
})

async function exportTrace(format: 'JSON' | 'CSV') {
  if (!props.trace.traceId || !props.canExport) return
  exporting.value = true
  exportStatus.value = ''
  try {
    await downloadTrace(props.trace.traceId, format)
  } catch (error) {
    exportStatus.value = errorText(error)
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <section class="observability obs-panel pipeline" aria-label="Pipeline thực thi">
    <header class="pipeline-header">
      <div class="flex items-center gap-2.5 min-w-0">
        <span class="pipeline-icon"><GitBranch class="size-4" aria-hidden="true" /></span>
        <h2 class="font-semibold text-sm">Quá trình xử lý</h2>
      </div>
      <p class="flex items-center gap-1.5 text-xs text-tx-s" role="status">
        <Check v-if="trace.executionStatus === 'COMPLETED'" class="size-3.5 obs-good shrink-0" aria-hidden="true" />
        <CircleAlert v-else-if="trace.executionStatus === 'FAILED'" class="size-3.5 obs-error shrink-0" aria-hidden="true" />
        <Minus v-else-if="trace.executionStatus === 'CANCELLED'" class="size-3.5 shrink-0" aria-hidden="true" />
        <LoaderCircle v-else-if="trace.executionStatus === 'RUNNING'" class="size-3.5 animate-spin shrink-0" aria-hidden="true" />
        <CircleHelp v-else class="size-3.5 shrink-0" aria-hidden="true" />
        {{ stateLabel }}
      </p>
    </header>

    <div class="pipeline-body">
      <ol class="pipeline-groups">
        <li v-for="group in groupedStages" :key="group.id" class="min-w-0">
          <button
            type="button"
            class="pipeline-step"
            :aria-expanded="selectedGroup === group.id"
            :aria-controls="stepsId"
            @click="selectedGroup = selectedGroup === group.id ? null : group.id"
          >
            <component :is="group.icon" class="step-icon" aria-hidden="true" />
            <span class="step-name">{{ group.label }}</span>
            <span class="step-state" :class="group.state.tone">
              <component :is="group.state.icon" :class="{ 'animate-spin': group.running }" aria-hidden="true" />{{ group.state.label }}
            </span>
          </button>
        </li>
      </ol>

      <dl class="pipeline-metrics">
        <div v-for="metric in metrics" :key="metric.key">
          <dt>{{ metric.label }}</dt>
          <dd class="obs-mono" :class="{ 'text-tx-s text-xs': metric.value == null }">{{ formatMeasure(metric.value, metric.unit) }}</dd>
        </div>
      </dl>

      <dl class="pipeline-context">
        <div v-if="trace.performanceMetrics?.engineTimeToFirstTokenMs != null">
          <dt>TTFT nội bộ vLLM</dt><dd class="obs-mono">{{ formatMeasure(trace.performanceMetrics.engineTimeToFirstTokenMs, 'ms') }}</dd>
        </div>
        <div><dt>Chế độ</dt><dd>{{ modeLabels[trace.cacheMode ?? 'UNKNOWN'] }}</dd></div>
        <div><dt>Nguồn cache</dt><dd>{{ cacheSource }}</dd></div>
      </dl>

      <p v-if="unconfirmed" class="text-xs obs-warn" role="status">Chưa xác nhận lưu trace</p>
      <div class="flex flex-wrap gap-2">
        <button class="obs-button" type="button" :aria-expanded="selectedGroup === 'all'" :aria-controls="stepsId" @click="selectedGroup = selectedGroup === 'all' ? null : 'all'">
          <Workflow aria-hidden="true" /> Xem các bước
        </button>
        <template v-if="canExport">
          <button class="obs-button" type="button" :disabled="exporting" @click="exportTrace('JSON')"><Download aria-hidden="true" /> Tải JSON</button>
          <button class="obs-button" type="button" :disabled="exporting" @click="exportTrace('CSV')">Tải CSV</button>
        </template>
        <RouterLink v-if="benchmarkHref" :to="benchmarkHref" class="obs-button">
          {{ trace.benchmarkGroupId ? 'Mở so sánh benchmark' : 'Tạo nhóm benchmark' }} <ArrowRight aria-hidden="true" />
        </RouterLink>
        <slot name="actions" />
      </div>
      <p v-if="exportStatus" class="obs-error text-sm" role="alert">{{ exportStatus }}</p>

      <div v-show="selectedGroup" :id="stepsId" class="pipeline-detail">
        <h3 class="text-sm font-semibold mb-2">{{ groups.find(group => group.id === selectedGroup)?.label ?? 'Chi tiết các bước' }}</h3>
        <ExecutionStages v-if="selectedGroup" :stages="visibleStages" />
        <details class="pipeline-disclosure">
          <summary>Token và nguồn phép đo</summary>
          <dl class="pipeline-metrics">
            <div v-for="metric in tokenDetails" :key="metric.label">
              <dt>{{ metric.label }}</dt><dd class="obs-mono">{{ formatMeasure(metric.value) }}</dd>
            </div>
          </dl>
          <dl v-if="Object.keys(trace.measurementSources ?? {}).length" class="pipeline-provenance">
            <div v-for="(measurement, field) in trace.measurementSources" :key="field">
              <dt class="obs-mono">{{ field }}</dt><dd>{{ measurementLabels[measurement.type ?? 'UNAVAILABLE'] ?? measurement.type }}<template v-if="measurement.source"> · {{ measurement.source }}</template></dd>
            </div>
          </dl>
          <div v-if="trace.configurationSnapshot" class="mt-3">
            <h4 class="font-semibold text-xs mb-2">Cấu hình triển khai</h4>
            <dl class="pipeline-provenance">
              <div v-for="(value, field) in trace.configurationSnapshot" :key="field">
                <dt class="obs-mono">{{ field }}</dt><dd>{{ value == null ? noData : String(value) }}</dd>
              </div>
            </dl>
          </div>
        </details>
      </div>

      <details v-if="trace.systemMetricsSnapshots?.length" class="pipeline-disclosure">
        <summary>Số liệu hệ thống</summary>
        <div v-for="(snapshot, index) in trace.systemMetricsSnapshots" :key="snapshot.source + snapshot.phase + index" class="pipeline-snapshot">
          <p class="text-sm font-semibold">{{ snapshot.source }}</p>
          <p class="text-xs text-tx-s">{{ snapshot.phase }} · {{ formatRunTime(snapshot.sampledAt) }}<template v-if="snapshot.status === 'UNAVAILABLE'"> · {{ noData }}</template></p>
          <dl v-if="Object.keys(snapshot.samples ?? {}).length" class="pipeline-provenance">
            <div v-for="(sample, name) in snapshot.samples" :key="name">
              <dt class="obs-mono">{{ name }}</dt><dd>{{ formatMeasure(sample) }}</dd>
            </div>
          </dl>
          <template v-if="Object.keys(snapshot.estimatedCounterRatesPerSecond ?? {}).length">
            <h4 class="text-xs font-semibold mt-3">Thông lượng hệ thống ước lượng</h4>
            <dl class="pipeline-provenance">
              <div v-for="(rate, name) in snapshot.estimatedCounterRatesPerSecond" :key="name">
                <dt class="obs-mono">{{ name }}</dt><dd>{{ formatMeasure(rate, '/ giây') }}</dd>
              </div>
            </dl>
          </template>
        </div>
      </details>
    </div>
  </section>
</template>

<style scoped>
.pipeline { width: 100%; container-type: inline-size; }
.pipeline-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem 1rem; padding: .8rem 1rem; border-bottom: 1px solid var(--border-p); }
.pipeline-icon { display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: .55rem; background: var(--obs-accent-bg); color: var(--obs-accent); }
.pipeline-body { padding: 1rem; display: grid; gap: .8rem; }
.pipeline-groups { display: grid; gap: .4rem; }
.pipeline-step {
  display: grid; grid-template-columns: auto minmax(0, 1fr) minmax(0, auto); align-items: center; gap: .45rem;
  min-height: 2.75rem; width: 100%; border: 1px solid var(--border-s); border-radius: .6rem;
  padding: .55rem; background: var(--bg-inp); text-align: left; cursor: pointer;
  transition: background-color 150ms, border-color 150ms;
}
.pipeline-step:hover, .pipeline-step[aria-expanded='true'] { background: var(--obs-accent-bg); border-color: var(--obs-accent); }
.step-icon { width: .95rem; height: .95rem; color: var(--obs-accent); }
.step-name { font-size: .75rem; font-weight: 650; line-height: 1.3; }
.step-state { display: flex; align-items: center; gap: .25rem; font-size: .6875rem; line-height: 1.3; }
.step-state svg { width: .8rem; height: .8rem; flex-shrink: 0; }
.pipeline-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; }
.pipeline-metrics > div { padding: .6rem .7rem; border: 1px solid var(--border-p); border-radius: .6rem; }
.pipeline-metrics dt, .pipeline-context dt, .pipeline-provenance dt { font-size: .75rem; color: var(--tx-s); }
.pipeline-metrics dd { margin-top: .2rem; font-weight: 650; }
.pipeline-context { display: flex; flex-wrap: wrap; gap: .45rem 1.25rem; font-size: .8rem; }
.pipeline-context > div { display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem .45rem; }
.pipeline-detail, .pipeline-disclosure, .pipeline-snapshot { padding-top: .6rem; border-top: 1px solid var(--border-p); }
.pipeline-disclosure summary { cursor: pointer; min-height: 2rem; padding: .3rem 0; font-size: .8rem; font-weight: 650; }
.pipeline-disclosure[open] summary { margin-bottom: .5rem; }
.pipeline-snapshot + .pipeline-snapshot { margin-top: .5rem; }
.pipeline-provenance { display: grid; gap: .35rem; margin-top: .6rem; }
.pipeline-provenance > div { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: .6rem; overflow-wrap: anywhere; font-size: .75rem; }
@container (min-width: 570px) {
  .pipeline-groups { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .pipeline-step { grid-template-columns: 1fr; align-content: start; height: 100%; min-height: 5.25rem; }
  .pipeline-metrics { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
</style>
