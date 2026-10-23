<script setup lang="ts">
import { maskValue } from '#shared/utils/mask'

/**
 * A cookie value, masked by default (values are credentials).
 * The eye toggle reveals the full value; copy puts it on the clipboard.
 * Nothing here is ever logged or sent over the network.
 */
const props = defineProps<{ value: string; name: string }>()

const revealed = ref(false)
const copied = ref(false)
let copyTimer: ReturnType<typeof setTimeout> | undefined

const shown = computed(() => (revealed.value ? props.value : maskValue(props.value)))
const canReveal = computed(() => props.value.length > 0)

async function copy() {
  if (!props.value || import.meta.server) return
  try {
    await navigator.clipboard.writeText(props.value)
    copied.value = true
    clearTimeout(copyTimer)
    copyTimer = setTimeout(() => (copied.value = false), 1400)
  } catch {
    // Clipboard blocked — silently no-op.
  }
}

onBeforeUnmount(() => clearTimeout(copyTimer))
</script>

<template>
  <span class="inline-flex items-center gap-1.5">
    <code
      class="max-w-[22ch] truncate rounded-cell bg-sand px-1.5 py-0.5 font-mono text-[12px] text-ink2"
      :title="revealed ? value : undefined"
    >{{ shown }}</code>

    <button
      v-if="canReveal"
      type="button"
      class="grid size-6 shrink-0 place-items-center rounded-cell text-muted transition-colors hover:bg-sand hover:text-forest cursor-pointer"
      :aria-label="revealed ? `Hide value of ${name}` : `Reveal value of ${name}`"
      :aria-pressed="revealed"
      @click="revealed = !revealed"
    >
      <IconEyeOff v-if="revealed" :size="14" aria-hidden="true" />
      <IconEye v-else :size="14" aria-hidden="true" />
    </button>

    <button
      v-if="canReveal"
      type="button"
      class="grid size-6 shrink-0 place-items-center rounded-cell text-muted transition-colors hover:bg-sand hover:text-forest cursor-pointer"
      :aria-label="`Copy value of ${name}`"
      @click="copy"
    >
      <IconCheck v-if="copied" :size="14" class="text-green" aria-hidden="true" />
      <IconCopy v-else :size="14" aria-hidden="true" />
    </button>
  </span>
</template>
