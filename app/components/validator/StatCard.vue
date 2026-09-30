<script setup lang="ts">
import type { Tone } from '#shared/utils/status-display'

/**
 * One figure in the summary strip: a big number, a label, and a tone accent bar.
 * `active`/`select` let a card double as a status filter toggle in the dashboard.
 */
const props = withDefaults(
  defineProps<{
    label: string
    value: number | string
    tone?: Tone
    hint?: string
    interactive?: boolean
    active?: boolean
  }>(),
  { tone: 'neutral', interactive: false, active: false },
)

const emit = defineEmits<{ select: [] }>()

const BAR: Record<Tone, string> = {
  ok: 'bg-ok',
  warn: 'bg-warn',
  danger: 'bg-danger',
  unknown: 'bg-unknown',
  neutral: 'bg-line-warm',
}

const tag = computed(() => (props.interactive ? 'button' : 'div'))
</script>

<template>
  <component
    :is="tag"
    :type="interactive ? 'button' : undefined"
    :aria-pressed="interactive ? active : undefined"
    class="relative flex flex-col overflow-hidden rounded-card border bg-panel px-4 py-3.5 text-left transition-colors"
    :class="[
      interactive ? 'cursor-pointer hover:border-forest/30' : '',
      active ? 'border-forest ring-1 ring-forest' : 'border-line',
    ]"
    @click="interactive && emit('select')"
  >
    <span class="absolute inset-y-0 left-0 w-1" :class="BAR[tone]" aria-hidden="true" />
    <span class="font-display text-[26px] leading-none font-bold tracking-[-0.03em] text-forest tabular-nums">
      {{ value }}
    </span>
    <span class="mt-1.5 text-[12px] font-bold tracking-wide text-body uppercase">{{ label }}</span>
    <span v-if="hint" class="mt-0.5 text-[11px] text-muted">{{ hint }}</span>
  </component>
</template>
