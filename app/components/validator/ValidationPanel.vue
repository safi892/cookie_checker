<script setup lang="ts">
import { validationStatusDisplay } from '#shared/utils/status-display'

/**
 * Phase 2 — the live validation pipeline (ARCHITECTURE.md §3/§13/§18).
 *
 * Validation starts automatically as soon as cookies are imported. Every site's
 * whole cookie bundle is tested (an exact profile where we have one, otherwise a
 * configured platform/profile check). Records are shown as a
 * live table so you can watch each flip Valid / Invalid / etc. in realtime. Only
 * VALID sessions are persisted. The run can be stopped at any time.
 */
const { checkedAt, raw, addFiles } = useCookieAnalysis()
const {
  browserAvailable,
  downloadState,
  downloadBrowser,
  testableSites,
  updates,
  activeId,
  activeSteps,
  running,
  jobId,
  bundles,
  testableCount,
  doneCount,
  validCount,
  discoveredTotal,
  validBundles,
  runStartedAt,
  runFinishedAt,
  runDurationMs,
  concurrency,
  error,
  diagnostics,
  loadStatus,
  validate,
  cancel,
  resume,
} = useCookieValidation()
const { exporting, exportSessions } = useSessionExport()

// Live elapsed run timer
const now = ref(Date.now())
let timerInterval: ReturnType<typeof setInterval> | null = null

watch(running, (isRunning) => {
  if (isRunning) {
    now.value = Date.now()
    if (!timerInterval) {
      timerInterval = setInterval(() => {
        now.value = Date.now()
      }, 250)
    }
  } else {
    if (timerInterval) {
      clearInterval(timerInterval)
      timerInterval = null
    }
  }
}, { immediate: true })

onUnmounted(() => {
  if (timerInterval) {
    clearInterval(timerInterval)
    timerInterval = null
  }
})

async function saveCompletedResults(): Promise<void> {
  const id = jobId.value
  if (!id || exporting.value) return

  try {
    let result: { ids: string[]; count: number; running: boolean }
    for (let attempt = 0; attempt < 20; attempt++) {
      result = await $fetch<{ ids: string[]; count: number; running: boolean }>(`/api/validation/results?jobId=${encodeURIComponent(id)}`)
      if (!result.running) break
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    if (!result!.ids.length) return
    await exportSessions(result!.ids, 'Partial Validation')
  } catch {
    // useSessionExport exposes the user-facing export error; keep the panel stable.
  }
}

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '0s'
  if (ms < 1000) return `${ms}ms`
  const totalSec = Math.floor(ms / 1000)
  if (totalSec < 60) {
    return `${(ms / 1000).toFixed(1)}s`
  }
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  if (mins < 60) {
    return `${mins}m ${secs}s`
  }
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return `${hours}h ${remMins}m ${secs}s`
}

const elapsedMs = computed(() => {
  if (running.value && runStartedAt.value) {
    return Math.max(0, now.value - runStartedAt.value)
  }
  return runDurationMs.value
})

const formattedDuration = computed(() => formatDuration(elapsedMs.value))

const validationSpeed = computed(() => {
  const sec = elapsedMs.value / 1000
  if (sec <= 0 || doneCount.value === 0) return '0.0'
  return (doneCount.value / sec).toFixed(1)
})

const estimatedRemaining = computed(() => {
  if (!running.value || doneCount.value === 0 || total.value <= doneCount.value) return null
  const sec = elapsedMs.value / 1000
  const rate = doneCount.value / sec
  if (rate <= 0) return null
  const remainingCount = total.value - doneCount.value
  const remSec = Math.round(remainingCount / rate)
  return formatDuration(remSec * 1000)
})

const startedTimeFormatted = computed(() => {
  if (!runStartedAt.value) return null
  const d = new Date(runStartedAt.value)
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
})

const finishedTimeFormatted = computed(() => {
  if (!runFinishedAt.value) return null
  const d = new Date(runFinishedAt.value)
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
})

// Don't re-validate the same imported batch twice (onMounted + watch both fire).
let lastRunAt = 0
function maybeAutoValidate() {
  if (running.value || !checkedAt.value || checkedAt.value === lastRunAt) return
  if (raw.value.length === 0) return
  lastRunAt = checkedAt.value
  validate()
}

onMounted(async () => {
  await loadStatus(false)
  if (!running.value) {
    await resume()
  }
  maybeAutoValidate()
})
// …and every later upload re-triggers once the parser and browser status are ready.
watch([checkedAt, browserAvailable, () => raw.value.length], () => maybeAutoValidate())

// Keep the record currently being tested visible inside the scroll box, so the live
// data stays in view without the user scrolling the page.
const listEl = ref<HTMLElement | null>(null)
watch(activeId, async (id) => {
  if (!id) return
  await nextTick()
  const row = listEl.value?.querySelector<HTMLElement>(`[data-id="${id}"]`)
  row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
})

interface Row {
  id: string
  site: string
  sourceFile?: string
  cookieCount: number
  earliestExpiry: string | null
  status: string
  verdict?: string
  result: string
  platform?: string
  metadata?: Record<string, unknown>
  persisted?: boolean
  durationMs?: number | null
  httpStatus?: number | null
}

/**
 * Filter rows to only successful / validated authenticated accounts.
 * Reads directly from the O(1) incremental validBundles array without scanning thousands of rows.
 */
const successfulRows = computed<Row[]>(() => {
  return validBundles.value.map((x) => ({
    id: x.id,
    site: x.site,
    sourceFile: x.sourceFile,
    cookieCount: x.cookieCount,
    earliestExpiry: x.earliestExpiry,
    status: x.status,
    verdict: x.verdict,
    result: x.result,
    platform: x.platform,
    metadata: x.metadata,
    persisted: x.persisted,
    durationMs: x.durationMs,
    httpStatus: x.httpStatus,
  }))
})

// Platform filter dropdown
const selectedPlatform = ref<string>('all')

const platformOptions = computed(() => {
  const counts = new Map<string, number>()
  for (const row of successfulRows.value) {
    const p = (row.platform && row.platform !== 'generic')
      ? row.platform.toUpperCase()
      : row.site.split('.')[0]?.toUpperCase() || 'OTHER'
    counts.set(p, (counts.get(p) || 0) + 1)
  }

  // Also include platforms from updates in stream view
  for (const row of visibleRows.value) {
    const p = (row.platform && row.platform !== 'generic')
      ? row.platform.toUpperCase()
      : row.site.split('.')[0]?.toUpperCase() || 'OTHER'
    if (!counts.has(p)) counts.set(p, 0)
  }

  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
})

const filteredVisibleRows = computed<Row[]>(() => {
  if (selectedPlatform.value === 'all') return visibleRows.value
  const target = selectedPlatform.value.toLowerCase()
  return visibleRows.value.filter((row) => {
    const p = ((row.platform && row.platform !== 'generic') ? row.platform : row.site.split('.')[0] || '').toLowerCase()
    return p === target || row.site.toLowerCase().includes(target)
  })
})

// View mode: 'success' (table of validated accounts) vs 'stream' (live in-flight testing queue)
const currentView = ref<'success' | 'stream'>('stream')

// Automatically transition to the success table when the first valid account is found
watch(validCount, (newVal, oldVal) => {
  if (newVal > 0 && oldVal === 0) {
    currentView.value = 'success'
  }
})

const expandedSuccess = ref<Set<string>>(new Set())
function toggleSuccessExpand(id: string) {
  const next = new Set(expandedSuccess.value)
  next.has(id) ? next.delete(id) : next.add(id)
  expandedSuccess.value = next
}

function getAccountIdentity(m?: Record<string, unknown>): { name: string; type: string } | null {
  if (!m) return null
  const keys: [string, string][] = [
    ['username', 'Username'],
    ['nickname', 'Nickname'],
    ['email', 'Email'],
    ['name', 'Name'],
    ['handle', 'Handle'],
    ['channelTitle', 'Channel'],
    ['displayName', 'Display Name'],
    ['accountName', 'Account'],
    ['steamId', 'Steam ID'],
    ['accountId', 'Account ID'],
  ]
  for (const [k, type] of keys) {
    if (m[k] && typeof m[k] === 'string' && (m[k] as string).trim()) {
      return { name: (m[k] as string).trim(), type }
    }
  }
  return null
}

function formatBadgeValue(v: unknown): string {
  if (typeof v === 'number') {
    if (v >= 1_000_000_000) return (v / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B'
    if (v >= 1_000_000) return (v / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
    if (v >= 10_000) return (v / 1_000).toFixed(1).replace(/\.0$/, '') + 'K'
    return v.toLocaleString('en-US')
  }
  return String(v)
}

function getAccountBadges(m?: Record<string, unknown>): { label: string; value: string }[] {
  if (!m) return []
  const list: { label: string; value: string }[] = []
  const candidates: [string, string][] = [
    ['plan', 'Plan'],
    ['karma', 'Karma'],
    ['subscription', 'Tier'],
    ['product', 'Product'],
    ['country', 'Country'],
    ['followers', 'Followers'],
    ['followerCount', 'Followers'],
    ['following', 'Following'],
    ['subscribers', 'Subs'],
    ['subscriberCount', 'Subs'],
    ['likes', 'Likes'],
    ['videos', 'Videos'],
    ['tweets', 'Tweets'],
    ['posts', 'Posts'],
    ['views', 'Views'],
    ['games', 'Games'],
    ['friends', 'Friends'],
    ['inbox', 'Inbox'],
    ['unread', 'Unread'],
    ['balance', 'Balance'],
    ['credits', 'Credits'],
    ['coins', 'Coins'],
    ['robux', 'Robux'],
    ['wallet', 'Wallet'],
    ['nitro', 'Nitro'],
    ['prime', 'Prime'],
    ['level', 'Level'],
    ['gold', 'Gold'],
    ['premium', 'Premium'],
    ['payments', 'Payments'],
    ['paymentCount', 'Payments'],
    ['payouts', 'Payouts'],
    ['coupons', 'Coupons'],
    ['patronCount', 'Patrons'],
    ['isCreator', 'Creator'],
    ['reputation', 'Reputation'],
    ['partner', 'Partner'],
    ['affiliate', 'Affiliate'],
    ['projects', 'Projects'],
    ['limits', 'Limits'],
    ['workspaces', 'Workspaces'],
    ['searches', 'Searches'],
  ]
  for (const [k, label] of candidates) {
    if (m[k] !== undefined && m[k] !== null && m[k] !== '') {
      if (typeof m[k] === 'boolean' && !m[k]) continue
      list.push({ label, value: formatBadgeValue(m[k]) })
    }
  }
  return list.slice(0, 6)
}

const total = computed(() => Math.max(bundles.value.length, discoveredTotal.value, doneCount.value, Object.keys(updates.value).length))
const MAX_VISIBLE_ROWS = 80

const visibleRows = computed<Row[]>(() => {
  const uList = Object.values(updates.value)
  const source = uList.length > 0 ? uList : bundles.value
  const count = Math.min(source.length, MAX_VISIBLE_ROWS)
  const visible: Row[] = []

  for (let i = 0; i < count; i++) {
    const item = source[i]
    if (!item) continue
    visible.push({
      id: item.id,
      site: item.site,
      sourceFile: item.sourceFile,
      cookieCount: item.cookieCount,
      earliestExpiry: item.earliestExpiry,
      status: (item as BundleUpdate).status || 'READY',
      verdict: (item as BundleUpdate).verdict,
      result: (item as BundleUpdate).result || (testableSites.value.includes(item.site) ? 'Ready · configured profile' : 'Ready · allowlist check'),
      platform: (item as BundleUpdate).platform,
      metadata: (item as BundleUpdate).metadata,
      persisted: (item as BundleUpdate).persisted,
    })
  }

  if (activeId.value && !visible.some((row) => row.id === activeId.value)) {
    const activeUpdate = updates.value[activeId.value]
    if (activeUpdate && visible.length > 0) {
      visible[visible.length - 1] = {
        id: activeUpdate.id,
        site: activeUpdate.site,
        sourceFile: activeUpdate.sourceFile,
        cookieCount: activeUpdate.cookieCount,
        earliestExpiry: activeUpdate.earliestExpiry,
        status: activeUpdate.status,
        verdict: activeUpdate.verdict,
        result: activeUpdate.result,
        platform: activeUpdate.platform,
        metadata: activeUpdate.metadata,
        persisted: activeUpdate.persisted,
      }
    }
  }

  return visible
})

const hiddenRows = computed(() => Math.max(0, total.value - visibleRows.value.length))

/** For the record currently being tested, show its live step instead of the label. */
const currentStep = computed(() => {
  const f = activeSteps.value[activeSteps.value.length - 1]
  if (!f) return ''
  return f.detail ? `${f.label} — ${f.detail}` : f.label
})

function detailFor(row: Row): string {
  if (row.id === activeId.value && currentStep.value) return currentStep.value
  return row.result
}

function loadDemo(kind: 'valid' | 'rejected') {
  const val = kind === 'valid' ? 'valid' : 'expired'
  const content = [
    '# CookieCheck demo bundle (localhost)',
    `localhost\tFALSE\t/\tFALSE\t0\tdemo_session\t${val}`,
    'localhost\tFALSE\t/\tFALSE\t1999999999\tdemo_prefs\tdarkmode',
  ].join('\n')
  addFiles([new File([content], `demo-${kind}.txt`, { type: 'text/plain' })])
}

type SuccessSortKey = 'none' | 'plan' | 'karma' | 'platform' | 'account' | 'cookies'
const successSortKey = ref<SuccessSortKey>('plan')
const successSortDir = ref<'asc' | 'desc'>('desc')
const selectedPlanFilter = ref<'all' | 'paid' | 'free'>('all')

const sortSelection = computed<string>({
  get() {
    if (successSortKey.value === 'karma') {
      return successSortDir.value === 'asc' ? 'karma-asc' : 'karma-desc'
    }
    if (successSortKey.value === 'plan') {
      return successSortDir.value === 'asc' ? 'plan-asc' : 'plan-desc'
    }
    if (successSortKey.value === 'cookies') {
      return successSortDir.value === 'asc' ? 'cookies-asc' : 'cookies-desc'
    }
    return successSortKey.value
  },
  set(val: string) {
    if (val === 'karma-desc') {
      successSortKey.value = 'karma'
      successSortDir.value = 'desc'
    } else if (val === 'karma-asc') {
      successSortKey.value = 'karma'
      successSortDir.value = 'asc'
    } else if (val === 'plan-desc') {
      successSortKey.value = 'plan'
      successSortDir.value = 'desc'
    } else if (val === 'plan-asc') {
      successSortKey.value = 'plan'
      successSortDir.value = 'asc'
    } else if (val === 'cookies') {
      successSortKey.value = 'cookies'
      successSortDir.value = 'desc'
    } else {
      successSortKey.value = val as SuccessSortKey
      successSortDir.value = 'desc'
    }
    successPage.value = 1
  },
})

function extractRowPlan(row: Row): string {
  const m = row.metadata
  if (!m) return ''
  if (m.plan != null && String(m.plan).trim()) return String(m.plan).trim()
  if (m.tier != null && String(m.tier).trim()) return String(m.tier).trim()
  if (m.subscription != null && String(m.subscription).trim()) return String(m.subscription).trim()
  if (m.product != null && String(m.product).trim()) return String(m.product).trim()
  if (m.nitro) return String(m.nitro).trim()
  if (m.isPro) return 'Pro'
  if (m.superhost) return 'Superhost'
  if (m.isHost) return 'Host'
  const badges = getAccountBadges(m)
  const planBadge = badges.find((b) => b.label.toLowerCase() === 'plan' || b.label.toLowerCase() === 'tier')
  if (planBadge) return planBadge.value
  return ''
}

function getPlanRank(planRaw: string): number {
  const p = planRaw.toLowerCase().trim()
  if (!p) return 0
  if (p.includes('enterprise') || p.includes('business') || p.includes('org')) return 60
  if (p.includes('team')) return 55
  if (p.includes('plus') || p.includes('pro+') || p.includes('ultra')) return 50
  if (p.includes('pro') || p.includes('premium')) return 45
  if (p.includes('personal pro')) return 45
  if (p.includes('nitro') || p.includes('superhost') || p.includes('host')) return 40
  if (p.includes('standard') || p.includes('paid')) return 30
  if (p.includes('free') || p.includes('basic') || p === 'no nitro') return 10
  return 25
}

function isPaidPlan(planRaw: string): boolean {
  return getPlanRank(planRaw) >= 25
}

function isBadgePaidPlan(label: string, value: string): boolean {
  if (label.toLowerCase() !== 'plan' && label.toLowerCase() !== 'tier') return false
  return isPaidPlan(value)
}

const paidCount = computed(() => {
  return successfulRows.value.filter((r) => isPaidPlan(extractRowPlan(r))).length
})

const freeCount = computed(() => {
  return successfulRows.value.filter((r) => !isPaidPlan(extractRowPlan(r))).length
})

function toggleSort(key: SuccessSortKey) {
  if (successSortKey.value === key) {
    if (successSortDir.value === 'desc') {
      successSortDir.value = 'asc'
    } else {
      successSortKey.value = 'none'
      successSortDir.value = 'desc'
    }
  } else {
    successSortKey.value = key
    successSortDir.value = 'desc'
  }
  successPage.value = 1
}

function togglePlanOrKarmaSort() {
  if (selectedPlatform.value.toLowerCase() === 'reddit' || successSortKey.value === 'karma') {
    toggleSort('karma')
  } else {
    toggleSort('plan')
  }
}

const filteredSuccessRows = computed<Row[]>(() => {
  let list = successfulRows.value

  // 1. Platform filter
  if (selectedPlatform.value !== 'all') {
    const target = selectedPlatform.value.toLowerCase()
    list = list.filter((row) => {
      const p = ((row.platform && row.platform !== 'generic') ? row.platform : row.site.split('.')[0] || '').toLowerCase()
      return p === target || row.site.toLowerCase().includes(target)
    })
  }

  // 2. Plan filter (all / paid / free)
  if (selectedPlanFilter.value === 'paid') {
    list = list.filter((row) => isPaidPlan(extractRowPlan(row)))
  } else if (selectedPlanFilter.value === 'free') {
    list = list.filter((row) => !isPaidPlan(extractRowPlan(row)))
  }

  // 3. Sorting
  if (successSortKey.value === 'none') {
    return list
  }

  const dir = successSortDir.value === 'desc' ? 1 : -1

  return [...list].sort((a, b) => {
    if (successSortKey.value === 'karma') {
      const karmaA = Number(a.metadata?.karma) || 0
      const karmaB = Number(b.metadata?.karma) || 0
      if (karmaA !== karmaB) {
        return (karmaB - karmaA) * dir
      }
      const idA = (getAccountIdentity(a.metadata)?.name || a.site).toLowerCase()
      const idB = (getAccountIdentity(b.metadata)?.name || b.site).toLowerCase()
      return idA.localeCompare(idB)
    }

    if (successSortKey.value === 'plan') {
      const planA = extractRowPlan(a)
      const planB = extractRowPlan(b)
      const rankA = getPlanRank(planA)
      const rankB = getPlanRank(planB)

      if (rankA !== rankB) {
        return (rankB - rankA) * dir
      }
      const cmp = planA.localeCompare(planB)
      if (cmp !== 0) return cmp * dir

      const idA = getAccountIdentity(a.metadata)?.name || a.site
      const idB = getAccountIdentity(b.metadata)?.name || b.site
      return idA.localeCompare(idB)
    }

    if (successSortKey.value === 'platform') {
      const pA = (a.platform || a.site).toLowerCase()
      const pB = (b.platform || b.site).toLowerCase()
      return (pA < pB ? -1 : pA > pB ? 1 : 0) * dir
    }

    if (successSortKey.value === 'account') {
      const idA = (getAccountIdentity(a.metadata)?.name || a.site).toLowerCase()
      const idB = (getAccountIdentity(b.metadata)?.name || b.site).toLowerCase()
      return (idA < idB ? -1 : idA > idB ? 1 : 0) * dir
    }

    if (successSortKey.value === 'cookies') {
      return (b.cookieCount - a.cookieCount) * dir
    }

    return 0
  })
})

// Pagination for successful accounts table to prevent DOM freeze
const successPage = ref(1)
const successPageSize = ref(25)
const totalSuccessPages = computed(() => Math.max(1, Math.ceil(filteredSuccessRows.value.length / successPageSize.value)))
const pagedSuccessRows = computed(() => {
  const start = (successPage.value - 1) * successPageSize.value
  return filteredSuccessRows.value.slice(start, start + successPageSize.value)
})

watch(selectedPlatform, (newP) => {
  if (newP.toLowerCase() === 'reddit') {
    successSortKey.value = 'karma'
    successSortDir.value = 'desc'
  }
  successPage.value = 1
})

watch([selectedPlanFilter, successSortKey, successSortDir], () => {
  successPage.value = 1
})

// Reset success page if data is cleared
watch(() => successfulRows.value.length, (len) => {
  if (len === 0) successPage.value = 1
  else if (successPage.value > totalSuccessPages.value) successPage.value = totalSuccessPages.value
})
</script>

<template>
  <section aria-label="Session validation pipeline" class="rounded-panel border border-line bg-panel p-4">
    <!-- Header -->
    <div class="flex flex-wrap items-center gap-2">
      <IconShieldCheck :size="18" class="text-green" aria-hidden="true" />
      <h2 class="text-[15px] font-bold text-forest">Session validation pipeline</h2>
      <span class="rounded-cell bg-forest px-2 py-0.5 text-[11px] font-bold tracking-wide text-cream uppercase">Live</span>
      <span
        class="ml-auto inline-flex items-center gap-1.5 rounded-cell px-2.5 py-1 text-[12px] font-bold"
        :class="browserAvailable === false ? 'bg-warn-tile text-warn' : browserAvailable ? 'bg-ok-tile text-ok' : 'bg-neutral-tile text-neutral'"
      >
        <span class="size-1.5 rounded-full" :class="browserAvailable === false ? 'bg-warn' : browserAvailable ? 'bg-ok' : 'bg-neutral'" aria-hidden="true" />
        {{ browserAvailable === false ? 'Browser unavailable (Fast HTTP)' : browserAvailable ? 'Chromium / Edge ready' : 'Checking…' }}
      </span>
    </div>

    <p class="mt-2 max-w-[68ch] text-[13px] leading-relaxed text-body">
      Validation <span class="font-semibold text-forest">starts automatically</span> on import. Each
      site's whole cookie bundle is loaded into an isolated headless browser and the site is actually
      visited — one record at a time. Only sessions confirmed valid are saved. Large uploads take a
      while (a few seconds per site); you can stop anytime.
    </p>

    <!-- Live Chromium Download Progress Banner -->
    <div
      v-if="downloadState.downloading"
      class="mt-2.5 rounded-field border border-neutral/30 bg-neutral-tile/90 p-3 text-[12px] text-neutral /50 /20 "
    >
      <div class="flex items-center justify-between mb-1.5 font-semibold">
        <span class="inline-flex items-center gap-1.5">
          <IconRotateCw :size="14" class="animate-spin text-neutral " />
          Downloading Chromium browser automatically…
        </span>
        <span class="font-mono text-[11px]">{{ downloadState.progressPercent }}%</span>
      </div>
      <div class="h-2 w-full overflow-hidden rounded-full bg-neutral-tile /50">
        <div
          class="h-full bg-neutral transition-all duration-300 "
          :style="{ width: `${downloadState.progressPercent}%` }"
        />
      </div>
      <p v-if="downloadState.totalBytes > 0" class="mt-1.5 font-mono text-[11px] text-neutral ">
        {{ (downloadState.downloadedBytes / (1024 * 1024)).toFixed(1) }} MB / {{ (downloadState.totalBytes / (1024 * 1024)).toFixed(1) }} MB
      </p>
    </div>

    <!-- Notice if system browser is not detected -->
    <div
      v-else-if="browserAvailable === false"
      class="mt-2.5 rounded-field border border-warn/30 bg-warn/10 p-2.5 text-[12px] text-warn"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="leading-relaxed">
          <span class="font-bold">Notice:</span> System browser (Microsoft Edge or Google Chrome) was not detected. Fast HTTP platforms (Steam, Reddit, GOG, Roblox, Discord, ChatGPT, etc.) will still validate.
        </p>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-field bg-warn px-3 py-1.5 text-[11px] font-bold text-cream hover:bg-warn/90 transition-colors cursor-pointer shrink-0"
          @click="downloadBrowser"
        >
          <IconDownload :size="13" aria-hidden="true" />
          Download Chromium automatically
        </button>
      </div>
      <p v-if="downloadState.error" class="mt-1.5 text-danger font-semibold">
        Download failed: {{ downloadState.error }}
      </p>
    </div>

    <!-- Controls -->
    <div class="mt-3 flex flex-wrap items-center gap-2">
      <button
        v-if="running"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-field bg-danger px-4 py-2 text-[13px] font-bold text-cream transition-colors hover:opacity-90 cursor-pointer"
        @click="cancel"
      >
        <IconCircleStop :size="15" aria-hidden="true" /> Stop
      </button>
      <button
        v-else
        type="button"
        class="inline-flex items-center gap-1.5 rounded-field bg-green px-4 py-2 text-[13px] font-bold text-cream transition-colors hover:bg-green/90 disabled:cursor-not-allowed disabled:bg-sand disabled:text-neutral disabled:border-line disabled:cursor-not-allowed cursor-pointer"
        :disabled="raw.length === 0 || running"
        @click="validate"
      >
        <IconRotateCw :size="15" aria-hidden="true" />
        {{ doneCount ? 'Re-validate' : 'Validate sessions' }}
      </button>
      <button
        v-if="!running && validCount > 0 && jobId"
        type="button"
        class="inline-flex items-center gap-1.5 rounded-field border border-green bg-ok-tile px-4 py-2 text-[13px] font-bold text-green transition-colors hover:bg-green hover:text-cream disabled:cursor-wait disabled:opacity-60 cursor-pointer"
        :disabled="exporting"
        @click="saveCompletedResults"
      >
        <IconDownload :size="15" aria-hidden="true" />
        {{ exporting ? 'Saving…' : 'Save completed results' }}
      </button>

      <!-- Parallel Worker Concurrency Control -->
      <div class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-semibold text-forest">
        <IconCpu :size="14" class="text-green shrink-0" aria-hidden="true" />
        <span class="text-muted">Threads:</span>
        <select
          v-model.number="concurrency"
          :disabled="running"
          class="bg-transparent font-bold text-forest focus:outline-none cursor-pointer disabled:cursor-not-allowed"
          title="Number of parallel validation workers running simultaneously"
        >
          <option :value="10">10 Parallel (Standard)</option>
          <option :value="15">15 Parallel (Speedy)</option>
          <option :value="20">20 Parallel (Default - Fast)</option>
          <option :value="25">25 Parallel (High Speed)</option>
          <option :value="30">30 Parallel (Turbo)</option>
          <option :value="40">40 Parallel (Extreme)</option>
          <option :value="50">50 Parallel (Max Capacity)</option>
        </select>
      </div>

      <!-- Progress bar (always visible when bundles exist) -->
      <div v-if="total > 0" class="flex min-w-[220px] flex-1 items-center gap-2.5">
        <div class="h-2 flex-1 overflow-hidden rounded-full bg-line/80 relative">
          <div
            class="h-full rounded-full bg-green transition-all duration-300"
            :class="{ 'animate-pulse': running }"
            :style="{ width: `${total ? Math.min(100, Math.round((doneCount / total) * 100)) : 0}%` }"
          />
        </div>
        <span class="shrink-0 text-[12px] font-semibold text-forest tabular-nums flex items-center gap-1.5">
          <span>{{ doneCount }} / {{ total }}</span>
          <span class="text-muted font-normal">({{ total ? Math.round((doneCount / total) * 100) : 0 }}%)</span>
          <span v-if="validCount > 0" class="text-ok font-bold">· {{ validCount }} valid</span>
        </span>
      </div>
      <span v-else class="text-[12px] text-muted">
        0 bundles loaded
      </span>

      <span class="ml-auto flex items-center gap-1.5">
        <span class="text-[11px] text-muted">Demo:</span>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-field border border-line-warm bg-cream px-2.5 py-1 text-[11px] font-bold text-ok transition-colors hover:border-ok disabled:opacity-40 cursor-pointer"
          :disabled="running"
          @click="loadDemo('valid')"
        >
          <IconFlaskConical :size="12" aria-hidden="true" /> valid
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-field border border-line-warm bg-cream px-2.5 py-1 text-[11px] font-bold text-danger transition-colors hover:border-danger disabled:opacity-40 cursor-pointer"
          :disabled="running"
          @click="loadDemo('rejected')"
        >
          <IconFlaskConical :size="12" aria-hidden="true" /> rejected
        </button>
      </span>
    </div>

    <!-- Dedicated Live Progress & Status Card -->
    <div v-if="running || doneCount > 0" class="mt-3.5 rounded-field border border-green/30 bg-ok-tile/40 p-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[13px] font-semibold text-forest">
        <span class="flex items-center gap-2 min-w-0">
          <IconLoaderCircle v-if="running" :size="16" class="animate-spin text-green shrink-0" aria-hidden="true" />
          <IconCheckCircle2 v-else :size="16" class="text-ok shrink-0" aria-hidden="true" />
          <span class="truncate">{{ running ? (currentStep || 'Validating cookie sessions across threads...') : 'Validation complete' }}</span>
        </span>
        <div class="flex items-center gap-2.5 shrink-0">
          <!-- Live Time Run Badge -->
          <span
            v-if="elapsedMs > 0"
            class="inline-flex items-center gap-1.5 rounded-cell px-2.5 py-0.5 text-[11px] font-bold font-mono"
            :class="running ? 'bg-green/15 text-forest border border-green/30' : 'bg-forest text-cream'"
            :title="running ? `Validation has been running for ${formattedDuration}` : `Validation finished in ${formattedDuration}`"
          >
            <IconClock :size="12" :class="running ? 'animate-spin' : ''" />
            <span>{{ running ? 'Running: ' : 'Duration: ' }}{{ formattedDuration }}</span>
          </span>

          <span class="font-mono text-[13px] text-green font-bold shrink-0">
            {{ total ? Math.round((doneCount / total) * 100) : 0 }}% completed
          </span>
        </div>
      </div>
      <div class="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-line/80 relative">
        <div
          class="h-full bg-green rounded-full transition-all duration-300 ease-out"
          :class="{ 'animate-pulse': running }"
          :style="{ width: `${total ? Math.max(2, Math.min(100, Math.round((doneCount / total) * 100))) : 0}%` }"
        />
      </div>
      <!-- Detailed Run Statistics Grid -->
      <div class="mt-2.5 pt-2 border-t border-line/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <div class="flex flex-wrap items-center gap-2 sm:gap-3">
          <span>Tested: <strong class="text-forest">{{ doneCount }}</strong> of <strong class="text-forest">{{ total }}</strong></span>
          <span v-if="validCount > 0" class="text-ok font-semibold">· <strong class="text-ok font-bold">{{ validCount }}</strong> valid</span>
          <span v-if="doneCount > validCount" class="text-danger/90">· <strong class="font-bold text-danger">{{ doneCount - validCount }}</strong> failed</span>
          <span v-if="running && validationSpeed !== '0.0'" class="text-forest font-mono">· ⚡ <strong>{{ validationSpeed }}</strong>/sec</span>
          <span v-else-if="!running && elapsedMs > 0" class="text-forest font-mono">· ⚡ <strong>{{ validationSpeed }}</strong>/sec avg</span>
          <span v-if="running && estimatedRemaining" class="text-muted">· ETA: ~<strong class="text-forest">{{ estimatedRemaining }}</strong></span>
        </div>

        <div class="flex items-center gap-2 sm:gap-3">
          <span v-if="startedTimeFormatted" class="text-[11px]">
            Started <strong class="text-forest">{{ startedTimeFormatted }}</strong>
            <template v-if="finishedTimeFormatted"> · Finished <strong class="text-forest">{{ finishedTimeFormatted }}</strong></template>
          </span>
          <span>Threads: <strong class="text-forest">{{ concurrency }} workers</strong></span>
        </div>
      </div>
    </div>

    <!-- Stream Interruption Banner with One-Click Reconnect -->
    <div v-if="error" class="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-field border border-danger/30 bg-danger-tile p-3 text-[12px] text-danger">
      <div class="flex items-center gap-2">
        <IconAlertCircle :size="16" class="shrink-0" />
        <span class="font-semibold">{{ error }}</span>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-field bg-danger px-3 py-1.5 text-[11px] font-bold text-cream hover:opacity-90 transition-opacity cursor-pointer"
          @click="resume"
        >
          <IconRotateCw :size="12" /> Reconnect to Stream
        </button>
      </div>
    </div>
    <details v-if="diagnostics.length" class="mt-2 rounded-field border border-line bg-sand/40 px-3 py-2 text-[12px] text-body">
      <summary class="cursor-pointer font-semibold">Diagnostics ({{ diagnostics.length }})</summary>
      <ul class="mt-2 space-y-1">
        <li v-for="diagnostic in diagnostics.slice(-8)" :key="`${diagnostic.code}-${diagnostic.message}`">
          {{ diagnostic.message }}
        </li>
      </ul>
    </details>

    <!-- Navigation Tabs: Successful Accounts Table vs Live Testing Stream -->
    <div class="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-line/60 pt-3">
      <div class="flex flex-wrap items-center gap-2">
        <div class="inline-flex rounded-field border border-line bg-cream p-1" role="tablist" aria-label="Validation view modes">
          <!-- Successful Accounts Tab -->
          <button
            type="button"
            role="tab"
            :aria-selected="currentView === 'success'"
            class="inline-flex items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-[12px] font-bold transition-all cursor-pointer"
            :class="currentView === 'success' ? 'bg-forest text-cream shadow-xs' : 'text-body hover:text-forest hover:bg-sand/60'"
            @click="currentView = 'success'"
          >
            <IconCheckCircle2 :size="14" class="text-ok" />
            <span>Successful Accounts</span>
            <span
              class="rounded-cell px-1.5 py-0.2 text-[11px] font-bold font-mono"
              :class="successfulRows.length > 0 ? 'bg-ok text-cream' : 'bg-sand text-body'"
            >
              {{ successfulRows.length }}
            </span>
          </button>

          <!-- Live Stream Tab -->
          <button
            type="button"
            role="tab"
            :aria-selected="currentView === 'stream'"
            class="inline-flex items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-[12px] font-bold transition-all cursor-pointer"
            :class="currentView === 'stream' ? 'bg-forest text-cream shadow-xs' : 'text-body hover:text-forest hover:bg-sand/60'"
            @click="currentView = 'stream'"
          >
            <IconActivity :size="14" />
            <span>Live Testing Stream</span>
            <span class="rounded-cell bg-sand px-1.5 py-0.2 text-[11px] font-bold font-mono text-forest">
              {{ total }}
            </span>
          </button>
        </div>

        <!-- Platform Dropdown -->
        <div class="relative inline-flex items-center">
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-muted">
            <IconLayers :size="13" class="text-green" />
          </div>
          <select
            v-model="selectedPlatform"
            class="h-[34px] rounded-field border border-line bg-panel pl-7 pr-8 text-[12px] font-bold text-forest hover:border-green focus:border-green focus:outline-none focus:ring-1 focus:ring-green transition-all cursor-pointer shadow-2xs appearance-none"
            title="Filter accounts by platform"
          >
            <option value="all">
              All Platforms ({{ currentView === 'success' ? successfulRows.length : total }})
            </option>
            <option
              v-for="p in platformOptions"
              :key="p.name"
              :value="p.name.toLowerCase()"
            >
              {{ p.name }} ({{ p.count }})
            </option>
          </select>
          <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2.5 text-muted">
            <IconChevronDown :size="12" />
          </div>
        </div>

        <!-- Sort Control Dropdown -->
        <div v-if="currentView === 'success'" class="relative inline-flex items-center">
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2.5 text-muted">
            <IconSlidersHorizontal :size="13" class="text-green" />
          </div>
          <select
            v-model="sortSelection"
            class="h-[34px] rounded-field border border-line bg-panel pl-7 pr-8 text-[12px] font-bold text-forest hover:border-green focus:border-green focus:outline-none focus:ring-1 focus:ring-green transition-all cursor-pointer shadow-2xs appearance-none"
            title="Sort accounts"
          >
            <option value="karma-desc">Sort: Karma (Highest first)</option>
            <option value="karma-asc">Sort: Karma (Lowest first)</option>
            <option value="plan-desc">Sort: Plan (Paid first)</option>
            <option value="plan-asc">Sort: Plan (A-Z)</option>
            <option value="platform">Sort: Platform</option>
            <option value="account">Sort: Account / User</option>
            <option value="cookies">Sort: Cookies Count</option>
            <option value="none">Sort: Default Order</option>
          </select>
          <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2.5 text-muted">
            <IconChevronDown :size="12" />
          </div>
        </div>

        <!-- Plan Quick Filter Chips (All / Paid / Free) -->
        <div v-if="currentView === 'success' && successfulRows.length > 0" class="inline-flex items-center rounded-field border border-line bg-sand/40 p-0.5 text-[11px] font-bold">
          <button
            type="button"
            class="px-2.5 py-1 rounded-[6px] transition-all cursor-pointer"
            :class="selectedPlanFilter === 'all' ? 'bg-forest text-cream shadow-2xs' : 'text-muted hover:text-forest'"
            title="Show all verified accounts"
            @click="selectedPlanFilter = 'all'; successPage = 1"
          >
            All ({{ successfulRows.length }})
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded-[6px] transition-all cursor-pointer flex items-center gap-1"
            :class="selectedPlanFilter === 'paid' ? 'bg-forest text-cream shadow-2xs' : 'text-muted hover:text-forest'"
            title="Filter to paid / premium accounts only"
            @click="selectedPlanFilter = 'paid'; successPage = 1"
          >
            <span class="inline-block size-1.5 rounded-full bg-warn"></span>
            <span>Paid ({{ paidCount }})</span>
          </button>
          <button
            type="button"
            class="px-2.5 py-1 rounded-[6px] transition-all cursor-pointer"
            :class="selectedPlanFilter === 'free' ? 'bg-forest text-cream shadow-2xs' : 'text-muted hover:text-forest'"
            title="Filter to free accounts only"
            @click="selectedPlanFilter = 'free'; successPage = 1"
          >
            Free ({{ freeCount }})
          </button>
        </div>
      </div>

      <!-- Live status hint -->
      <div class="text-[12px] text-muted flex items-center gap-2">
        <span v-if="successfulRows.length > 0" class="inline-flex items-center gap-1 font-semibold text-ok">
          <IconSparkles :size="13" />
          {{ successfulRows.length }} verified account{{ successfulRows.length === 1 ? '' : 's' }} saved
        </span>
        <span v-else-if="running" class="inline-flex items-center gap-1.5 text-forest">
          <IconLoaderCircle :size="13" class="animate-spin text-green" />
          Testing session bundles in parallel...
        </span>
      </div>
    </div>

    <!-- VIEW 1: SUCCESSFUL ACCOUNTS TABLE -->
    <div v-if="currentView === 'success'" class="mt-3">
      <!-- If successful rows exist, render the full-featured accounts table -->
      <div v-if="filteredSuccessRows.length" class="overflow-hidden rounded-card border border-line bg-panel shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[850px] border-collapse text-left text-[13px]">
            <thead>
              <tr class="bg-sand/70 text-[11px] font-bold tracking-wide text-muted uppercase border-b border-line">
                <th
                  scope="col"
                  class="px-3.5 py-2.5 cursor-pointer hover:bg-sand hover:text-forest select-none transition-colors group"
                  title="Click to sort by platform"
                  @click="toggleSort('platform')"
                >
                  <div class="inline-flex items-center gap-1.5">
                    <span :class="successSortKey === 'platform' ? 'text-forest font-black' : ''">Platform</span>
                    <span
                      class="inline-flex items-center justify-center size-3.5 rounded transition-colors"
                      :class="successSortKey === 'platform' ? 'bg-forest text-cream' : 'text-muted group-hover:text-forest'"
                    >
                      <IconArrowUp v-if="successSortKey === 'platform' && successSortDir === 'asc'" :size="10" />
                      <IconArrowDown v-else-if="successSortKey === 'platform' && successSortDir === 'desc'" :size="10" />
                      <IconArrowUpDown v-else :size="10" />
                    </span>
                  </div>
                </th>
                <th
                  scope="col"
                  class="px-3.5 py-2.5 cursor-pointer hover:bg-sand hover:text-forest select-none transition-colors group"
                  title="Click to sort by account / user"
                  @click="toggleSort('account')"
                >
                  <div class="inline-flex items-center gap-1.5">
                    <span :class="successSortKey === 'account' ? 'text-forest font-black' : ''">Account / User</span>
                    <span
                      class="inline-flex items-center justify-center size-3.5 rounded transition-colors"
                      :class="successSortKey === 'account' ? 'bg-forest text-cream' : 'text-muted group-hover:text-forest'"
                    >
                      <IconArrowUp v-if="successSortKey === 'account' && successSortDir === 'asc'" :size="10" />
                      <IconArrowDown v-else-if="successSortKey === 'account' && successSortDir === 'desc'" :size="10" />
                      <IconArrowUpDown v-else :size="10" />
                    </span>
                  </div>
                </th>
                <th
                  scope="col"
                  class="px-3.5 py-2.5 cursor-pointer hover:bg-sand hover:text-forest select-none transition-colors group"
                  :title="selectedPlatform === 'reddit' ? 'Click to sort by Karma (ascending / descending)' : 'Click to sort by Plan / Karma'"
                  @click="togglePlanOrKarmaSort()"
                >
                  <div class="inline-flex items-center gap-1.5">
                    <span :class="(successSortKey === 'plan' || successSortKey === 'karma') ? 'text-forest font-black' : ''">
                      {{ selectedPlatform === 'reddit' ? 'Key Details & Karma' : 'Key Details & Plan' }}
                    </span>
                    <span
                      class="inline-flex items-center justify-center size-3.5 rounded transition-colors"
                      :class="(successSortKey === 'plan' || successSortKey === 'karma') ? 'bg-forest text-cream' : 'text-muted group-hover:text-forest'"
                    >
                      <IconArrowUp v-if="(successSortKey === 'plan' || successSortKey === 'karma') && successSortDir === 'asc'" :size="10" />
                      <IconArrowDown v-else-if="(successSortKey === 'plan' || successSortKey === 'karma') && successSortDir === 'desc'" :size="10" />
                      <IconArrowUpDown v-else :size="10" />
                    </span>
                    <span
                      v-if="successSortKey === 'karma'"
                      class="rounded-cell bg-warn-tile text-warn border border-warn/30 /60   px-1.5 py-0.2 text-[11px] font-extrabold normal-case"
                    >
                      {{ successSortDir === 'desc' ? 'Karma (High→Low)' : 'Karma (Low→High)' }}
                    </span>
                    <span
                      v-else-if="successSortKey === 'plan'"
                      class="rounded-cell bg-ok-tile text-ok border border-ok/30 px-1.5 py-0.2 text-[11px] font-extrabold normal-case"
                    >
                      {{ successSortDir === 'desc' ? 'Paid first' : 'A-Z' }}
                    </span>
                  </div>
                </th>
                <th scope="col" class="px-3.5 py-2.5">Site / Domain</th>
                <th scope="col" class="px-3.5 py-2.5">Source File</th>
                <th
                  scope="col"
                  class="px-3.5 py-2.5 cursor-pointer hover:bg-sand hover:text-forest select-none transition-colors group"
                  title="Click to sort by cookies count"
                  @click="toggleSort('cookies')"
                >
                  <div class="inline-flex items-center gap-1.5">
                    <span :class="successSortKey === 'cookies' ? 'text-forest font-black' : ''">Cookies</span>
                    <span
                      class="inline-flex items-center justify-center size-3.5 rounded transition-colors"
                      :class="successSortKey === 'cookies' ? 'bg-forest text-cream' : 'text-muted group-hover:text-forest'"
                    >
                      <IconArrowUp v-if="successSortKey === 'cookies' && successSortDir === 'asc'" :size="10" />
                      <IconArrowDown v-else-if="successSortKey === 'cookies' && successSortDir === 'desc'" :size="10" />
                      <IconArrowUpDown v-else :size="10" />
                    </span>
                  </div>
                </th>
                <th scope="col" class="px-3.5 py-2.5">Status</th>
                <th scope="col" class="px-3.5 py-2.5 text-right">Details</th>
              </tr>
            </thead>
            <tbody class="rows-resolve">
              <template v-for="row in pagedSuccessRows" :key="row.id">
                <tr class="border-t border-line align-middle hover:bg-ok-tile/30 transition-colors">
                  <!-- Platform -->
                  <td class="px-3.5 py-2.5">
                    <span
                      v-if="row.platform && row.platform !== 'generic'"
                      class="rounded-cell bg-forest px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-cream uppercase"
                    >
                      {{ row.platform }}
                    </span>
                    <span v-else class="rounded-cell bg-sand px-2 py-0.5 text-[11px] font-bold text-forest uppercase">
                      {{ row.site.split('.')[0] }}
                    </span>
                  </td>

                  <!-- Account / User Identifier -->
                  <td class="px-3.5 py-2.5 font-semibold text-forest">
                    <div class="flex items-center gap-2">
                      <span class="grid size-6 place-items-center rounded-full bg-ok-tile text-green shrink-0" aria-hidden="true">
                        <IconUser :size="12" />
                      </span>
                      <div class="min-w-0">
                        <span class="font-bold text-forest block truncate max-w-[180px]">
                          {{ getAccountIdentity(row.metadata)?.name || 'Authenticated Session' }}
                        </span>
                        <span v-if="getAccountIdentity(row.metadata)" class="text-[11px] text-muted font-normal block">
                          {{ getAccountIdentity(row.metadata)?.type }}
                        </span>
                      </div>
                    </div>
                  </td>

                  <!-- Key Details & Plan -->
                  <td class="px-3.5 py-2.5">
                    <div v-if="getAccountBadges(row.metadata).length" class="flex flex-wrap gap-1">
                      <span
                        v-for="b in getAccountBadges(row.metadata)"
                        :key="b.label"
                        class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium"
                        :class="b.label === 'Karma'
                          ? 'bg-warn-tile/90 text-warn border border-warn/30 font-bold shadow-2xs /50  '
                          : isBadgePaidPlan(b.label, b.value)
                            ? 'bg-warn-tile/90 text-warn border border-warn/30 font-bold shadow-2xs /40  '
                            : 'bg-cream border border-line text-forest'"
                      >
                        <span :class="b.label === 'Karma'
                          ? 'text-warn  font-bold text-[11px]'
                          : isBadgePaidPlan(b.label, b.value)
                            ? 'text-warn  font-bold text-[11px]'
                            : 'text-muted text-[11px]'">
                          {{ b.label }}:
                        </span>
                        <span class="font-semibold">{{ b.value }}</span>
                        <span v-if="b.label === 'Karma'" class="inline-block size-1.5 rounded-full bg-warn shrink-0"></span>
                        <span v-else-if="isBadgePaidPlan(b.label, b.value)" class="inline-block size-1.5 rounded-full bg-warn shrink-0"></span>
                      </span>
                    </div>
                    <span v-else class="text-[12px] text-muted">Confirmed valid</span>
                  </td>

                  <!-- Site / Domain -->
                  <td class="px-3.5 py-2.5 font-mono text-[12px] text-forest">
                    {{ row.site }}
                  </td>

                  <!-- Source File -->
                  <td class="px-3.5 py-2.5 text-[12px] text-muted truncate max-w-[130px]" :title="row.sourceFile || 'Imported batch'">
                    <span class="inline-flex items-center gap-1">
                      <IconFileText :size="12" class="text-muted shrink-0" />
                      <span class="truncate">{{ row.sourceFile || 'batch' }}</span>
                    </span>
                  </td>

                  <!-- Cookies & Expiry -->
                  <td class="px-3.5 py-2.5 text-[12px] text-body">
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span>{{ row.cookieCount }} cookies</span>
                      <span
                        v-if="row.durationMs"
                        class="rounded bg-sand px-1.5 py-0.2 text-[11px] font-mono font-bold text-forest border border-line"
                        :title="`Tested in ${row.durationMs}ms`"
                      >
                        ⚡ {{ row.durationMs < 1000 ? `${row.durationMs}ms` : `${(row.durationMs / 1000).toFixed(1)}s` }}
                      </span>
                    </div>
                    <span v-if="row.earliestExpiry" class="block text-[11px] text-muted">
                      exp. {{ formatDate(row.earliestExpiry) }}
                    </span>
                  </td>

                  <!-- Status -->
                  <td class="px-3.5 py-2.5">
                    <div class="flex items-center gap-1.5">
                      <span class="inline-flex items-center gap-1 rounded-cell bg-ok-tile px-2 py-0.5 text-[11px] font-bold text-ok">
                        <IconCheckCircle2 :size="12" />
                        Valid
                      </span>
                      <span
                        v-if="row.persisted"
                        class="inline-flex items-center gap-1 rounded-cell bg-sand px-1.5 py-0.5 text-[11px] font-semibold text-forest"
                        title="Saved to SQLite database"
                      >
                        <IconDatabase :size="10" />
                      </span>
                    </div>
                  </td>

                  <!-- Expand Details Action -->
                  <td class="px-3.5 py-2.5 text-right">
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded-field border border-line bg-cream px-2 py-1 text-[11px] font-bold text-forest hover:border-green hover:bg-ok-tile/50 cursor-pointer transition-colors"
                      :aria-expanded="expandedSuccess.has(row.id)"
                      @click="toggleSuccessExpand(row.id)"
                    >
                      <span>{{ expandedSuccess.has(row.id) ? 'Hide' : 'Inspect' }}</span>
                      <IconChevronDown
                        :size="12"
                        class="transition-transform"
                        :class="expandedSuccess.has(row.id) ? 'rotate-180' : ''"
                      />
                    </button>
                  </td>
                </tr>

                <!-- Expanded Metadata Drawer -->
                <tr v-if="expandedSuccess.has(row.id)" class="bg-cream/60 border-t border-line">
                  <td colspan="8" class="px-4 py-3">
                    <div class="rounded-card border border-line bg-panel p-3">
                      <div class="flex items-center justify-between pb-2 border-b border-line mb-2">
                        <p class="text-[12px] font-bold text-forest flex items-center gap-1.5">
                          <IconSparkles :size="14" class="text-green" />
                          Extracted Account Metadata &amp; Details
                        </p>
                        <span class="text-[11px] font-mono text-muted">Session ID: {{ row.id }}</span>
                      </div>

                      <div class="mb-2.5 flex flex-wrap items-center gap-2 rounded bg-sand/50 px-2.5 py-1 text-[11px] text-muted font-mono">
                        <span v-if="row.durationMs"><strong class="text-forest">Validation Time:</strong> ⚡ {{ row.durationMs }}ms</span>
                        <span v-if="row.httpStatus"><strong class="text-forest">HTTP:</strong> {{ row.httpStatus }}</span>
                        <span v-if="row.sourceFile"><strong class="text-forest">Source:</strong> {{ row.sourceFile }}</span>
                        <span><strong class="text-forest">Cookies:</strong> {{ row.cookieCount }}</span>
                      </div>

                      <div v-if="row.metadata && Object.keys(row.metadata).length" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        <div
                          v-for="(val, key) in row.metadata"
                          :key="String(key)"
                          class="rounded border border-line bg-cream p-2 text-[12px]"
                        >
                          <span class="font-bold text-muted uppercase text-[11px] block">{{ String(key) }}</span>
                          <span class="font-semibold text-forest break-words">{{ String(val) }}</span>
                        </div>
                      </div>
                      <div v-else class="text-[12px] text-muted py-1">
                        No extra profile metadata fields were returned by the enricher for this session.
                      </div>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>

        <!-- Pagination Controls for Successful Accounts -->
        <div
          v-if="totalSuccessPages > 1"
          class="flex items-center justify-between border-t border-line bg-sand/30 px-3.5 py-2 text-[12px]"
        >
          <span class="text-muted">
            Page <span class="font-bold text-forest">{{ successPage }}</span> of <span class="font-bold text-forest">{{ totalSuccessPages }}</span>
            <span class="font-normal text-muted">({{ filteredSuccessRows.length }} accounts)</span>
          </span>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              :disabled="successPage <= 1"
              class="rounded border border-line bg-cream px-2 py-0.5 font-semibold text-forest hover:bg-sand/60 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              @click="successPage--"
            >
              Previous
            </button>
            <button
              type="button"
              :disabled="successPage >= totalSuccessPages"
              class="rounded border border-line bg-cream px-2 py-0.5 font-semibold text-forest hover:bg-sand/60 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              @click="successPage++"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      <!-- Empty state when platform filter yields 0 matches -->
      <div v-else-if="successfulRows.length > 0" class="rounded-panel border border-line bg-panel p-8 text-center">
        <div class="mx-auto grid size-12 place-items-center rounded-card bg-sand text-forest">
          <IconLayers :size="24" class="text-green" />
        </div>
        <h3 class="mt-3 text-[15px] font-bold text-forest">No accounts for {{ selectedPlatform.toUpperCase() }}</h3>
        <p class="mt-1 text-[13px] text-muted max-w-md mx-auto leading-relaxed">
          None of your verified accounts in this batch belong to {{ selectedPlatform.toUpperCase() }}.
        </p>
        <div class="mt-4 flex justify-center">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-bold text-forest hover:border-green cursor-pointer"
            @click="selectedPlatform = 'all'"
          >
            <span>Show All Platforms ({{ successfulRows.length }})</span>
          </button>
        </div>
      </div>

      <!-- Empty state when no successful accounts are found yet -->
      <div v-else class="rounded-panel border border-line bg-panel p-8 text-center">
        <div class="mx-auto grid size-12 place-items-center rounded-card bg-sand text-forest">
          <IconShieldCheck :size="24" class="text-green" />
        </div>
        <h3 class="mt-3 text-[15px] font-bold text-forest">No successful accounts found yet</h3>
        <p class="mt-1 text-[13px] text-muted max-w-md mx-auto leading-relaxed">
          {{ running
            ? `Currently validating sessions (${doneCount} of ${total} tested so far). Verified accounts with extracted usernames and subscriptions will appear here in real time.`
            : 'Run a validation to test your loaded cookies. Valid authenticated accounts will be populated in this table automatically.' }}
        </p>
        <div class="mt-4 flex justify-center">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-bold text-forest hover:border-green cursor-pointer"
            @click="currentView = 'stream'"
          >
            <IconActivity :size="14" />
            <span>Switch to Live Testing Stream</span>
          </button>
        </div>
      </div>
    </div>

    <!-- VIEW 2: LIVE TESTING STREAM (All in-flight and processed bundles) -->
    <div v-else class="mt-3">
      <!-- Prominent notice if successful accounts were found while on the stream view -->
      <div
        v-if="successfulRows.length > 0"
        class="mb-3 flex items-center justify-between rounded-field bg-ok-tile/90 border border-ok/40 px-3.5 py-2 text-[13px] text-forest"
      >
        <div class="flex items-center gap-2">
          <IconCheckCircle2 :size="16" class="text-ok shrink-0" />
          <span class="font-bold">{{ successfulRows.length }} Successful {{ successfulRows.length === 1 ? 'Account' : 'Accounts' }} Found!</span>
        </div>
        <button
          type="button"
          class="rounded-field bg-forest px-3 py-1 text-[11px] font-bold text-cream hover:bg-forest/90 cursor-pointer inline-flex items-center gap-1"
          @click="currentView = 'success'"
        >
          <span>View in Accounts Table</span>
          <span>→</span>
        </button>
      </div>

      <!-- Empty state when stream has no matches for the selected platform filter -->
      <div v-if="filteredVisibleRows.length === 0 && visibleRows.length > 0" class="rounded-panel border border-line bg-panel p-6 text-center mb-3">
        <p class="text-[13px] font-semibold text-forest">No stream items matching platform "{{ selectedPlatform.toUpperCase() }}"</p>
        <button
          type="button"
          class="mt-2 text-[12px] font-bold text-green hover:underline cursor-pointer"
          @click="selectedPlatform = 'all'"
        >
          Reset to All Platforms
        </button>
      </div>

      <!-- Live records stream -->
      <ul
        ref="listEl"
        class="max-h-104 space-y-1.5 overflow-y-auto rounded-field bg-sand/40 p-1.5"
      >
        <li
          v-for="row in filteredVisibleRows"
          :key="row.id"
          :data-id="row.id"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border px-3 py-2 text-[13px] transition-colors"
          :class="row.id === activeId ? 'border-green bg-ok-tile/60 shadow-[0_0_0_1px_var(--color-green)]' : 'border-line bg-panel'"
        >
          <IconLoaderCircle
            v-if="validationStatusDisplay(row.verdict || row.status).spinning"
            :size="14"
            class="shrink-0 animate-spin text-green"
            aria-hidden="true"
          />
          <span class="min-w-[9rem] font-semibold text-forest">{{ row.site }}</span>
          <span class="text-[11px] text-muted">{{ row.cookieCount }} cookie{{ row.cookieCount === 1 ? '' : 's' }}</span>
          <ValidatorStatusBadge
            :tone="validationStatusDisplay(row.verdict || row.status).tone"
            :label="validationStatusDisplay(row.verdict || row.status).label"
          />
          <span
            class="text-[12px]"
            :class="row.id === activeId ? 'font-semibold text-green' : 'text-body'"
          >{{ detailFor(row) }}</span>
          <span
            v-if="row.platform && row.platform !== 'generic'"
            class="rounded-cell bg-forest px-1.5 py-0.5 text-[11px] font-bold tracking-wide text-cream uppercase"
          >{{ row.platform }}</span>
          <span
            v-if="row.persisted"
            class="inline-flex items-center gap-1 rounded-cell bg-ok-tile px-1.5 py-0.5 text-[11px] font-bold text-ok"
          >
            <IconDatabase :size="10" aria-hidden="true" /> saved
          </span>
          <span class="ml-auto text-[12px] text-muted">
            <template v-if="row.earliestExpiry">{{ formatDate(row.earliestExpiry) }}</template>
            <template v-else>—</template>
          </span>
        </li>

        <li
          v-if="hiddenRows"
          class="rounded-card border border-line bg-sand/50 px-3 py-2 text-center text-[12px] font-semibold text-muted"
        >
          Showing {{ visibleRows.length }} of {{ total.toLocaleString() }} rows while validation runs.
        </li>

        <li v-if="total === 0" class="rounded-card border border-line bg-cream/40 px-3 py-8 text-center text-[13px] text-muted">
          Import cookies (or load a demo) to build session bundles — validation starts automatically.
        </li>
      </ul>
    </div>
  </section>
</template>
