<script setup lang="ts">
import type { StatusFilter, ViewMode } from '~/composables/useCookieAnalysis'
import { resolvePlatform } from '~/utils/platform'

/**
 * Controls over the results: search, platform filter, status filter, grouped/flat view, exports and reset.
 */
const {
  search,
  statusFilter,
  selectedPlatform,
  view,
  filtered,
  records,
  exportJson,
  exportCsv,
  reset,
} = useCookieAnalysis()

const { filterEnabled, addedPlatformNames, customSites } = usePlatformFilter()

const availablePlatforms = computed(() => {
  const set = new Set<string>()
  for (const r of records.value) {
    const p = resolvePlatform(r.domain, customSites.value)
    set.add(p.name)
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b))
})

const STATUS: { value: StatusFilter; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'NOT_EXPIRED', label: 'Valid' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'SESSION', label: 'Session' },
  { value: 'UNKNOWN', label: 'Unknown' },
]

const VIEWS: { value: ViewMode; label: string }[] = [
  { value: 'grouped', label: 'Grouped' },
  { value: 'flat', label: 'Flat' },
]
</script>

<template>
  <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
    <div class="flex flex-1 flex-wrap items-center gap-2">
      <!-- Search -->
      <label class="relative flex min-w-[220px] flex-1 items-center lg:max-w-xs">
        <IconSearch :size="15" class="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
        <span class="sr-only">Search by domain, cookie name, or path</span>
        <input
          v-model="search"
          type="search"
          placeholder="Search domain, cookie, path…"
          class="w-full rounded-field border border-line bg-panel py-2 pr-3 pl-9 text-[13px] text-forest placeholder:text-muted"
        >
      </label>

      <!-- Platform Dropdown Filter (matches Validated Sessions style) -->
      <div v-if="availablePlatforms.length > 0" class="flex items-center gap-1.5 text-[12px]">
        <select
          v-model="selectedPlatform"
          class="rounded-field border border-line bg-panel px-3 py-1.5 text-[12px] font-bold text-forest focus:outline-none focus:border-green cursor-pointer shadow-xs hover:border-forest/40"
          aria-label="Filter by platform"
        >
          <option value="ALL">All platforms</option>
          <option v-for="p in availablePlatforms" :key="p" :value="p">
            {{ p }}
          </option>
        </select>
      </div>

      <!-- Status filter -->
      <div class="flex flex-wrap gap-1" role="group" aria-label="Filter by local status">
        <button
          v-for="s in STATUS"
          :key="s.value"
          type="button"
          class="rounded-field border px-3 py-1.5 text-[12px] font-bold transition-colors cursor-pointer"
          :class="
            statusFilter === s.value
              ? 'border-forest bg-forest text-cream'
              : 'border-line bg-panel text-body hover:border-forest/40'
          "
          :aria-pressed="statusFilter === s.value"
          @click="statusFilter = s.value"
        >
          {{ s.label }}
        </button>
      </div>

      <!-- Platform Target Filter Toggle -->
      <button
        type="button"
        class="rounded-field border px-3 py-1.5 text-[12px] font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5"
        :class="
          filterEnabled
            ? 'border-green bg-ok-tile text-ok hover:bg-ok-tile/80'
            : 'border-line bg-panel text-muted hover:border-forest/40 hover:text-body'
        "
        :title="filterEnabled ? 'Only showing added platforms' : 'Showing all domains'"
        @click="filterEnabled = !filterEnabled"
      >
        <IconShieldCheck :size="13" />
        <span>{{ filterEnabled ? `Targeted (${addedPlatformNames.length + customSites.length})` : 'All Domains' }}</span>
      </button>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <!-- Start validation shortcut -->
      <NuxtLink
        to="/validate"
        class="inline-flex items-center gap-1.5 rounded-field border border-green bg-ok-tile/60 px-3 py-2 text-[12px] font-bold text-ok transition-colors hover:bg-ok-tile"
        title="Go to validation pipeline to verify sessions in browser"
      >
        <IconPlay :size="13" /> Validate Sessions
      </NuxtLink>

      <!-- View toggle -->
      <div class="inline-flex rounded-field border border-line bg-panel p-0.5" role="group" aria-label="View">
        <button
          v-for="v in VIEWS"
          :key="v.value"
          type="button"
          class="rounded-[11px] px-3 py-1.5 text-[12px] font-bold transition-colors cursor-pointer"
          :class="view === v.value ? 'bg-forest text-cream' : 'text-body hover:text-forest'"
          :aria-pressed="view === v.value"
          @click="view = v.value"
        >
          {{ v.label }}
        </button>
      </div>

      <!-- Exports -->
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-field border border-line bg-panel px-3 py-2 text-[12px] font-bold text-forest transition-colors hover:border-forest/40 disabled:opacity-50 cursor-pointer"
        :disabled="records.length === 0"
        @click="exportCsv"
      >
        <IconDownload :size="14" aria-hidden="true" /> CSV
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-field border border-line bg-panel px-3 py-2 text-[12px] font-bold text-forest transition-colors hover:border-forest/40 disabled:opacity-50 cursor-pointer"
        :disabled="records.length === 0"
        @click="exportJson"
      >
        <IconDownload :size="14" aria-hidden="true" /> JSON
      </button>

      <!-- Reset -->
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-field border border-line bg-panel px-3 py-2 text-[12px] font-bold text-danger transition-colors hover:border-danger/50 hover:bg-danger-tile cursor-pointer"
        @click="reset"
      >
        <IconTrash2 :size="14" aria-hidden="true" /> Clear
      </button>
    </div>
  </div>

  <p class="mt-2 text-[12px] text-muted">
    Showing <span class="font-semibold text-body">{{ filtered.length }}</span>
    of {{ records.length }} cookie{{ records.length === 1 ? '' : 's' }}
    <span v-if="selectedPlatform !== 'ALL'" class="ml-1 font-semibold text-forest">
      (filtered to {{ selectedPlatform }})
    </span>
  </p>
</template>
