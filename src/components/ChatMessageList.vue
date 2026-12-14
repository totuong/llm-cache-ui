<script setup lang="ts">
import { ref, watch, nextTick, onMounted } from 'vue'
import type { Message } from '../stores/chat'
import ChatMessageItem from './ChatMessageItem.vue'

const props = defineProps<{
  messages: Message[]
}>()

const scrollContainer = ref<HTMLDivElement | null>(null)
let following = true

function updateFollowing() {
  const container = scrollContainer.value
  if (container) following = container.scrollHeight - container.scrollTop - container.clientHeight < 120
}

function scrollToBottom() {
  if (scrollContainer.value) {
    scrollContainer.value.scrollTop = scrollContainer.value.scrollHeight
  }
}

watch(
  () => {
    const last = props.messages.at(-1)
    return [props.messages.length, last?.content, last?.turnState]
  },
  async () => {
    if (!following) return
    await nextTick()
    scrollToBottom()
  },
)

// Scroll to bottom on mount
onMounted(() => {
  scrollToBottom()
})
</script>

<template>
  <div 
    ref="scrollContainer"
    class="flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col py-3 md:px-4"
    @scroll.passive="updateFollowing"
  >
    <div v-if="props.messages.length === 0" class="flex-1 flex flex-col">
      <!-- Slot for welcome screen -->
      <slot name="welcome"></slot>
    </div>
    
    <div v-else class="flex flex-col w-full pb-6 space-y-1.5 max-w-5xl mx-auto">
      <ChatMessageItem
        v-for="msg in props.messages"
        :key="msg.id"
        :message="msg"
      />
    </div>
  </div>
</template>
