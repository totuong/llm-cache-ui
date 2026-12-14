<script setup lang="ts">
import { computed } from 'vue'
import { Check, Circle, CircleAlert, CircleHelp, LoaderCircle, Minus } from 'lucide-vue-next'
import type { ExecutionStage, StageStatus } from '../types/observability'
import { formatMeasure, formatRunTime, measurementLabels, noData } from '../utils/observability'

const props = defineProps<{ stages: ExecutionStage[] }>()

const titles: Record<string, string> = {
  REQUEST_RECEIVED: 'Tiếp nhận yêu cầu',
  TOKENIZATION: 'Tách token',
  GPU_PREFIX_LOOKUP: 'Tra prefix trên GPU',
  EXTERNAL_CACHE_LOOKUP: 'Tra cache ngoài GPU',
  L1_CACHE_LOOKUP: 'Tra L1 · RAM',
  L2_CACHE_LOOKUP: 'Tra L2 · Redis',
  SCHEDULING: 'Lập lịch',
  KV_CACHE_RETRIEVAL: 'Đọc KV cache',
  KV_CACHE_RESTORE: 'Khôi phục KV trên GPU',
  KV_CACHE_STORE: 'Lưu KV',
  PREFILL: 'Prefill',
  DECODE: 'Sinh token',
  RESPONSE_COMPLETED: 'Hoàn tất trả lời',
}

const statuses: Record<StageStatus, { label: string; icon: typeof Circle; tone?: string }> = {
  PENDING: { label: 'Chờ xử lý', icon: Circle },
  RUNNING: { label: 'Đang xử lý', icon: LoaderCircle, tone: 'obs-accent' },
  COMPLETED: { label: 'Đã hoàn tất', icon: Check, tone: 'obs-good' },
  SKIPPED: { label: 'Đã bỏ qua', icon: Minus },
  FAILED: { label: 'Có lỗi', icon: CircleAlert, tone: 'obs-error' },
  UNKNOWN: { label: noData, icon: CircleHelp },
}

function timestamp(value: string | null) {
  if (!value) return null
  const time = Date.parse(value)
  const fractionalTail = value.match(/\.\d{3}(\d+)/)?.[1]
  return Number.isFinite(time) ? time + Number('0.' + (fractionalTail ?? '0')) : null
}

const rows = computed(() => {
  const ordered = [...props.stages].sort((first, second) => first.sequence - second.sequence)
  const ids = new Set(ordered.map(stage => stage.stageId))
  const visited = new Set<string>()
  const result: { stage: ExecutionStage; depth: number; start: number | null; end: number | null }[] = []
  function visit(stage: ExecutionStage, depth: number) {
    if (visited.has(stage.stageId)) return
    visited.add(stage.stageId)
    result.push({ stage, depth, start: timestamp(stage.startTime), end: timestamp(stage.endTime) })
    ordered.filter(child => child.parentStageId === stage.stageId).forEach(child => visit(child, depth + 1))
  }
  ordered.filter(stage => !stage.parentStageId || !ids.has(stage.parentStageId)).forEach(stage => visit(stage, 0))
  ordered.forEach(stage => visit(stage, 0))
  return result
})

const axis = computed(() => {
  const points = rows.value.flatMap(row => [row.start, row.end]).filter(value => value != null)
  if (!points.length) return null
  const start = Math.min(...points)
  return { start, span: Math.max(...points) - start }
})

function position(time: number) {
  if (!axis.value?.span) return 0
  return 100 * (time - axis.value.start) / axis.value.span
}

function elapsed(row: (typeof rows.value)[number]) {
  if (row.stage.durationMs != null) return formatMeasure(row.stage.durationMs, 'ms')
  if (row.start != null && row.end != null && row.end > row.start) return formatMeasure(row.end - row.start, 'ms')
  const point = row.start ?? row.end
  return point != null && axis.value ? '+' + formatMeasure(point - axis.value.start, 'ms') : null
}
</script>

<template>
  <p v-if="!rows.length" class="text-sm text-tx-s">{{ noData }}</p>
  <div v-else class="stage-list">
    <div v-if="axis" class="stage-axis obs-mono" aria-hidden="true">
      <span>0 ms</span>
      <span v-if="axis.span">{{ formatMeasure(axis.span, 'ms') }}</span>
    </div>
    <ol>
      <li
        v-for="row in rows"
        :key="row.stage.stageId"
        class="stage-row"
        :class="{ 'stage-row--store': row.stage.stageType === 'KV_CACHE_STORE' }"
      >
        <div class="min-w-0" :style="{ paddingInlineStart: Math.min(row.depth, 4) * 10 + 'px' }">
          <p class="font-semibold text-sm">
            {{ titles[row.stage.stageType] ?? row.stage.displayName ?? row.stage.stageType }}
            <span v-if="row.stage.executionMode === 'ASYNCHRONOUS'" class="text-xs font-normal obs-warn"> · Bất đồng bộ</span>
          </p>
          <p class="flex flex-wrap items-center gap-1.5 text-xs text-tx-s mt-1">
            <component :is="statuses[row.stage.status].icon" class="size-3.5" :class="[statuses[row.stage.status].tone, { 'animate-spin': row.stage.status === 'RUNNING' }]" aria-hidden="true" />
            <span>{{ statuses[row.stage.status].label }}</span>
            <span v-if="elapsed(row)" class="obs-mono">· {{ elapsed(row) }}</span>
          </p>
          <p v-if="row.stage.errorMessage || row.stage.description" class="text-xs text-tx-s mt-1">
            {{ row.stage.errorMessage || row.stage.description }}
          </p>
          <p v-if="row.stage.inputTokens != null || row.stage.outputTokens != null || row.stage.cachedTokens != null || row.stage.transferredBytes != null" class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-tx-s mt-1">
            <span v-if="row.stage.inputTokens != null">Vào {{ formatMeasure(row.stage.inputTokens) }} token</span>
            <span v-if="row.stage.outputTokens != null">Ra {{ formatMeasure(row.stage.outputTokens) }} token</span>
            <span v-if="row.stage.cachedTokens != null">Dùng lại {{ formatMeasure(row.stage.cachedTokens) }} token</span>
            <span v-if="row.stage.transferredBytes != null">Truyền {{ formatMeasure(row.stage.transferredBytes, 'B') }}</span>
          </p>
          <p v-if="row.stage.measurementSource || row.stage.measurementType" class="text-xs text-tx-s mt-1 break-all">
            {{ row.stage.measurementType ? (measurementLabels[row.stage.measurementType] ?? row.stage.measurementType) : noData }}
            <span v-if="row.stage.measurementSource"> · {{ row.stage.measurementSource }}</span>
          </p>
        </div>
        <div v-if="axis" class="stage-track" aria-hidden="true">
          <span
            v-if="row.start != null && row.end != null && row.end > row.start"
            class="stage-range"
            :style="{ left: position(row.start) + '%', width: (position(row.end) - position(row.start)) + '%' }"
          />
          <span
            v-else-if="row.start != null || row.end != null"
            class="stage-point"
            :style="{ left: position(row.start ?? row.end ?? 0) + '%' }"
          />
        </div>
        <span v-if="row.start != null || row.end != null" class="sr-only">
          {{ row.stage.startTime ? 'Bắt đầu ' + formatRunTime(row.stage.startTime) : '' }}
          {{ row.stage.endTime ? 'Kết thúc ' + formatRunTime(row.stage.endTime) : '' }}
        </span>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.stage-axis { display: flex; justify-content: space-between; font-size: .7rem; color: var(--tx-s); margin: 0 .75rem .35rem; }
.stage-row { display: grid; gap: .65rem; align-items: center; padding: .65rem .75rem; border-top: 1px solid var(--border-p); }
.stage-row--store { border-top-style: dashed; background: var(--bg-inp); }
.stage-track { height: 10px; position: relative; margin-inline: 4px; background: var(--border-p); border-radius: 1rem; }
.stage-range, .stage-point { position: absolute; display: block; background: var(--obs-accent); border-radius: 1rem; }
.stage-range { inset-block: 1px; min-width: 2px; }
.stage-point { width: 8px; height: 8px; top: 1px; transform: translateX(-50%); }
@container (min-width: 530px) {
  .stage-list:has(.stage-track) .stage-row { grid-template-columns: minmax(0, 1fr) minmax(0, 42%); }
  .stage-axis { margin-inline-start: calc(58% + .5rem); }
}
</style>
