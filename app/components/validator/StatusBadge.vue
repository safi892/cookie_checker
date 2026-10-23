<script setup lang="ts">
import type { Tone } from '#shared/utils/status-display'

/**
 * A status chip: a lamp plus a text label. The label always carries the meaning, so
 * status is never communicated by colour alone (NUXT-4-BEST-PRACTICES.md — a11y).
 */
const props = defineProps<{ tone: Tone; label: string }>()

const TONES: Record<Tone, string> = {
  ok: 'border-ok/35 bg-ok-tile text-ok',
  warn: 'border-warn/35 bg-warn-tile text-warn',
  danger: 'border-danger/35 bg-danger-tile text-danger',
  unknown: 'border-unknown/35 bg-unknown-tile text-unknown',
  neutral: 'border-line bg-neutral-tile text-neutral',
}

const style = computed(() => TONES[props.tone])
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 rounded-cell border px-2 py-1 text-[11px] font-bold whitespace-nowrap"
    :class="style"
  >
    <span class="lamp size-1.5" :class="`lamp-${tone}`" aria-hidden="true" />
    {{ label }}
  </span>
</template>
