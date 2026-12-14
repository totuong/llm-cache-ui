<script setup lang="ts">
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { Activity, ArrowRight, FlaskConical, GitCompareArrows, LoaderCircle, Plus, RefreshCw, Search, ShieldCheck, Timer } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import { compareBenchmark, createBenchmarkGroup, fetchBenchmarkGroup, fetchSystemStatus, fetchTrace, fetchTracePage } from '../services/apiService'
import { useAuthStore } from '../stores/auth'
import { useChatStore } from '../stores/chat'
import type { BenchmarkComparison, BenchmarkGroup, BenchmarkGroupRequest, BenchmarkMode, CacheMode, InferenceTrace, TracePage, TraceSummary } from '../types/observability'
import { benchmarkModes, cacheStateLabels, errorText, explainDifference, formatMeasure, formatRunTime, hitLabels, modeLabels, noData } from '../utils/observability'
import ExecutionPipeline from './ExecutionPipeline.vue'

const auth = useAuthStore()
const chat = useChatStore()
const route = useRoute()
const router = useRouter()
const groupId = computed(() => typeof route.query.groupId === 'string' ? route.query.groupId : '')
const preferredTraceId = computed(() => typeof route.query.traceId === 'string' ? route.query.traceId : '')
const lookupId = ref('')
const group = ref<BenchmarkGroup | null>(null)
const systemMode = ref<CacheMode | null>(null)
const modeLoading = ref(false)
const modeError = ref('')
const loadError = ref('')
const preselectionNotice = ref('')
const loading = ref(false)
const showCreate = ref(false)
const creating = ref(false)
const createError = ref('')
const form = reactive<BenchmarkGroupRequest>({
  model: chat.selectedModelId,
  outputTokens: 64,
  experimentalProtocol: '',
  gpuCacheState: 'UNKNOWN',
  lmCacheState: 'UNKNOWN',
})
const runOptions = reactive<Record<BenchmarkMode, TraceSummary[]>>({ WITHOUT_LMCACHE: [], WITH_LMCACHE: [] })
const pages = reactive<Record<BenchmarkMode, TracePage | null>>({ WITHOUT_LMCACHE: null, WITH_LMCACHE: null })
const paging = reactive<Record<BenchmarkMode, boolean>>({ WITHOUT_LMCACHE: false, WITH_LMCACHE: false })
const selected = reactive<Record<BenchmarkMode, string>>({ WITHOUT_LMCACHE: '', WITH_LMCACHE: '' })
const result = ref<BenchmarkComparison | null>(null)
const comparing = ref(false)
const compareError = ref('')
const detail = ref<InferenceTrace | null>(null)
const detailLoading = ref(false)
const detailError = ref('')
const detailRegion = ref<HTMLElement | null>(null)
const resultHeading = ref<HTMLElement | null>(null)
let groupRequest: AbortController | undefined
let compareRequest: AbortController | undefined
let detailRequest: AbortController | undefined
let active = true

const comparable = computed(() => result.value?.comparisonValidity === 'COMPARABLE_UNDER_DECLARED_PROTOCOL')
const baseline = computed(() => runOptions.WITHOUT_LMCACHE.find(run => run.traceId === selected.WITHOUT_LMCACHE))
const candidate = computed(() => runOptions.WITH_LMCACHE.find(run => run.traceId === selected.WITH_LMCACHE))
const canCompare = computed(() => !!(baseline.value && candidate.value && group.value && !loading.value && !comparing.value))
const comparisonRows = computed(() => [
  { label: 'TTFT backend', without: baseline.value?.timeToFirstTokenMs, with: candidate.value?.timeToFirstTokenMs, delta: result.value?.ttftDifferenceMs, unit: 'ms', showsDelta: true },
  { label: 'Tổng thời gian', without: baseline.value?.endToEndLatencyMs, with: candidate.value?.endToEndLatencyMs, delta: result.value?.endToEndLatencyDifferenceMs, unit: 'ms', showsDelta: true },
  { label: 'Token prompt', without: baseline.value?.promptTokens, with: candidate.value?.promptTokens },
  { label: 'Token đầu ra', without: baseline.value?.completionTokens, with: candidate.value?.completionTokens },
  { label: 'Token dùng lại', without: baseline.value?.totalCachedTokens, with: candidate.value?.totalCachedTokens },
])
const winner = computed(() => {
  const faster = result.value?.fasterMode
  if (!faster) return noData
  return faster === 'TIE' ? 'Bằng nhau' : modeLabels[faster] + ' nhanh hơn'
})

function clearComparison() {
  compareRequest?.abort()
  detailRequest?.abort()
  result.value = null
  comparing.value = false
  compareError.value = ''
  detail.value = null
  detailLoading.value = false
  detailError.value = ''
}

watch(() => [selected.WITHOUT_LMCACHE, selected.WITH_LMCACHE], clearComparison, { flush: 'sync' })

function includePage(mode: BenchmarkMode, page: TracePage, id: string) {
  const runs = page.content.filter(run => run.benchmarkGroupId === id && run.cacheMode === mode && run.executionStatus === 'COMPLETED')
  const existing = new Set(runOptions[mode].map(run => run.traceId))
  runOptions[mode].push(...runs.filter(run => !existing.has(run.traceId)))
}

async function refreshMode() {
  if (modeLoading.value) return
  modeLoading.value = true
  modeError.value = ''
  systemMode.value = null
  try {
    const status = await fetchSystemStatus()
    systemMode.value = status.configurationSnapshot?.cacheMode ?? 'UNKNOWN'
    if (form.model === chat.selectedModelId && status.llmModelName) form.model = status.llmModelName
  } catch (error) {
    modeError.value = errorText(error)
  } finally {
    modeLoading.value = false
  }
}

async function loadGroup() {
  groupRequest?.abort()
  const request = new AbortController()
  groupRequest = request
  const { signal } = request
  const id = groupId.value
  const previousSelection = { ...selected }
  group.value = null
  loading.value = false
  loadError.value = ''
  preselectionNotice.value = ''
  clearComparison()
  for (const mode of benchmarkModes) {
    runOptions[mode] = []
    pages[mode] = null
    selected[mode] = ''
    paging[mode] = false
  }
  if (!id || !auth.isLoggedIn) return
  loading.value = true
  try {
    const [loaded, ...initialPages] = await Promise.all([
      fetchBenchmarkGroup(id, signal),
      fetchTracePage(id, 'WITHOUT_LMCACHE', 0, signal),
      fetchTracePage(id, 'WITH_LMCACHE', 0, signal),
    ] as const)
    if (signal.aborted) return
    group.value = loaded
    benchmarkModes.forEach((mode, index) => {
      const page = initialPages[index]
      if (!page) return
      pages[mode] = page
      includePage(mode, page, id)
      selected[mode] = runOptions[mode].some(run => run.traceId === previousSelection[mode])
        ? previousSelection[mode]
        : runOptions[mode][0]?.traceId ?? ''
    })
    const preferred = preferredTraceId.value
    if (!preferred) return
    for (const mode of benchmarkModes) {
      if (runOptions[mode].some(run => run.traceId === preferred)) {
        selected[mode] = preferred
        return
      }
    }
    const trace = await fetchTrace(preferred, signal).catch(() => null)
    if (signal.aborted) return
    if (trace?.benchmarkGroupId === id && trace.executionStatus === 'COMPLETED' && trace.cacheMode !== 'UNKNOWN') {
      const mode = trace.cacheMode
      const page = await fetchTracePage(id, mode, 0, signal, trace.startTime)
      if (signal.aborted) return
      includePage(mode, page, id)
      if (runOptions[mode].some(run => run.traceId === preferred)) {
        selected[mode] = preferred
        return
      }
    }
    preselectionNotice.value = 'Lượt chat được mở chưa có trong danh sách lượt đã lưu và hoàn tất. Dùng Làm mới để kiểm tra lại.'
  } catch (error) {
    if (!signal.aborted) loadError.value = errorText(error)
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

watch([groupId, preferredTraceId, () => auth.token], () => {
  lookupId.value = groupId.value
  if (auth.isLoggedIn) void refreshMode()
  void loadGroup()
}, { immediate: true })

watch(() => route.query.create, create => {
  showCreate.value = create === '1'
}, { immediate: true })

async function openGroup() {
  const id = lookupId.value.trim()
  if (!id) return
  if (id === groupId.value && !preferredTraceId.value) await loadGroup()
  else await router.push({ name: 'benchmark', query: { groupId: id } })
  showCreate.value = false
}

async function createGroup() {
  if (creating.value) return
  const model = form.model.trim()
  const experimentalProtocol = form.experimentalProtocol.trim()
  createError.value = ''
  if (!model || !experimentalProtocol || !Number.isSafeInteger(form.outputTokens) || form.outputTokens <= 0 || form.outputTokens > 2147483647) {
    createError.value = 'Nhập model, quy trình thử nghiệm và số token đầu ra nguyên dương hợp lệ.'
    return
  }
  creating.value = true
  const token = auth.token
  try {
    const created = await createBenchmarkGroup({ ...form, model, experimentalProtocol })
    if (!active || token !== auth.token) return
    lookupId.value = created.groupId
    await router.push({ name: 'benchmark', query: { groupId: created.groupId } })
    showCreate.value = false
  } catch (error) {
    createError.value = errorText(error)
  } finally {
    creating.value = false
  }
}

async function loadNext(mode: BenchmarkMode) {
  const page = pages[mode]
  const signal = groupRequest?.signal
  if (!group.value || !page || page.page + 1 >= page.totalPages || paging[mode] || !signal) return
  const id = group.value.groupId
  paging[mode] = true
  loadError.value = ''
  try {
    const next = await fetchTracePage(id, mode, page.page + 1, signal)
    if (signal.aborted) return
    pages[mode] = next
    includePage(mode, next, id)
    selected[mode] ||= runOptions[mode][0]?.traceId ?? ''
  } catch (error) {
    if (!signal.aborted) loadError.value = errorText(error)
  } finally {
    if (!signal.aborted) paging[mode] = false
  }
}

async function runComparison() {
  if (!canCompare.value || !group.value) return
  clearComparison()
  const request = new AbortController()
  compareRequest = request
  comparing.value = true
  const { signal } = request
  try {
    const comparison = await compareBenchmark(group.value.groupId, selected.WITHOUT_LMCACHE, selected.WITH_LMCACHE, signal)
    if (signal.aborted) return
    result.value = comparison
    await nextTick()
    if (!signal.aborted) resultHeading.value?.focus()
  } catch (error) {
    if (!signal.aborted) compareError.value = errorText(error)
  } finally {
    if (!signal.aborted) comparing.value = false
  }
}

async function openTrace(traceId: string) {
  detailRequest?.abort()
  const request = new AbortController()
  detailRequest = request
  detail.value = null
  detailError.value = ''
  detailLoading.value = true
  try {
    const trace = await fetchTrace(traceId, request.signal)
    if (request.signal.aborted) return
    detail.value = trace
    await nextTick()
    if (!request.signal.aborted) detailRegion.value?.focus()
  } catch (error) {
    if (!request.signal.aborted) detailError.value = errorText(error)
  } finally {
    if (!request.signal.aborted) detailLoading.value = false
  }
}

function launchChat() {
  if (!group.value) return
  chat.startBenchmarkChat(group.value)
  void router.push({ name: 'home' })
}

onUnmounted(() => {
  active = false
  groupRequest?.abort()
  compareRequest?.abort()
  detailRequest?.abort()
})
</script>

<template>
  <main class="observability bench-scroll">
    <div class="bench-shell">
      <header class="bench-header">
        <div>
          <h1>Benchmark LMCache</h1>
          <p>So sánh hai lượt inference theo cùng quy trình thử nghiệm.</p>
        </div>
        <div v-if="auth.isLoggedIn" class="serving-mode">
          <span><Activity aria-hidden="true" /><span>Chế độ đang phục vụ</span></span>
          <strong>{{ modeLoading ? 'Đang tải' : systemMode ? modeLabels[systemMode] : noData }}</strong>
          <button type="button" class="obs-button mode-refresh" :disabled="modeLoading" aria-label="Làm mới chế độ đang phục vụ" @click="refreshMode">
            <RefreshCw aria-hidden="true" :class="{ 'animate-spin': modeLoading }" />
          </button>
          <p v-if="modeError" class="text-xs obs-error col-span-full" role="status">{{ modeError }}</p>
        </div>
      </header>

      <section v-if="!auth.isLoggedIn" class="obs-panel bench-empty">
        <FlaskConical class="obs-accent size-7" aria-hidden="true" />
        <h2>Đăng nhập để dùng Benchmark</h2>
        <p>Tài khoản của bạn dùng để truy cập các nhóm thử nghiệm và lượt chạy đã lưu.</p>
        <button type="button" class="obs-button obs-button--primary" @click="auth.isAuthModalOpen = true">Đăng nhập <ArrowRight aria-hidden="true" /></button>
      </section>

      <template v-else>
        <section class="obs-panel bench-panel" aria-label="Nhóm thực nghiệm">
          <div class="bench-section-header">
            <h2><FlaskConical aria-hidden="true" /> Nhóm thực nghiệm</h2>
            <button type="button" class="obs-button" :aria-expanded="showCreate" aria-controls="benchmark-create" @click="showCreate = !showCreate">
              <Plus aria-hidden="true" /> Tạo nhóm
            </button>
          </div>
          <form class="bench-lookup" @submit.prevent="openGroup">
            <label for="benchmark-group-id">ID nhóm</label>
            <div>
              <input id="benchmark-group-id" v-model="lookupId" class="obs-field obs-mono" placeholder="Nhập ID nhóm benchmark" required spellcheck="false" />
              <button class="obs-button" type="submit" :disabled="loading"><Search aria-hidden="true" /> Mở nhóm</button>
            </div>
          </form>

          <form v-show="showCreate" id="benchmark-create" class="bench-form" @submit.prevent="createGroup">
            <h3 class="col-span-full">Tạo nhóm benchmark</h3>
            <label>Model <input v-model="form.model" class="obs-field" required maxlength="255" /></label>
            <label>Token đầu ra kỳ vọng <input v-model.number="form.outputTokens" class="obs-field" type="number" required min="1" step="1" max="2147483647" /></label>
            <label>Trạng thái GPU cache
              <select v-model="form.gpuCacheState" class="obs-field">
                <option v-for="(label, state) in cacheStateLabels" :key="state" :value="state">{{ label }}</option>
              </select>
            </label>
            <label>Trạng thái LMCache
              <select v-model="form.lmCacheState" class="obs-field">
                <option v-for="(label, state) in cacheStateLabels" :key="state" :value="state">{{ label }}</option>
              </select>
            </label>
            <label class="col-span-full">Quy trình thử nghiệm
              <textarea v-model="form.experimentalProtocol" class="obs-field" rows="3" required maxlength="500" placeholder="Mô tả GPU, prompt, warm-up và cách chuẩn bị cache cho hai lượt." />
            </label>
            <p v-if="form.gpuCacheState === 'UNKNOWN' || form.lmCacheState === 'UNKNOWN'" class="col-span-full text-sm obs-warn">
              Nhóm có trạng thái cache chưa xác định sẽ thiếu điều kiện so sánh.
            </p>
            <p v-if="createError" class="col-span-full text-sm obs-error" role="alert">{{ createError }}</p>
            <div class="col-span-full flex flex-wrap gap-2">
              <button class="obs-button obs-button--primary" type="submit" :disabled="creating">{{ creating ? 'Đang tạo nhóm' : 'Lưu nhóm' }}</button>
              <button class="obs-button" type="button" @click="showCreate = false">Đóng</button>
            </div>
          </form>

          <p v-if="loadError" class="text-sm obs-error" role="alert">{{ loadError }}</p>
          <p v-if="loading" class="bench-status" role="status"><LoaderCircle class="size-4 animate-spin" aria-hidden="true" />Đang đọc nhóm và lượt chạy…</p>
          <template v-if="group">
            <dl class="bench-group-meta">
              <div><dt>Model</dt><dd>{{ group.model }}</dd></div>
              <div><dt>Token đầu ra kỳ vọng</dt><dd class="obs-mono">{{ formatMeasure(group.outputTokens) }}</dd></div>
              <div><dt>GPU cache</dt><dd>{{ cacheStateLabels[group.gpuCacheState] }}</dd></div>
              <div><dt>LMCache</dt><dd>{{ cacheStateLabels[group.lmCacheState] }}</dd></div>
            </dl>
            <div class="bench-protocol">
              <h3>Quy trình thử nghiệm</h3>
              <p>{{ group.experimentalProtocol }}</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button class="obs-button obs-button--primary" type="button" @click="launchChat">Chat cho nhóm này <ArrowRight aria-hidden="true" /></button>
              <button class="obs-button" type="button" :disabled="loading" @click="loadGroup(); refreshMode()"><RefreshCw aria-hidden="true" /> Làm mới</button>
            </div>
          </template>
        </section>

        <section v-if="group" class="obs-panel bench-panel" aria-label="Chọn lượt chạy">
          <div class="bench-section-header"><h2><GitCompareArrows aria-hidden="true" /> Lượt chạy</h2></div>
          <p v-if="preselectionNotice" class="text-sm obs-warn" role="status">{{ preselectionNotice }}</p>
          <div class="bench-runs">
            <div v-for="mode in benchmarkModes" :key="mode" class="bench-run">
              <label :for="'benchmark-run-' + mode">{{ modeLabels[mode] }}</label>
              <select :id="'benchmark-run-' + mode" v-model="selected[mode]" class="obs-field" :disabled="loading || !runOptions[mode].length">
                <option value="" disabled>Chọn lượt chạy</option>
                <option v-for="run in runOptions[mode]" :key="run.traceId" :value="run.traceId">
                  {{ formatRunTime(run.startTime) }} · {{ run.model }} · {{ formatMeasure(run.promptTokens) }} vào / {{ formatMeasure(run.completionTokens) }} ra · {{ run.traceId.slice(0, 8) }}
                </option>
              </select>
              <p v-if="!loading && !runOptions[mode].length" class="text-sm text-tx-s">Chưa có lần chạy {{ modeLabels[mode] }}{{ (pages[mode]?.totalPages ?? 0) > ((pages[mode]?.page ?? 0) + 1) ? ' ở các trang đã tải' : '' }}</p>
              <button
                v-if="pages[mode] && (pages[mode]?.page ?? 0) + 1 < (pages[mode]?.totalPages ?? 0)"
                class="obs-button"
                type="button"
                :disabled="paging[mode]"
                @click="loadNext(mode)"
              >{{ paging[mode] ? 'Đang tải' : 'Tải thêm lượt chạy' }}</button>
            </div>
          </div>
          <div><button class="obs-button obs-button--primary" type="button" :disabled="!canCompare" @click="runComparison">
            <LoaderCircle v-if="comparing" class="animate-spin" aria-hidden="true" />
            <GitCompareArrows v-else aria-hidden="true" />
            {{ comparing ? 'Đang so sánh' : 'So sánh' }}
          </button></div>
          <p v-if="compareError" class="text-sm obs-error" role="alert">{{ compareError }}</p>
        </section>

        <section v-if="result" class="obs-panel bench-panel" aria-labelledby="benchmark-result">
          <h2 id="benchmark-result" ref="resultHeading" class="bench-result-heading" tabindex="-1"><Timer aria-hidden="true" /> Kết quả đối chiếu</h2>
          <div v-if="comparable" class="bench-kpis">
            <div><span>Theo tổng thời gian</span><strong>{{ winner }}</strong></div>
            <div><span>Hệ số baseline / LMCache</span><strong class="obs-mono">{{ formatMeasure(result.speedupRatio, '×') }}</strong></div>
            <div><span>Thay đổi tổng thời gian</span><strong class="obs-mono">{{ formatMeasure(result.performanceOverheadPercentage, '%', true) }}</strong></div>
          </div>
          <div v-else class="bench-invalid">
            <h3>Hai lượt chưa đủ điều kiện so sánh</h3>
            <ul>
              <li v-for="code in result.differences" :key="code">{{ explainDifference(code) }} <code>{{ code }}</code></li>
            </ul>
          </div>
          <div class="bench-table-wrap">
            <table class="bench-table">
              <caption class="sr-only">Số đo của hai lượt benchmark</caption>
              <thead><tr>
                <th scope="col">Chỉ số</th><th scope="col">Không LMCache</th><th scope="col">Có LMCache</th>
                <th v-if="comparable" scope="col">Chênh lệch<span class="sr-only"> Có LMCache trừ Không LMCache</span></th>
              </tr></thead>
              <tbody>
                <tr v-for="row in comparisonRows" :key="row.label">
                  <th scope="row">{{ row.label }}</th>
                  <td class="obs-mono">{{ formatMeasure(row.without, row.unit) }}</td>
                  <td class="obs-mono">{{ formatMeasure(row.with, row.unit) }}</td>
                  <td v-if="comparable" class="obs-mono" :class="row.delta != null ? row.delta < 0 ? 'obs-good' : row.delta > 0 ? 'obs-warn' : '' : ''">
                    {{ row.showsDelta ? formatMeasure(row.delta, row.unit, true) : '—' }}
                  </td>
                </tr>
                <tr>
                  <th scope="row"><ShieldCheck class="size-4 inline-block me-1 obs-accent" aria-hidden="true" />Xác minh cache hit</th>
                  <td>{{ hitLabels[result.baselineCacheHitVerification] ?? result.baselineCacheHitVerification }}</td>
                  <td>{{ hitLabels[result.lmCacheHitVerification] ?? result.lmCacheHitVerification }}</td>
                  <td v-if="comparable">—</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="comparable" class="text-xs text-tx-s">Chênh lệch = Có LMCache − Không LMCache.</p>
          <div class="flex flex-wrap gap-2">
            <button class="obs-button" type="button" @click="openTrace(result.withoutTraceId)">Mở trace Không LMCache <ArrowRight aria-hidden="true" /></button>
            <button class="obs-button" type="button" @click="openTrace(result.withTraceId)">Mở trace Có LMCache <ArrowRight aria-hidden="true" /></button>
          </div>
          <p v-if="detailLoading" class="bench-status" role="status">Đang tải chi tiết trace…</p>
          <p v-if="detailError" class="obs-error text-sm" role="alert">{{ detailError }}</p>
          <div v-if="detail" ref="detailRegion" class="min-w-0" tabindex="-1">
            <h3 class="mb-2">{{ modeLabels[detail.cacheMode] }} · {{ detail.traceId.slice(0, 8) }}</h3>
            <ExecutionPipeline :key="detail.traceId" :trace="detail" :can-export="auth.isLoggedIn" show-initially />
          </div>
        </section>
      </template>
    </div>
  </main>
</template>

<style scoped>
.bench-scroll { flex: 1; min-height: 0; overflow: auto; scroll-padding: 1rem; }
.bench-shell { max-width: 72rem; margin: 0 auto; padding: clamp(1rem, 4vw, 3rem); display: grid; gap: 1rem; }
.bench-header { display: flex; align-items: start; flex-wrap: wrap; justify-content: space-between; gap: .9rem 1.5rem; padding: .4rem 0 .6rem; }
.bench-header h1 { font-size: clamp(1.6rem, 4vw, 2.6rem); font-weight: 720; line-height: 1.1; letter-spacing: -.035em; }
.bench-header p { margin-top: .5rem; color: var(--tx-s); font-size: .875rem; }
.serving-mode { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: .15rem .65rem; padding: .55rem .65rem .55rem .85rem; border: 1px solid var(--border-p); border-radius: .8rem; background: var(--bg-card); font-size: .8rem; }
.serving-mode > span { color: var(--tx-s); display: flex; align-items: center; gap: .4rem; font-size: .75rem; }
.serving-mode > span svg { width: .9rem; height: .9rem; color: var(--obs-accent); }
.serving-mode strong { grid-row: 2; }
.mode-refresh { grid-row: 1 / 3; grid-column: 2; width: 2.75rem; padding: 0; }
.bench-panel { display: grid; padding: clamp(.8rem, 2.5vw, 1.35rem); gap: 1rem; }
.bench-section-header { display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap; }
.bench-section-header h2, .bench-result-heading { display: flex; align-items: center; gap: .55rem; font-size: 1rem; font-weight: 700; }
.bench-section-header h2 svg, .bench-result-heading svg { width: 1.1rem; height: 1.1rem; color: var(--obs-accent); }
.bench-lookup label, .bench-form label, .bench-run label { display: grid; gap: .35rem; font-size: .8125rem; font-weight: 650; min-width: 0; }
.bench-lookup > div { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .5rem; margin-top: .35rem; }
.bench-form, .bench-group-meta, .bench-runs, .bench-kpis { display: grid; gap: .65rem; }
.bench-form { border: 1px solid var(--border-p); border-radius: .75rem; padding: .85rem; }
.bench-form h3, .bench-protocol h3 { font-weight: 700; font-size: .875rem; }
.bench-group-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.bench-group-meta > div, .bench-kpis > div { padding: .65rem .75rem; border-radius: .65rem; background: var(--bg-inp); min-width: 0; overflow-wrap: anywhere; }
.bench-group-meta dt, .bench-kpis span { color: var(--tx-s); font-size: .75rem; }
.bench-group-meta dd { margin-top: .25rem; font-weight: 650; font-size: .875rem; }
.bench-protocol p { white-space: pre-wrap; overflow-wrap: anywhere; font-size: .875rem; margin-top: .25rem; color: var(--tx-s); }
.bench-run { display: grid; gap: .45rem; align-content: start; justify-items: start; min-width: 0; padding: .75rem; border: 1px solid var(--border-p); border-radius: .75rem; }
.bench-status { display: flex; gap: .5rem; align-items: center; font-size: .875rem; color: var(--tx-s); }
.bench-kpis > div { display: grid; gap: .25rem; background: var(--obs-accent-bg); }
.bench-kpis strong { font-size: 1rem; font-weight: 720; }
.bench-invalid { padding: .75rem; border: 1px solid var(--border-s); border-radius: .65rem; background: var(--bg-inp); font-size: .875rem; }
.bench-invalid h3 { font-weight: 700; }
.bench-invalid ul { list-style: disc; margin: .45rem 0 0 1.2rem; color: var(--tx-s); }
.bench-invalid li + li { margin-top: .35rem; }
.bench-invalid code { font-size: .7rem; overflow-wrap: anywhere; }
.bench-table-wrap { border: 1px solid var(--border-p); border-radius: .75rem; overflow: hidden; }
.bench-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: clamp(.69rem, 1.6vw, .875rem); }
.bench-table :is(th, td) { text-align: left; padding: .55rem clamp(.25rem, 1.2vw, .85rem); overflow-wrap: anywhere; }
.bench-table thead { background: var(--bg-inp); }
.bench-table tbody tr { border-top: 1px solid var(--border-p); }
.bench-table tbody tr:hover { background: var(--bg-inp); }
.bench-table tbody th { font-weight: 650; }
.bench-empty { min-height: 16rem; padding: 1.5rem; display: grid; align-content: center; justify-items: start; gap: .65rem; }
.bench-empty h2 { font-size: 1.15rem; font-weight: 700; }
.bench-empty p { color: var(--tx-s); font-size: .875rem; }
@media (min-width: 640px) {
  .bench-form, .bench-runs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bench-kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (min-width: 1024px) {
  .bench-group-meta { grid-template-columns: 2fr repeat(3, minmax(0, 1fr)); }
}
</style>
