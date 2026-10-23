<script setup lang="ts">
import type { Tone } from '#shared/utils/status-display'

/**
 * One cell of the departures board: an uppercase label, an optional indicator lamp,
 * and a readout (usually a <BoardFlap>). The lamp is never the only signal — the
 * label and the readout carry the meaning.
 */
withDefaults(
  defineProps<{
    label: string
    tone?: Tone
    /** quiet trailing unit or note, e.g. "x" or "of 512" */
    unit?: string
  }>(),
  { tone: undefined, unit: undefined },
)
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1.5">
    <span class="flex items-center gap-1.5">
      <span v-if="tone" class="lamp size-[7px]" :class="`lamp-${tone}`" aria-hidden="true" />
      <span class="sign-label truncate">{{ label }}</span>
    </span>
    <span class="flex items-baseline gap-1.5">
      <slot />
      <span v-if="unit" class="sign-digits text-[11px] text-rail-quiet">{{ unit }}</span>
    </span>
  </div>
</template>
