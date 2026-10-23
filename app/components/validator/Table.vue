<script setup lang="ts">
import type { DomainGroup } from '#shared/types/cookies'
import { resolvePlatform } from '~/utils/platform'

/**
 * The cookie results table. One <table> drives both views so columns stay aligned:
 *  - flat view    -> paginated rows to prevent DOM bloat and freeze on large sets
 *  - grouped view -> paginated domain groups with capped rows per domain
 */
const { view, filtered, groups } = useCookieAnalysis()
const { customSites } = usePlatformFilter()

function getGroupPlatform(domain: string) {
  return resolvePlatform(domain, customSites.value)
}

const COLUMNS = ['Platform', 'Domain & Path', 'Cookie Name & Value', 'Status', 'Expires', 'Remaining', 'Source File']

// Collapsed domains (grouped view). Empty = everything expanded.
const collapsed = ref<Set<string>>(new Set())
function toggle(domain: string) {
  const next = new Set(collapsed.value)
  next.has(domain) ? next.delete(domain) : next.add(domain)
  collapsed.value = next
}

// Flat view pagination
const page = ref(1)
const pageSize = ref(100)
const PAGE_SIZE_OPTIONS = [50, 100, 250, 500]

const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))

const pagedRecords = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})

const startRecord = computed(() => (filtered.value.length === 0 ? 0 : (page.value - 1) * pageSize.value + 1))
const endRecord = computed(() => Math.min(filtered.value.length, page.value * pageSize.value))

// Grouped view pagination
const groupPage = ref(1)
const groupPageSize = ref(20)
const GROUP_PAGE_SIZE_OPTIONS = [10, 20, 50]

const totalGroupPages = computed(() => Math.max(1, Math.ceil(groups.value.length / groupPageSize.value)))

const pagedGroups = computed(() => {
  const start = (groupPage.value - 1) * groupPageSize.value
  return groups.value.slice(start, start + groupPageSize.value)
})

const startGroup = computed(() => (groups.value.length === 0 ? 0 : (groupPage.value - 1) * groupPageSize.value + 1))
const endGroup = computed(() => Math.min(groups.value.length, groupPage.value * groupPageSize.value))

// Per-domain row capping to prevent single domains with thousands of cookies from stalling the DOM
const expandedAllGroups = ref<Set<string>>(new Set())
const DOMAIN_INITIAL_LIMIT = 25

function isGroupFullyExpanded(domain: string): boolean {
  return expandedAllGroups.value.has(domain)
}

function toggleExpandAll(domain: string) {
  const next = new Set(expandedAllGroups.value)
  next.has(domain) ? next.delete(domain) : next.add(domain)
  expandedAllGroups.value = next
}

function visibleCookies(group: DomainGroup) {
  if (isGroupFullyExpanded(group.domain) || group.cookies.length <= DOMAIN_INITIAL_LIMIT) {
    return group.cookies
  }
  return group.cookies.slice(0, DOMAIN_INITIAL_LIMIT)
}

// Reset pages when filters or datasets change
watch(
  () => [filtered.value.length, pageSize.value],
  () => {
    if (page.value > totalPages.value) {
      page.value = totalPages.value
    }
  },
)

watch(
  () => [groups.value.length, groupPageSize.value],
  () => {
    if (groupPage.value > totalGroupPages.value) {
      groupPage.value = totalGroupPages.value
    }
  },
)

// Jump to page 1 on view switch
watch(view, () => {
  page.value = 1
  groupPage.value = 1
})
</script>

<template>
  <div class="overflow-x-auto rounded-panel border border-line bg-panel">
    <table class="w-full min-w-[860px] border-collapse text-left text-[13px]">
      <thead>
        <tr class="bg-sand/70 text-[11px] font-bold tracking-wide text-muted uppercase">
          <th
            v-for="col in COLUMNS"
            :key="col"
            scope="col"
            class="sticky top-0 z-10 bg-sand/95 px-3 py-2.5 font-bold backdrop-blur-sm"
          >
            {{ col }}
          </th>
        </tr>
      </thead>

      <!-- Flat view: paginated rows -->
      <tbody v-if="view === 'flat'" class="rows-resolve">
        <ValidatorCookieRow v-for="record in pagedRecords" :key="record.id" :record="record" />
      </tbody>

      <!-- Grouped view: paginated domain groups with capped rows per domain -->
      <template v-else>
        <tbody v-for="group in pagedGroups" class="rows-resolve" :key="group.domain">
          <tr class="border-t border-line-warm bg-sand/40">
            <th scope="colgroup" :colspan="COLUMNS.length" class="px-3 py-2">
              <button
                type="button"
                class="flex w-full items-center gap-2 text-left cursor-pointer"
                :aria-expanded="!collapsed.has(group.domain)"
                @click="toggle(group.domain)"
              >
                <IconChevronDown
                  :size="16"
                  class="shrink-0 text-muted transition-transform"
                  :class="collapsed.has(group.domain) ? '-rotate-90' : ''"
                  aria-hidden="true"
                />
                <span
                  class="rounded px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase"
                  :class="getGroupPlatform(group.domain).isKnown ? 'bg-forest text-cream' : 'bg-sand text-muted border border-line'"
                >
                  {{ getGroupPlatform(group.domain).name }}
                </span>
                <span class="font-display text-[15px] font-bold tracking-[-0.01em] text-forest">
                  {{ group.domain }}
                </span>
                <span class="text-[12px] font-semibold text-muted">
                  {{ group.cookies.length }} cookie{{ group.cookies.length === 1 ? '' : 's' }}
                </span>
                <span class="ml-auto flex items-center gap-1.5 text-[11px] font-bold">
                  <span v-if="group.notExpired" class="rounded-cell bg-ok-tile px-2 py-0.5 text-ok">
                    {{ group.notExpired }} valid
                  </span>
                  <span v-if="group.expired" class="rounded-cell bg-danger-tile px-2 py-0.5 text-danger">
                    {{ group.expired }} expired
                  </span>
                  <span v-if="group.session" class="rounded-cell bg-neutral-tile px-2 py-0.5 text-neutral">
                    {{ group.session }} session
                  </span>
                  <span v-if="group.unknown" class="rounded-cell bg-unknown-tile px-2 py-0.5 text-unknown">
                    {{ group.unknown }} unknown
                  </span>
                </span>
              </button>
            </th>
          </tr>
          <ValidatorCookieRow
            v-for="record in visibleCookies(group)"
            v-show="!collapsed.has(group.domain)"
            :key="record.id"
            :record="record"
          />
          <tr
            v-if="!collapsed.has(group.domain) && group.cookies.length > DOMAIN_INITIAL_LIMIT"
            class="border-t border-line/60 bg-sand/20"
          >
            <td :colspan="COLUMNS.length" class="px-4 py-2 text-center text-xs text-muted">
              <span v-if="!isGroupFullyExpanded(group.domain)">
                Showing {{ DOMAIN_INITIAL_LIMIT }} of {{ group.cookies.length }} cookies for
                <span class="font-semibold text-forest">{{ group.domain }}</span>.
                <button
                  type="button"
                  class="ml-2 font-bold text-green hover:underline cursor-pointer"
                  @click="toggleExpandAll(group.domain)"
                >
                  Show all {{ group.cookies.length }} cookies
                </button>
              </span>
              <span v-else>
                Showing all {{ group.cookies.length }} cookies for
                <span class="font-semibold text-forest">{{ group.domain }}</span>.
                <button
                  type="button"
                  class="ml-2 font-bold text-green hover:underline cursor-pointer"
                  @click="toggleExpandAll(group.domain)"
                >
                  Show less
                </button>
              </span>
            </td>
          </tr>
        </tbody>
      </template>
    </table>

    <p v-if="filtered.length === 0" class="px-4 py-10 text-center text-sm text-muted">
      No cookies match the current filter.
    </p>

    <!-- High-Performance Pagination Bar -->
    <div
      v-if="filtered.length > 0"
      class="flex flex-col gap-3 border-t border-line bg-sand/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between text-[12px]"
    >
      <!-- Summary Counter -->
      <div class="text-muted">
        <template v-if="view === 'flat'">
          Showing
          <span class="font-bold text-forest">{{ startRecord }}</span>
          to
          <span class="font-bold text-forest">{{ endRecord }}</span>
          of
          <span class="font-bold text-forest">{{ filtered.length.toLocaleString() }}</span>
          cookies
        </template>
        <template v-else>
          Showing domain groups
          <span class="font-bold text-forest">{{ startGroup }}</span>
          to
          <span class="font-bold text-forest">{{ endGroup }}</span>
          of
          <span class="font-bold text-forest">{{ groups.length.toLocaleString() }}</span>
          domains ({{ filtered.length.toLocaleString() }} total cookies)
        </template>
      </div>

      <!-- Pagination Navigation & Controls -->
      <div class="flex flex-wrap items-center gap-3">
        <!-- Page size selector -->
        <div class="flex items-center gap-1.5 text-muted">
          <span>Rows:</span>
          <select
            v-if="view === 'flat'"
            v-model="pageSize"
            class="rounded-field border border-line bg-panel px-2 py-1 font-semibold text-forest focus:outline-none"
            aria-label="Cookies per page"
          >
            <option v-for="opt in PAGE_SIZE_OPTIONS" :key="opt" :value="opt">
              {{ opt }}
            </option>
          </select>
          <select
            v-else
            v-model="groupPageSize"
            class="rounded-field border border-line bg-panel px-2 py-1 font-semibold text-forest focus:outline-none"
            aria-label="Domains per page"
          >
            <option v-for="opt in GROUP_PAGE_SIZE_OPTIONS" :key="opt" :value="opt">
              {{ opt }}
            </option>
          </select>
        </div>

        <!-- Flat View Navigation -->
        <div v-if="view === 'flat' && totalPages > 1" class="flex items-center gap-1">
          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="page <= 1"
            title="First Page"
            @click="page = 1"
          >
            « First
          </button>
          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="page <= 1"
            title="Previous Page"
            @click="page--"
          >
            ‹ Prev
          </button>

          <span class="px-2 font-medium text-forest">
            Page <span class="font-bold">{{ page }}</span> of <span class="font-bold">{{ totalPages }}</span>
          </span>

          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="page >= totalPages"
            title="Next Page"
            @click="page++"
          >
            Next ›
          </button>
          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="page >= totalPages"
            title="Last Page"
            @click="page = totalPages"
          >
            Last »
          </button>
        </div>

        <!-- Grouped View Navigation -->
        <div v-if="view === 'grouped' && totalGroupPages > 1" class="flex items-center gap-1">
          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="groupPage <= 1"
            title="First Page"
            @click="groupPage = 1"
          >
            « First
          </button>
          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="groupPage <= 1"
            title="Previous Page"
            @click="groupPage--"
          >
            ‹ Prev
          </button>

          <span class="px-2 font-medium text-forest">
            Page <span class="font-bold">{{ groupPage }}</span> of <span class="font-bold">{{ totalGroupPages }}</span>
          </span>

          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="groupPage >= totalGroupPages"
            title="Next Page"
            @click="groupPage++"
          >
            Next ›
          </button>
          <button
            type="button"
            class="rounded-[10px] border border-line bg-panel px-2.5 py-1 font-bold text-forest hover:border-forest/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            :disabled="groupPage >= totalGroupPages"
            title="Last Page"
            @click="groupPage = totalGroupPages"
          >
            Last »
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
