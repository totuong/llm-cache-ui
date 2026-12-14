<script setup lang="ts">
import { useChatStore } from '../stores/chat'
import { useLangStore } from '../stores/lang'
import { computed, ref, onMounted } from 'vue'
import { useRoute } from 'vue-router'

// Import Lucide Icons
import {
  Menu,
  BarChart3,
  Moon,
  Sun,
  MessageSquare,
  GitCompareArrows,
} from 'lucide-vue-next'

const emit = defineEmits<{
  (e: 'toggle-sidebar'): void
  (e: 'toggle-cache'): void
}>()

const chatStore = useChatStore()
const langStore = useLangStore()
const route = useRoute()
const benchmarkLink = computed(() => {
  if (route.name === 'benchmark') return route.fullPath
  const groupId = chatStore.activeSession?.benchmarkGroup?.groupId
  return { name: 'benchmark', query: groupId ? { groupId } : {} }
})

const isDarkMode = ref(true)

onMounted(() => {
  const theme = localStorage.getItem('hust_theme') || 'dark'
  isDarkMode.value = theme === 'dark'
})

function toggleTheme() {
  isDarkMode.value = !isDarkMode.value
  const newTheme = isDarkMode.value ? 'dark' : 'light'
  localStorage.setItem('hust_theme', newTheme)

  if (isDarkMode.value) {
    document.documentElement.classList.remove('light-mode')
    document.documentElement.classList.add('dark')
  } else {
    document.documentElement.classList.add('light-mode')
    document.documentElement.classList.remove('dark')
  }
}
</script>

<template>
  <header class="observability h-14 border-b border-border-p bg-bg-head px-2 sm:px-4 flex items-center justify-between gap-2 shrink-0 select-none text-tx-p">
    
    <!-- Left side: Sidebar Toggle & Active Session Title -->
    <div class="flex items-center gap-3 min-w-0">
      <button
        class="text-tx-s hover:text-tx-p hover:bg-bg-btn-hover p-1.5 rounded-lg transition-colors cursor-pointer shrink-0"
        v-tooltip.bottom="langStore.t('toggleSidebar')"
        :aria-label="langStore.t('toggleSidebar')"
        @click="emit('toggle-sidebar')"
      >
        <Menu class="w-4 h-4" />
      </button>

      <nav class="workspace-nav" aria-label="Không gian làm việc">
        <RouterLink :to="{ name: 'home' }"><MessageSquare aria-hidden="true" /> Chat</RouterLink>
        <RouterLink :to="benchmarkLink"><GitCompareArrows aria-hidden="true" /> Benchmark</RouterLink>
      </nav>
    </div>

    <p v-if="$route.name === 'home'" class="hidden lg:block grow truncate text-xs text-tx-s ms-2">{{ chatStore.activeSession?.title || langStore.t('newChat') }}</p>

    <!-- Right side: Clean, minimal actions -->
    <div class="flex items-center gap-1.5">
      <!-- Dark/Light Mode Switcher -->
      <button
        class="text-tx-s hover:text-tx-p p-1.5 rounded-xl hover:bg-bg-btn-hover border border-border-s transition-colors cursor-pointer w-8 h-8 flex items-center justify-center shrink-0"
        v-tooltip.bottom="isDarkMode ? 'Chế độ sáng' : 'Chế độ tối'"
        :aria-label="isDarkMode ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối'"
        @click="toggleTheme"
      >
        <Sun v-if="isDarkMode" class="w-4 h-4 text-hust-gold" />
        <Moon v-else class="w-4 h-4 text-accent-violet" />
      </button>

      <!-- Cache Analytics Quick Drawer Toggle Button -->
      <button
        class="bg-bg-inp hover:bg-bg-btn-hover border border-border-s text-tx-s hover:text-tx-p text-xs px-2.5 py-1.5 rounded-xl flex items-center gap-1.5 font-bold cursor-pointer transition-all duration-200 shadow-xs"
        v-tooltip.bottom="langStore.t('cacheStats')"
        :aria-label="langStore.t('cacheStats')"
        @click="emit('toggle-cache')"
      >
        <BarChart3 class="w-4 h-4 text-hust-gold" />
        <span class="hidden sm:inline text-xs">{{ langStore.t('cacheStats') }}</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.workspace-nav { display: flex; gap: .15rem; padding: .15rem; border: 1px solid var(--border-p); border-radius: .7rem; background: var(--bg-inp); }
.workspace-nav a { display: flex; align-items: center; gap: .35rem; padding: .45rem .55rem; border-radius: .5rem; color: var(--tx-s); font-size: .78rem; font-weight: 650; white-space: nowrap; }
.workspace-nav a:hover { color: var(--tx-p); background: var(--bg-btn-hover); }
.workspace-nav .router-link-exact-active { color: var(--obs-accent); background: var(--obs-accent-bg); }
.workspace-nav svg { width: .9rem; height: .9rem; }
@media (max-width: 359px) { .workspace-nav svg { display: none; } }
</style>
