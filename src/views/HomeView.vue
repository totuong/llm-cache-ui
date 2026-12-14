<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useChatStore } from '../stores/chat'
import { useAuthStore } from '../stores/auth'
import SidebarPanel from '../components/SidebarPanel.vue'
import ChatHeader from '../components/ChatHeader.vue'
import ChatWelcome from '../components/ChatWelcome.vue'
import ChatMessageList from '../components/ChatMessageList.vue'
import ChatInput from '../components/ChatInput.vue'
import CacheDashboard from '../components/CacheDashboard.vue'
import AuthModal from '../components/AuthModal.vue'
import SettingsModal from '../components/SettingsModal.vue'
import L2CacheConfigModal from '../components/L2CacheConfigModal.vue'
import BenchmarkWorkspace from '../components/BenchmarkWorkspace.vue'
import { FlaskConical } from 'lucide-vue-next'
import Toast from 'primevue/toast'
import { useToast } from 'primevue/usetoast'

const chatStore = useChatStore()
const authStore = useAuthStore()
const route = useRoute()
const router = useRouter()
const toast = useToast()

const showMobileSidebar = ref(false)
const showSidebar = ref(true) // Collapsible sidebar on desktop
const showCacheDashboard = ref(false) // Clean, focused chat view by default
const showSettingsModal = ref(false)
const showL2Modal = ref(false)
const onBenchmark = computed(() => route.name === 'benchmark')
const group = computed(() => chatStore.activeSession?.benchmarkGroup)

function handleSendPrompt(prompt: string) {
  chatStore.sendMessage(prompt)
}

function handleSelectSuggestion(prompt: string) {
  if (chatStore.isTyping) return
  chatStore.sendMessage(prompt)
  toast.add({
    severity: 'info',
    summary: 'Đã gửi câu hỏi mẫu',
    detail: prompt.length > 35 ? prompt.substring(0, 35) + '...' : prompt,
    life: 2000
  })
}

function openChat() {
  showMobileSidebar.value = false
  if (onBenchmark.value) void router.push({ name: 'home' })
}

function toggleSidebar() {
  if (window.innerWidth < 768) {
    showMobileSidebar.value = !showMobileSidebar.value
  } else {
    showSidebar.value = !showSidebar.value
  }
}

function toggleCacheDashboard() {
  showCacheDashboard.value = !showCacheDashboard.value
}
</script>

<template>
  <div class="chat-workspace w-full h-dvh flex bg-bg-app overflow-hidden text-tx-p">
    <Toast position="top-right" />

    <!-- 1. Collapsible Sidebar Panel -->
    <!-- Desktop Sidebar (Hidden on mobile) -->
    <div 
      class="hidden md:block h-full transition-all duration-300 ease-in-out border-r border-border-p shrink-0"
      :class="showSidebar ? 'w-72' : 'w-16'"
    >
      <SidebarPanel
        :collapsed="!showSidebar"
        @open-login="authStore.isAuthModalOpen = true"
        @open-settings="showSettingsModal = true"
        @toggle-cache="toggleCacheDashboard"
        @open-chat="openChat"
      />
    </div>

    <!-- Mobile Sidebar overlay panel -->
    <div
      v-if="showMobileSidebar"
      class="fixed inset-0 bg-black/60 z-30 md:hidden"
      @click="showMobileSidebar = false"
    >
      <div 
        class="w-72 h-full bg-bg-side border-r border-border-p"
        @click.stop
      >
        <SidebarPanel
          @open-login="authStore.isAuthModalOpen = true"
          @open-settings="showSettingsModal = true"
          @toggle-cache="toggleCacheDashboard"
          @open-chat="openChat"
        />
      </div>
    </div>

    <!-- 2. Chat Section (Center Panel) -->
    <div class="flex-1 flex flex-col min-w-0 bg-bg-app h-full">
      <ChatHeader
        @toggle-sidebar="toggleSidebar"
        @toggle-cache="toggleCacheDashboard"
      />

      <BenchmarkWorkspace v-if="onBenchmark" />
      <template v-else>
        <aside v-if="group" class="observability benchmark-chat">
          <FlaskConical class="size-4 obs-accent shrink-0" aria-hidden="true" />
          <div class="min-w-0">
            <p class="font-semibold text-sm">Chat benchmark · {{ group.outputTokens }} token đầu ra</p>
            <p class="text-xs text-tx-s break-all">{{ group.model }} · {{ group.groupId.slice(0, 8) }}</p>
            <p class="text-xs text-tx-s mt-1">Dùng cùng prompt và chế độ stream cho cả hai lượt.</p>
          </div>
          <RouterLink class="obs-button" :to="{ name: 'benchmark', query: { groupId: group.groupId } }">Mở nhóm</RouterLink>
        </aside>
        <ChatMessageList :key="chatStore.activeSessionId ?? ''" :messages="chatStore.activeSession?.messages || []">
          <template #welcome>
            <div v-if="group" class="benchmark-chat-empty">
              <h2>Gửi prompt thử nghiệm</h2>
              <p>Giữ nguyên prompt khi chạy lại trên deployment của mode còn lại.</p>
            </div>
            <ChatWelcome
              v-else
              @select-prompt="handleSelectSuggestion"
              @open-login="authStore.isAuthModalOpen = true"
            />
          </template>
        </ChatMessageList>
        <ChatInput
          :disabled="chatStore.isTyping"
          :can-stop="chatStore.canStop"
          @send="handleSendPrompt"
          @stop="chatStore.stopMessage"
        />
      </template>
    </div>

    <!-- 3. Collapsible Cache Dashboard (Right Panel) -->
    <!-- Desktop Cache Drawer -->
    <div 
      v-if="showCacheDashboard" 
      class="hidden lg:block shrink-0 h-full"
    >
      <CacheDashboard @close="showCacheDashboard = false" />
    </div>

    <!-- Mobile/Tablet Cache Slide-out (Overlay) -->
    <div 
      v-if="showCacheDashboard" 
      class="fixed inset-y-0 right-0 z-20 flex lg:hidden bg-black/50"
      @click="showCacheDashboard = false"
    >
      <div 
        class="h-full bg-bg-card border-l border-border-p shadow-xl"
        @click.stop
      >
        <CacheDashboard @close="showCacheDashboard = false" />
      </div>
    </div>

    <!-- 4. Overlay Modal Dialogs -->
    <AuthModal v-model:visible="authStore.isAuthModalOpen" />
    <SettingsModal v-model:visible="showSettingsModal" @open-l2="showL2Modal = true" />
    <L2CacheConfigModal v-model:visible="showL2Modal" />
  </div>
</template>

<style scoped>
.benchmark-chat { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem .75rem; padding: .65rem 1rem; border-bottom: 1px solid var(--border-p); background: var(--bg-card); }
.benchmark-chat > div { flex: 1 1 14rem; }
.benchmark-chat-empty { margin: auto; padding: 1rem; text-align: center; }
.benchmark-chat-empty h2 { font-weight: 700; font-size: 1.15rem; }
.benchmark-chat-empty p { margin-top: .4rem; color: var(--tx-s); font-size: .875rem; }
</style>
