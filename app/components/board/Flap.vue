<script setup lang="ts">
/**
 * Split-flap readout. One dark cell per character; a glyph flips only when its own
 * character changes, so a live counter reads as a board settling rather than a row
 * of blinking text.
 *
 * The cells are hidden from assistive tech and the plain value is announced instead:
 * a screen reader should hear "1240", not twelve separate digits.
 */
const props = withDefaults(
  defineProps<{
    value: string | number
    /** zero-pad to this many cells; 0 leaves the value as-is */
    pad?: number
    /** cell glyph size in px */
    size?: number
  }>(),
  { pad: 0, size: 15 },
)

interface Cell {
  ch: string
  nonce: number
  animated: boolean
}

const text = computed(() => {
  const raw = String(props.value)
  return props.pad > 0 ? raw.padStart(props.pad, '0') : raw
})

const cells = ref<Cell[]>([])

watch(
  text,
  (next) => {
    const prev = cells.value
    cells.value = [...next].map((ch, i) => {
      const before = prev[i]
      if (!before) return { ch, nonce: 0, animated: false }
      const changed = before.ch !== ch
      // The nonce only moves on a real change, and it keys the element: a change
      // recreates the glyph, which is what restarts the flip animation.
      return { ch, nonce: changed ? before.nonce + 1 : before.nonce, animated: changed }
    })
  },
  { immediate: true },
)
</script>

<template>
  <span class="inline-flex items-center gap-[2px]">
    <span class="sr-only">{{ value }}</span>
    <span
      v-for="(cell, i) in cells"
      :key="`${i}-${cell.nonce}`"
      class="flap"
      :style="{ fontSize: `${size}px` }"
      aria-hidden="true"
    >
      <span class="flap-glyph" :class="{ 'is-flipping': cell.animated }">{{ cell.ch === ' ' ? '\u00a0' : cell.ch }}</span>
    </span>
  </span>
</template>
