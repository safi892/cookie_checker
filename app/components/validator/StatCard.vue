<script setup lang="ts">
import type { Tone } from '#shared/utils/status-display'

/**
 * One cell of the summary board: a lamp, a signage label, and the figure in flap
 * digits. Local-status cells double as filters — clicking one narrows the table to
 * that status; clicking the active one clears it.
 *
 * The cell has no border of its own: it is a cell of the board in Summary.vue, which
 * supplies the surrounding frame and the hairline gaps.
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

const tag = computed(() => (props.interactive ? 'button' : 'div'))
</script>

<template>
  <component
    :is="tag"
    :type="interactive ? 'button' : undefined"
    :aria-pressed="interactive ? active : undefined"
    class="flex flex-col gap-2 bg-board px-3 py-3 text-left transition-colors"
    :class="[
      interactive ? 'cursor-pointer hover:bg-board-2' : '',
      active ? 'bg-board-2 ring-1 ring-sign ring-inset' : '',
    ]"
    @click="interactive && emit('select')"
  >
    <span class="flex items-center gap-2">
      <span class="lamp size-[7px]" :class="`lamp-${tone}`" aria-hidden="true" />
      <span class="sign-label text-rail-quiet">{{ label }}</span>
    </span>
    <BoardFlap :value="value" :size="21" />
    <span v-if="hint" class="text-[11px] text-rail-quiet">{{ hint }}</span>
  </component>
</template>
