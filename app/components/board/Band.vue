<script setup lang="ts">
import { useNow } from '@vueuse/core'

/**
 * The departures band: the current batch as a row of board cells. It is the first
 * thing the shell shows on every route, because throughput is the product — threads,
 * how many sessions have been cleared, how many still board, and the rate.
 *
 * Idle, it keeps the last run's readings on the board rather than blanking them.
 */
withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })

const { running, concurrency, doneCount, validCount, testableCount, runStartedAt, runDurationMs } =
  useCookieValidation()

const now = useNow({ interval: 1000 })

const elapsedMs = computed(() => {
  if (!runStartedAt.value) return 0
  const end = running.value ? now.value.getTime() : runStartedAt.value + (runDurationMs.value || 0)
  return Math.max(0, end - runStartedAt.value)
})

/** mm:ss, or h:mm:ss past the hour — the clock a hall would show. */
const clock = computed(() => {
  const total = Math.floor(elapsedMs.value / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
})

/** Sessions cleared per minute. Held at 0 for the first few seconds, when any rate reads absurd. */
const rate = computed(() => {
  if (elapsedMs.value < 3000) return 0
  return Math.round(doneCount.value / (elapsedMs.value / 60000))
})

const state = computed(() => {
  if (running.value) return { label: 'Running', tone: 'ok' as const }
  if (doneCount.value > 0) return { label: 'Standby', tone: 'warn' as const }
  return { label: 'Ready', tone: 'neutral' as const }
})
</script>

<template>
  <div class="board grid grid-cols-2 items-center gap-y-1 px-1 py-2 sm:grid-cols-3 lg:grid-cols-6 xl:flex xl:flex-wrap xl:divide-x xl:divide-board-line">
    <!-- Status: a lamp and the word. Never the lamp alone. -->
    <div v-if="!compact" class="flex shrink-0 items-center gap-2 px-3">
      <span class="lamp size-[9px]" :class="`lamp-${state.tone}`" aria-hidden="true" />
      <span class="sign-label text-board-ink">{{ state.label }}</span>
    </div>

    <BoardCell class="shrink-0 px-3" label="Threads" unit="x">
      <BoardFlap :value="concurrency" :pad="2" />
    </BoardCell>

    <BoardCell class="shrink-0 px-3" label="Tested">
      <BoardFlap :value="doneCount" :pad="3" />
    </BoardCell>

    <BoardCell class="shrink-0 px-3" label="Valid" :tone="validCount > 0 ? 'ok' : undefined">
      <BoardFlap :value="validCount" :pad="3" />
    </BoardCell>

    <BoardCell v-if="!compact" class="shrink-0 px-3" label="In queue">
      <BoardFlap :value="testableCount" :pad="3" />
    </BoardCell>

    <BoardCell v-if="!compact" class="shrink-0 px-3" label="Per min">
      <BoardFlap :value="rate" :pad="3" />
    </BoardCell>

    <BoardCell class="shrink-0 px-3" label="Elapsed">
      <BoardFlap :value="clock" />
    </BoardCell>
  </div>
</template>
