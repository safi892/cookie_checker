<script setup lang="ts">
import type { StatusFilter } from '~/composables/useCookieAnalysis'

/**
 * The summary strip. Local-status cards double as filters — clicking one narrows
 * the table to that status; clicking the active one clears it.
 */
const { summary, statusFilter } = useCookieAnalysis()

function toggle(status: StatusFilter) {
  statusFilter.value = statusFilter.value === status ? 'ALL' : status
}
</script>

<template>
  <section aria-label="Summary">
    <div class="grid grid-cols-2 gap-px overflow-hidden rounded-card border border-board-line bg-board-line sm:grid-cols-3 lg:grid-cols-7">
      <ValidatorStatCard label="Files" :value="summary.files" tone="neutral" />
      <ValidatorStatCard label="Cookies" :value="summary.cookies" tone="neutral" />
      <ValidatorStatCard label="Domains" :value="summary.domains" tone="neutral" />
      <ValidatorStatCard
        label="Valid"
        :value="summary.notExpired"
        tone="ok"
        interactive
        :active="statusFilter === 'NOT_EXPIRED'"
        @select="toggle('NOT_EXPIRED')"
      />
      <ValidatorStatCard
        label="Expired"
        :value="summary.expired"
        tone="danger"
        interactive
        :active="statusFilter === 'EXPIRED'"
        @select="toggle('EXPIRED')"
      />
      <ValidatorStatCard
        label="Session"
        :value="summary.session"
        tone="neutral"
        interactive
        :active="statusFilter === 'SESSION'"
        @select="toggle('SESSION')"
      />
      <ValidatorStatCard
        label="Unknown"
        :value="summary.unknown"
        tone="unknown"
        interactive
        :active="statusFilter === 'UNKNOWN'"
        @select="toggle('UNKNOWN')"
      />
    </div>

    <p class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
      <span class="inline-flex items-center gap-1.5">
        <IconLock :size="12" aria-hidden="true" /> {{ summary.secure }} secure
      </span>
      <span class="inline-flex items-center gap-1.5">
        <IconShield :size="12" aria-hidden="true" /> {{ summary.httpOnly }} httpOnly
      </span>
      <span v-if="summary.invalidLines" class="inline-flex items-center gap-1.5 text-danger">
        <IconTriangleAlert :size="12" aria-hidden="true" /> {{ summary.invalidLines }} invalid line{{ summary.invalidLines === 1 ? '' : 's' }}
      </span>
    </p>
  </section>
</template>
