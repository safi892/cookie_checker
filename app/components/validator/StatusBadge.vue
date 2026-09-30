<script setup lang="ts">
import type { Tone } from '#shared/utils/status-display'

/**
 * A status pill: a tone-coloured dot plus a text label. The label always carries
 * the meaning, so status is never communicated by colour alone
 * (NUXT-4-BEST-PRACTICES.md — accessibility).
 */
const props = defineProps<{ tone: Tone; label: string }>()

const TONES: Record<Tone, { chip: string; dot: string }> = {
  ok: { chip: 'bg-ok-tile text-ok', dot: 'bg-ok' },
  warn: { chip: 'bg-warn-tile text-warn', dot: 'bg-warn' },
  danger: { chip: 'bg-danger-tile text-danger', dot: 'bg-danger' },
  unknown: { chip: 'bg-unknown-tile text-unknown', dot: 'bg-unknown' },
  neutral: { chip: 'bg-neutral-tile text-neutral', dot: 'bg-neutral' },
}

const style = computed(() => TONES[props.tone])
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold whitespace-nowrap"
    :class="style.chip"
  >
    <span class="size-1.5 rounded-full" :class="style.dot" aria-hidden="true" />
    {{ label }}
  </span>
</template>
