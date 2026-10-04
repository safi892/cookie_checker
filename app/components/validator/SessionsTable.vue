<script setup lang="ts">
import type { ValidatedSession } from '#shared/types/cookies'
import countryListRaw from '../../../list.md?raw'

type CountryEntry = { code: string; name: string }
const countryNames = new Map(
  (JSON.parse(countryListRaw) as CountryEntry[]).map(({ code, name }) => [
    code.toUpperCase(),
    name.replace(/\s*\(\+[^)]*\)$/, ''),
  ]),
)

/**
 * DB-backed data table of validated sessions: search, sortable columns, rich
 * per-row metadata badges, modal inspection, pagination, delete, and ZIP export.
 */
const { data, pending, refresh } = await useFetch<ValidatedSession[]>('/api/sessions', {
  default: () => [],
})
const rows = computed<ValidatedSession[]>(() => data.value ?? [])

type SortKey =
  | 'platform'
  | 'checkedAt'
  | 'sourceFile'
  | 'country'
  | 'username'
  | 'followers'
  | 'following'
  | 'likes'
  | 'videos'
  | 'robux'
  | 'karma'
  | 'games'
  | 'coins'
  | 'plan'
  | 'capes'
  | 'skins'
  | 'reputation'
  | 'posts'
  | 'duration'
const search = ref('')
const platformFilter = ref('ALL')
const selectedFolder = ref<string>('ALL')
const historyViewMode = ref<'folders' | 'table'>('folders')
const folderSearch = ref('')
const sortKey = ref<SortKey>('checkedAt')
const sortDir = ref<'asc' | 'desc'>('desc')
const page = ref(1)
const pageSize = ref(10)
const expanded = ref<Set<string>>(new Set())
const selected = ref<Set<string>>(new Set())

// Modal detail inspection state
const activeSession = ref<ValidatedSession | null>(null)
const isDetailOpen = ref(false)
const copiedSessionId = ref<string | null>(null)

function openDetail(s: ValidatedSession) {
  activeSession.value = s
  isDetailOpen.value = true
}

export interface FolderRunGroup {
  id: string
  folderName: string
  displayName: string
  latestCheck: string
  dateFormatted: string
  timeFormatted: string
  relativeTime: string
  sessionCount: number
  totalCookies: number
  avgDurationMs: number | null
  platforms: string[]
  sessionIds: string[]
}

function extractFolderName(sourceFile?: string | null): string {
  if (!sourceFile) return 'Direct Import'
  const parts = sourceFile.split(/[/\\]/)
  return (parts.length > 1 && parts[0]) ? parts[0] : 'Single Files'
}

const folderGroups = computed<FolderRunGroup[]>(() => {
  const map = new Map<string, {
    folderName: string
    sessions: ValidatedSession[]
    latestTimestamp: number
    latestCheck: string
    platforms: Set<string>
    totalCookies: number
  }>()

  for (const s of rows.value) {
    const folder = (s.folderName || extractFolderName(s.sourceFile)).trim()
    const checkDate = s.checkedAt || s.createdAt || ''
    const ts = checkDate ? new Date(checkDate).getTime() : 0

    let entry = map.get(folder)
    if (!entry) {
      entry = {
        folderName: folder,
        sessions: [],
        latestTimestamp: ts,
        latestCheck: checkDate,
        platforms: new Set(),
        totalCookies: 0,
      }
      map.set(folder, entry)
    }
    entry.sessions.push(s)
    entry.totalCookies += (s.cookieCount || 0)
    if (s.platform) entry.platforms.add(s.platform)
    if (ts > entry.latestTimestamp) {
      entry.latestTimestamp = ts
      entry.latestCheck = checkDate
    }
  }

  const result: FolderRunGroup[] = []
  for (const [folder, data] of map.entries()) {
    const d = data.latestCheck ? new Date(data.latestCheck) : null
    const dateFormatted = d && !isNaN(d.getTime())
      ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      : 'Unknown date'
    const timeFormatted = d && !isNaN(d.getTime())
      ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
      : ''
    const relativeTime = data.latestCheck ? formatRelativeTime(data.latestCheck) : ''
    const durations = data.sessions
      .map((s) => s.durationMs)
      .filter((d): d is number => typeof d === 'number' && d > 0)
    const avgDurationMs = durations.length > 0
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : null

    result.push({
      id: folder,
      folderName: folder,
      displayName: folder === 'Direct Import' ? 'Direct / Single File Imports' : folder,
      latestCheck: data.latestCheck,
      dateFormatted,
      timeFormatted,
      relativeTime,
      sessionCount: data.sessions.length,
      totalCookies: data.totalCookies,
      avgDurationMs,
      platforms: [...data.platforms].sort(),
      sessionIds: data.sessions.map((s) => s.id),
    })
  }

  return result.sort((a, b) => {
    const at = a.latestCheck ? new Date(a.latestCheck).getTime() : 0
    const bt = b.latestCheck ? new Date(b.latestCheck).getTime() : 0
    return bt - at
  })
})

const filteredFolderGroups = computed(() => {
  const q = folderSearch.value.trim().toLowerCase()
  if (!q) return folderGroups.value
  return folderGroups.value.filter((g) => {
    return (
      g.displayName.toLowerCase().includes(q) ||
      g.platforms.some((p) => p.toLowerCase().includes(q)) ||
      g.dateFormatted.toLowerCase().includes(q)
    )
  })
})

const activeFolderGroup = computed(() => {
  if (selectedFolder.value === 'ALL') return null
  return folderGroups.value.find((g) => g.id === selectedFolder.value) ?? null
})

function selectFolder(folderId: string) {
  selectedFolder.value = folderId
  historyViewMode.value = 'table'
  page.value = 1
}

function clearFolderFilter() {
  selectedFolder.value = 'ALL'
  page.value = 1
}

function doExportFolder(folder: FolderRunGroup) {
  if (!import.meta.client) return
  exportSessions(folder.sessionIds, folder.displayName)
}

const folderRows = computed(() => {
  if (selectedFolder.value === 'ALL') return rows.value
  return rows.value.filter((session) => {
    const f = (session.folderName || extractFolderName(session.sourceFile)).trim()
    return f === selectedFolder.value
  })
})

const platformOptions = computed(() => {
  const platforms = new Set<string>()
  for (const session of folderRows.value) platforms.add(session.platform || 'generic')
  return [...platforms].sort((a, b) => a.localeCompare(b))
})

// All platforms for the dropdown: those with results shown first (sorted by count desc),
// then empty platforms (disabled) sorted alphabetically.
const ALL_KNOWN_PLATFORMS = [
  'tiktok', 'discord', 'chatgpt', 'openai', 'claude', 'perplexity', 'grok', 'deepseek', 'kimi', 'cursor', 'openrouter',
  'roblox', 'steam', 'gog', 'minecraft', 'hoyolab', 'reddit',
  'instagram', 'x', 'twitter', 'youtube', 'twitch', 'github', 'linkedin',
  'amazon', 'booking', 'netflix', 'spotify', 'airbnb', 'tradingview',
  'ahrefs', 'semrush', 'moz', 'similarweb', 'spyfu', 'seranking', 'ubersuggest', 'majestic', 'mangools', 'serpstat',
]
const allPlatformsForDropdown = computed(() => {
  const countMap = new Map<string, number>()
  for (const session of folderRows.value) {
    const p = session.platform || 'generic'
    countMap.set(p, (countMap.get(p) ?? 0) + 1)
  }
  // Include everything: platforms with results + all known platforms
  const seen = new Set<string>()
  const withResults: { key: string; count: number }[] = []
  const empty: { key: string; count: number }[] = []
  for (const [key, count] of countMap.entries()) {
    seen.add(key)
    withResults.push({ key, count })
  }
  withResults.sort((a, b) => b.count - a.count)
  for (const p of ALL_KNOWN_PLATFORMS) {
    if (!seen.has(p)) empty.push({ key: p, count: 0 })
  }
  empty.sort((a, b) => a.key.localeCompare(b.key))
  return [...withResults, ...empty]
})


export type PlatformCategory =
  | 'tiktok'
  | 'discord'
  | 'ai'
  | 'roblox'
  | 'minecraft'
  | 'steam'
  | 'hoyolab'
  | 'youtube'
  | 'instagram'
  | 'twitter'
  | 'twitch'
  | 'github'
  | 'tradingview'
  | 'airbnb'
  | 'streaming'
  | 'amazon'
  | 'reddit'
  | 'gaming'
  | 'social'
  | 'ecommerce'
  | 'seo'
  | 'general'

function getPlatformCategory(platform: string | null | undefined): PlatformCategory {
  const p = (platform || '').toLowerCase().trim()
  if (p === 'tiktok') return 'tiktok'
  if (p === 'discord') return 'discord'
  if (['chatgpt', 'openai', 'claude', 'perplexity', 'grok', 'deepseek', 'kimi', 'cursor', 'openrouter'].includes(p)) return 'ai'
  if (p === 'roblox') return 'roblox'
  if (p === 'minecraft') return 'minecraft'
  if (p === 'steam' || p === 'gog') return 'steam'
  if (p === 'hoyolab') return 'hoyolab'
  if (p === 'youtube') return 'youtube'
  if (p === 'instagram') return 'instagram'
  if (['x', 'twitter', 'twitterads'].includes(p)) return 'twitter'
  if (p === 'twitch') return 'twitch'
  if (p === 'github') return 'github'
  if (p === 'tradingview') return 'tradingview'
  if (p === 'airbnb') return 'airbnb'
  if (['netflix', 'spotify'].includes(p)) return 'streaming'
  if (['amazon', 'booking', 'loaded', 'trustpilot'].includes(p)) return 'amazon'
  if (p === 'reddit') return 'reddit'
  if (['social', 'linkedin'].includes(p)) return 'social'
  if (['ecommerce'].includes(p)) return 'ecommerce'
  if (['gaming'].includes(p)) return 'gaming'
  if (['ahrefs', 'semrush', 'moz', 'similarweb', 'spyfu', 'seranking', 'ubersuggest', 'majestic', 'mangools', 'serpstat'].includes(p)) return 'seo'
  return 'general'
}

const activePlatformCategory = computed<PlatformCategory | 'all'>(() => {
  if (platformFilter.value !== 'ALL') {
    const cat = getPlatformCategory(platformFilter.value)
    return cat === 'general' ? 'all' : cat
  }
  // If all sessions in current folder or view belong to the same platform category, automatically show dedicated columns
  const list = folderRows.value
  if (list.length > 0 && list[0]) {
    const firstCat = getPlatformCategory(list[0].platform)
    if (firstCat !== 'general' && list.every((s) => getPlatformCategory(s.platform) === firstCat)) {
      return firstCat
    }
  }
  return 'all'
})

function countForPlatform(platform: string): number {
  return folderRows.value.filter((s) => (s.platform || 'generic') === platform).length
}

const platformRows = computed(() =>
  folderRows.value.filter(
    (session) => platformFilter.value === 'ALL' || (session.platform || 'generic') === platformFilter.value,
  ),
)

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  let list = platformRows.value
  if (q) {
    list = list.filter((s) => {
      const hay = [
        s.site,
        s.platform ?? '',
        s.sourceFile ?? '',
        s.folderName ?? '',
        ...(s.metadata ? Object.values(s.metadata).map((v) => String(v)) : []),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }
  const dir = sortDir.value === 'asc' ? 1 : -1
  return [...list].sort((a, b) => {
    if (sortKey.value === 'platform') {
      const av = (a.platform ?? a.site).toLowerCase()
      const bv = (b.platform ?? b.site).toLowerCase()
      return av < bv ? -dir : av > bv ? dir : 0
    }
    if (sortKey.value === 'country') {
      const av = getSessionCountry(a)?.name.toLowerCase() || ''
      const bv = getSessionCountry(b)?.name.toLowerCase() || ''
      return av < bv ? -dir : av > bv ? dir : 0
    }
    if (sortKey.value === 'sourceFile') {
      const av = (a.sourceFile || a.folderName || '').toLowerCase()
      const bv = (b.sourceFile || b.folderName || '').toLowerCase()
      return av < bv ? -dir : av > bv ? dir : 0
    }
    if (sortKey.value === 'username') {
      const av = getAccountIdentifier(a).title.toLowerCase()
      const bv = getAccountIdentifier(b).title.toLowerCase()
      return av < bv ? -dir : av > bv ? dir : 0
    }
    if (sortKey.value === 'followers') {
      const av = Number(a.metadata?.followers) || 0
      const bv = Number(b.metadata?.followers) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'following') {
      const av = Number(a.metadata?.following) || 0
      const bv = Number(b.metadata?.following) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'likes') {
      const av = Number(a.metadata?.likes) || 0
      const bv = Number(b.metadata?.likes) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'videos') {
      const av = Number(a.metadata?.videos) || 0
      const bv = Number(b.metadata?.videos) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'robux') {
      const av = Number(a.metadata?.robux) || 0
      const bv = Number(b.metadata?.robux) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'karma') {
      const av = Number(a.metadata?.karma) || 0
      const bv = Number(b.metadata?.karma) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'games') {
      const av = Number(a.metadata?.games ?? a.metadata?.purchases) || 0
      const bv = Number(b.metadata?.games ?? b.metadata?.purchases) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'coins') {
      const av = Number(a.metadata?.coins) || 0
      const bv = Number(b.metadata?.coins) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'plan') {
      const av = String(a.metadata?.plan || '').toLowerCase()
      const bv = String(b.metadata?.plan || '').toLowerCase()
      return av < bv ? -dir : av > bv ? dir : 0
    }
    if (sortKey.value === 'capes') {
      const av = Number(a.metadata?.capes) || 0
      const bv = Number(b.metadata?.capes) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'skins') {
      const av = Number(a.metadata?.skins) || 0
      const bv = Number(b.metadata?.skins) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'reputation') {
      const av = Number(a.metadata?.reputation) || 0
      const bv = Number(b.metadata?.reputation) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'posts') {
      const av = Number(a.metadata?.posts ?? a.metadata?.publicRepos) || 0
      const bv = Number(b.metadata?.posts ?? b.metadata?.publicRepos) || 0
      return (av - bv) * dir
    }
    if (sortKey.value === 'duration') {
      const av = Number(a.durationMs) || 0
      const bv = Number(b.durationMs) || 0
      return (av - bv) * dir
    }
    // Default checkedAt
    const av = a.checkedAt || a.createdAt || ''
    const bv = b.checkedAt || b.createdAt || ''
    return av < bv ? -dir : av > bv ? dir : 0
  })
})

const total = computed(() => filtered.value.length)
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
const paged = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})
const rangeStart = computed(() => (total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1))
const rangeEnd = computed(() => Math.min(page.value * pageSize.value, total.value))

watch([search, platformFilter, selectedFolder, sortKey, sortDir, pageSize], () => (page.value = 1))
watch(
  platformOptions,
  (options) => {
    if (platformFilter.value !== 'ALL' && !options.includes(platformFilter.value)) platformFilter.value = 'ALL'
  },
  { immediate: true },
)
watch(pageCount, (n) => {
  if (page.value > n) page.value = n
})

function setSort(k: SortKey) {
  if (sortKey.value === k) sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  else {
    sortKey.value = k
    sortDir.value = 'desc'
  }
}

function toggleExpand(id: string) {
  const next = new Set(expanded.value)
  next.has(id) ? next.delete(id) : next.add(id)
  expanded.value = next
}

const deleting = ref(false)

async function remove(id: string) {
  if (!window.confirm('Are you sure you want to delete this session?')) return
  deleting.value = true
  try {
    await $fetch(`/api/sessions/${id}`, { method: 'DELETE' })
    const next = new Set(selected.value)
    next.delete(id)
    selected.value = next
    if (activeSession.value?.id === id) {
      isDetailOpen.value = false
      activeSession.value = null
    }
    await refresh()
  } catch (err) {
    console.error('Failed to delete session', err)
  } finally {
    deleting.value = false
  }
}

async function deleteSelected() {
  if (selected.value.size === 0) return
  const ids = Array.from(selected.value)
  if (!window.confirm(`Are you sure you want to delete ${ids.length} selected session${ids.length === 1 ? '' : 's'}?`)) {
    return
  }
  deleting.value = true
  try {
    await $fetch('/api/sessions', {
      method: 'DELETE',
      body: { ids },
    })
    selected.value = new Set()
    await refresh()
  } catch (err) {
    console.error('Failed to delete selected sessions', err)
  } finally {
    deleting.value = false
  }
}

async function deleteFolder(folder: FolderRunGroup) {
  if (!window.confirm(`Are you sure you want to delete all ${folder.sessionCount} session(s) from "${folder.displayName}"?`)) {
    return
  }
  deleting.value = true
  try {
    await $fetch('/api/sessions', {
      method: 'DELETE',
      body: { folderName: folder.displayName, ids: folder.sessionIds },
    })
    const next = new Set(selected.value)
    for (const id of folder.sessionIds) next.delete(id)
    selected.value = next
    if (selectedFolder.value === folder.id) {
      selectedFolder.value = 'ALL'
    }
    await refresh()
  } catch (err) {
    console.error('Failed to delete folder sessions', err)
  } finally {
    deleting.value = false
  }
}

async function quickCopyCookies(s: ValidatedSession) {
  if (!import.meta.client) return
  let text = s.rawCookiesNetscape
  if (!text) {
    try {
      const res = await $fetch<{ session: ValidatedSession }>(`/api/sessions/${s.id}`)
      text = res?.session?.rawCookiesNetscape ?? null
    } catch {}
  }
  if (!text) text = `# Session ${s.id} on ${s.site}`

  try {
    await navigator.clipboard.writeText(text)
    copiedSessionId.value = s.id
    setTimeout(() => {
      if (copiedSessionId.value === s.id) copiedSessionId.value = null
    }, 2000)
  } catch {}
}

// ── Selection ────────────────────────────────────────────────────────────────
const allPageSelected = computed(
  () => paged.value.length > 0 && paged.value.every((s) => selected.value.has(s.id)),
)
const somePageSelected = computed(
  () => paged.value.some((s) => selected.value.has(s.id)) && !allPageSelected.value,
)
function toggleSelectAll() {
  const next = new Set(selected.value)
  if (allPageSelected.value) {
    paged.value.forEach((s) => next.delete(s.id))
  } else {
    paged.value.forEach((s) => next.add(s.id))
  }
  selected.value = next
}
function toggleSelect(id: string) {
  const next = new Set(selected.value)
  next.has(id) ? next.delete(id) : next.add(id)
  selected.value = next
}
const selectedCount = computed(() => selected.value.size)

// ── Export ───────────────────────────────────────────────────────────────────
const { exporting, exportError, exportSuccess, exportSessions } = useSessionExport()

function doExportSelected() {
  if (!import.meta.client) return
  exportSessions([...selected.value])
}
function doExportAll() {
  if (!import.meta.client) return
  exportSessions()
}

defineExpose({
  refresh,
  total: computed(() => rows.value.length),
  folderCount: computed(() => folderGroups.value.length),
  selectFolder,
  clearFolderFilter,
})

// ── Metadata helpers ────────────────────────────────────────────────────────
function label(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function countryName(v: unknown): string | null {
  if (typeof v !== 'string' || !/^[A-Za-z]{2}$/.test(v.trim())) return null
  const code = v.trim().toUpperCase()
  return countryNames.get(code) ?? null
}

function getSessionCountry(s: ValidatedSession): { code: string; name: string } | null {
  const m = s.metadata ?? {}
  const rawCode = (
    m.country ||
    m.region ||
    m.cc ||
    m.location ||
    m.userCountry ||
    m.rgUserCountry
  ) as string | undefined

  if (rawCode && typeof rawCode === 'string') {
    const trimmed = rawCode.trim().toUpperCase()
    if (/^[A-Z]{2}$/.test(trimmed)) {
      return { code: trimmed, name: countryNames.get(trimmed) || trimmed }
    }
    for (const [code, name] of countryNames.entries()) {
      if (name.toLowerCase() === rawCode.toLowerCase()) {
        return { code, name }
      }
    }
    return { code: trimmed.slice(0, 2), name: rawCode }
  }

  // Fallback: check source file path segments or folder name (e.g. "IN_WpeMa_...", "BD_aAOEY_...", "DE_CvUah_...")
  const candidateStrings = [s.sourceFile, s.folderName, extractFolderName(s.sourceFile)].filter(Boolean) as string[]
  for (const str of candidateStrings) {
    const parts = str.split(/[/\\]/).filter(Boolean)
    for (const part of parts) {
      const match = part.trim().match(/^([A-Z]{2})_/i)
      if (match && match[1]) {
        const code = match[1].toUpperCase()
        if (countryNames.has(code)) {
          return { code, name: countryNames.get(code) || code }
        }
      }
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

function getAccountIdentifier(s: ValidatedSession): { title: string; subtitle: string | null } {
  const m = s.metadata ?? {}
  const username = (m.username || m.accountName || m.handle || m.login || m.name) as string | undefined
  const email = m.email as string | undefined
  const phone = (m.phone || m.mobile || m.number) as string | undefined
  const userId = (m.userId || m.steamId || m.accountId || m.id) as string | undefined

  if (email && username && email !== username) {
    return { title: username, subtitle: email }
  }
  if (username) {
    return { title: username, subtitle: userId ? `ID: ${userId}` : null }
  }
  if (email) {
    return { title: email, subtitle: null }
  }
  if (phone) {
    return { title: phone, subtitle: null }
  }
  return { title: s.site, subtitle: s.id.slice(0, 8) }
}

interface MetricBadge {
  label: string
  value: string
  pillClass?: string
}

function getSessionBadges(m: Record<string, unknown> | null): MetricBadge[] {
  if (!m) return []
  const badges: MetricBadge[] = []

  // High priority metrics mapped with clean styling
  const priorityMap: [string, string, string?][] = [
    ['plan', 'Plan', 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'],
    ['subscription', 'Tier', 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'],
    ['followers', 'Followers', 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800'],
    ['following', 'Following', 'bg-sand text-forest border-line'],
    ['likes', 'Likes', 'bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-950/50 dark:text-pink-300 dark:border-pink-800'],
    ['videos', 'Videos', 'bg-sand text-forest border-line'],
    ['tweets', 'Tweets', 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'],
    ['posts', 'Posts', 'bg-sand text-forest border-line'],
    ['views', 'Views', 'bg-sand text-forest border-line'],
    ['balance', 'Balance', 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'],
    ['wallet', 'Wallet', 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'],
    ['credits', 'Credits', 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'],
    ['robux', 'Robux', 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'],
    ['coins', 'Coins', 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'],
    ['games', 'Games', 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800'],
    ['nitro', 'Nitro', 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800'],
    ['prime', 'Prime', 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'],
    ['country', 'Country', 'bg-sand text-forest border-line'],
    ['inbox', 'Inbox', 'bg-sand text-forest border-line'],
    ['unread', 'Unread', 'bg-sand text-forest border-line'],
    ['payments', 'Cards', 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'],
    ['payouts', 'Payouts', 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800'],
    ['coupons', 'Coupons', 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'],
    ['level', 'Level', 'bg-sand text-forest border-line'],
    ['twoFactor', '2FA', 'bg-ok-tile text-green border-green/30'],
    ['verified', 'Verified', 'bg-ok-tile text-green border-green/30'],
  ]

  for (const [key, badgeLabel, pillClass] of priorityMap) {
    const val = m[key]
    if (val !== undefined && val !== null && val !== '' && val !== 'N/A') {
      const formatted = key === 'country' ? (countryName(val) || String(val)) : formatBadgeValue(val)
      badges.push({
        label: badgeLabel,
        value: formatted,
        pillClass,
      })
    }
  }

  // Any other non-empty fields not in priority map
  const usedKeys = new Set(
    priorityMap
      .map(([k]) => k)
      .concat(['username', 'name', 'email', 'phone', 'mobile', 'userId', 'id', 'siteName', 'title', 'description', 'url', 'profileUrl']),
  )
  for (const [k, v] of Object.entries(m)) {
    if (!usedKeys.has(k) && !k.startsWith('__') && v !== null && v !== undefined && v !== '' && v !== 'N/A') {
      badges.push({
        label: label(k),
        value: formatBadgeValue(v),
        pillClass: 'bg-sand text-forest border-line',
      })
    }
  }

  return badges
}

function formatStatNumber(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  const num = Number(v)
  if (isNaN(num)) return String(v)
  if (num >= 1_000_000_000) return (num / 1_000_000_000).toFixed(1).replace(/\.0$/, '') + 'B'
  if (num >= 1_000_000) return (num / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
  if (num >= 10_000) return (num / 1_000).toFixed(1).replace(/\.0$/, '') + 'K'
  return num.toLocaleString('en-US')
}

interface PrimaryMetric {
  label: string
  value: string
  pillClass: string
}

function getPrimaryMetric(s: ValidatedSession): PrimaryMetric | null {
  const m = s.metadata ?? {}
  const cat = getPlatformCategory(s.platform)
  if (cat === 'tiktok' || cat === 'social') {
    if (m.followers != null) {
      return {
        label: 'Followers',
        value: formatBadgeValue(m.followers),
        pillClass: 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800',
      }
    }
    if (m.likes != null) {
      return {
        label: 'Likes',
        value: formatBadgeValue(m.likes),
        pillClass: 'bg-pink-100 text-pink-800 border-pink-200 dark:bg-pink-950/50 dark:text-pink-300 dark:border-pink-800',
      }
    }
  }
  if (cat === 'roblox') {
    if (m.robux != null) {
      return {
        label: 'Robux',
        value: `R$ ${formatBadgeValue(m.robux)}`,
        pillClass: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
      }
    }
  }
  if (cat === 'reddit') {
    if (m.karma != null) {
      return {
        label: 'Karma',
        value: formatBadgeValue(m.karma),
        pillClass: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800',
      }
    }
  }
  if (cat === 'gaming') {
    if (m.games != null) {
      return {
        label: 'Games',
        value: `${m.games} owned`,
        pillClass: 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
      }
    }
    if (m.balance != null) {
      return {
        label: 'Balance',
        value: String(m.balance),
        pillClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
      }
    }
  }
  if (cat === 'ai') {
    if (m.plan != null) {
      return {
        label: 'Plan',
        value: String(m.plan).toUpperCase(),
        pillClass: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800',
      }
    }
  }
  if (cat === 'discord') {
    if (m.nitro != null) {
      return {
        label: 'Nitro',
        value: String(m.nitro),
        pillClass: 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800',
      }
    }
  }
  if (m.balance != null) {
    return {
      label: 'Balance',
      value: String(m.balance),
      pillClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800',
    }
  }
  if (m.plan != null) {
    return {
      label: 'Plan',
      value: String(m.plan).toUpperCase(),
      pillClass: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800',
    }
  }
  return null
}

function getSecondaryBadges(s: ValidatedSession): MetricBadge[] {
  const primary = getPrimaryMetric(s)
  const allBadges = getSessionBadges(s.metadata)
  const list = primary
    ? allBadges.filter((b) => b.label.toLowerCase() !== primary.label.toLowerCase())
    : [...allBadges]
  if (s.durationMs != null && s.durationMs > 0) {
    list.unshift({
      label: 'Speed',
      value: s.durationMs < 1000 ? `${s.durationMs}ms` : `${(s.durationMs / 1000).toFixed(1)}s`,
      pillClass: 'bg-sand text-forest font-mono font-bold border border-line',
    })
  }
  return list
}

function platformBadgeClass(platform: string | null): string {
  const p = (platform || '').toLowerCase()
  if (p === 'tiktok') return 'bg-pink-600 text-white shadow-xs'
  if (p === 'chatgpt' || p === 'openai') return 'bg-teal-700 text-white shadow-xs'
  if (p === 'claude') return 'bg-amber-700 text-white shadow-xs'
  if (p === 'discord') return 'bg-indigo-600 text-white shadow-xs'
  if (p === 'steam') return 'bg-sky-800 text-white shadow-xs'
  if (p === 'roblox') return 'bg-red-700 text-white shadow-xs'
  if (p === 'spotify') return 'bg-emerald-600 text-white shadow-xs'
  if (p === 'youtube') return 'bg-red-600 text-white shadow-xs'
  if (p === 'amazon') return 'bg-amber-600 text-white shadow-xs'
  if (p === 'instagram') return 'bg-purple-600 text-white shadow-xs'
  if (p === 'twitter' || p === 'x') return 'bg-neutral-800 text-white shadow-xs'
  return 'bg-forest text-cream shadow-xs'
}

function formatRelativeTime(dateStr: string): string {
  try {
    const d = new Date(dateStr)
    const diff = (Date.now() - d.getTime()) / 1000
    if (diff < 60) return 'just now'
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  } catch {
    return dateStr
  }
}
</script>

<template>
  <section aria-label="Validated sessions" class="rounded-panel border border-line bg-panel shadow-xs">
    <!-- View Switcher Tabs: By Folder/Run vs All Sessions -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-line p-3 sm:p-4 bg-sand/20">
      <div class="inline-flex rounded-field border border-line bg-cream p-1 select-none" role="tablist" aria-label="History display modes">
        <button
          type="button"
          role="tab"
          :aria-selected="historyViewMode === 'folders' && selectedFolder === 'ALL'"
          class="inline-flex items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-[12px] font-bold transition-all cursor-pointer"
          :class="
            historyViewMode === 'folders' && selectedFolder === 'ALL'
              ? 'bg-forest text-cream shadow-2xs'
              : 'text-body hover:text-forest hover:bg-sand/60'
          "
          @click="historyViewMode = 'folders'; clearFolderFilter()"
        >
          <IconFolder :size="14" />
          <span>By Folder / Run</span>
          <span
            class="rounded-full px-1.5 py-0.2 text-[10px] font-extrabold"
            :class="historyViewMode === 'folders' && selectedFolder === 'ALL' ? 'bg-cream/20 text-cream' : 'bg-sand text-forest'"
          >
            {{ folderGroups.length }}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          :aria-selected="historyViewMode === 'table' || selectedFolder !== 'ALL'"
          class="inline-flex items-center gap-2 rounded-[10px] px-3.5 py-1.5 text-[12px] font-bold transition-all cursor-pointer"
          :class="
            historyViewMode === 'table' || selectedFolder !== 'ALL'
              ? 'bg-forest text-cream shadow-2xs'
              : 'text-body hover:text-forest hover:bg-sand/60'
          "
          @click="historyViewMode = 'table'"
        >
          <IconList :size="14" />
          <span>All Sessions Table</span>
          <span
            class="rounded-full px-1.5 py-0.2 text-[10px] font-extrabold"
            :class="historyViewMode === 'table' || selectedFolder !== 'ALL' ? 'bg-cream/20 text-cream' : 'bg-sand text-forest'"
          >
            {{ rows.length }}
          </span>
        </button>
      </div>

      <div class="flex items-center gap-2">
        <span class="text-[12px] text-muted hidden sm:inline">
          <span class="font-bold text-forest">{{ rows.length }}</span> total verified accounts across
          <span class="font-bold text-forest">{{ folderGroups.length }}</span> folder{{ folderGroups.length === 1 ? '' : 's' }}
        </span>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-bold text-forest transition-colors hover:bg-sand cursor-pointer"
          title="Refresh validation history"
          @click="refresh()"
        >
          <IconRefreshCw :size="13" :class="pending ? 'animate-spin' : ''" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>
    </div>

    <!-- Folder / Run Explorer View -->
    <div v-if="historyViewMode === 'folders' && selectedFolder === 'ALL'" class="p-4 sm:p-5 space-y-4">
      <!-- Search & Filters for Folders -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-line/60">
        <label class="relative flex min-w-[260px] sm:w-80 items-center">
          <IconSearch :size="15" class="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
          <input
            v-model="folderSearch"
            type="search"
            placeholder="Search folder name, platform, date…"
            class="w-full rounded-field border border-line bg-cream py-1.5 pr-3 pl-9 text-[12px] text-forest placeholder:text-muted focus:border-green focus:outline-none"
          >
        </label>
        <span class="text-[12px] text-muted">
          Showing <span class="font-bold text-forest">{{ filteredFolderGroups.length }}</span> of {{ folderGroups.length }} folder runs
        </span>
      </div>

      <!-- Folders Grid -->
      <div v-if="filteredFolderGroups.length" class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        <div
          v-for="g in filteredFolderGroups"
          :key="g.id"
          class="group rounded-panel border border-line bg-cream p-4 hover:border-green hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between"
          @click="selectFolder(g.id)"
        >
          <div>
            <!-- Folder Card Header -->
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                <div class="grid size-8 shrink-0 place-items-center rounded-lg bg-ok-tile text-green border border-green/20 group-hover:bg-forest group-hover:text-cream transition-colors">
                  <IconFolder :size="16" />
                </div>
                <div class="min-w-0">
                  <h4 class="font-bold text-forest text-[13px] truncate font-mono" :title="g.displayName">
                    {{ g.displayName }}
                  </h4>
                  <div class="flex items-center gap-1 text-[11px] text-muted mt-0.5">
                    <IconCalendar :size="12" class="text-muted/80 shrink-0" />
                    <span class="truncate">{{ g.dateFormatted }} · {{ g.timeFormatted }}</span>
                  </div>
                </div>
              </div>
              <span class="rounded-full bg-sand text-forest border border-line px-2 py-0.5 text-[10px] font-extrabold shrink-0">
                {{ g.sessionCount }}
              </span>
            </div>

            <!-- Platform Chips, Speed & Cookies Count -->
            <div class="mt-3 pt-3 border-t border-line/60 flex items-center justify-between gap-2 flex-wrap">
              <div class="flex flex-wrap items-center gap-1">
                <span
                  v-for="p in g.platforms"
                  :key="p"
                  class="rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white"
                  :class="platformBadgeClass(p)"
                >
                  {{ p }}
                </span>
              </div>
              <div class="flex items-center gap-2 text-[11px] text-muted font-medium">
                <span
                  v-if="g.avgDurationMs"
                  class="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-forest bg-sand px-1.5 py-0.5 rounded border border-line"
                  :title="`Average check time per session: ${g.avgDurationMs}ms`"
                >
                  ⚡ {{ g.avgDurationMs < 1000 ? `${g.avgDurationMs}ms` : `${(g.avgDurationMs / 1000).toFixed(1)}s` }}
                </span>
                <span>{{ g.totalCookies }} cookies</span>
              </div>
            </div>
          </div>

          <!-- Bottom Action Buttons -->
          <div class="mt-3.5 pt-2.5 border-t border-line/40 flex items-center justify-between gap-2">
            <span class="text-[11px] font-bold text-green flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
              <span>View Results</span>
              <IconChevronRight :size="13" />
            </span>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-field border border-line bg-sand/60 px-2 py-1 text-[11px] font-semibold text-forest hover:bg-forest hover:text-cream transition-colors cursor-pointer"
                title="Download folder of verified sessions"
                @click.stop="doExportFolder(g)"
              >
                <IconDownload :size="12" />
                <span>Export Folder</span>
              </button>
              <button
                type="button"
                :disabled="deleting"
                class="grid size-6 place-items-center rounded-field border border-line bg-sand/60 text-muted hover:bg-danger hover:text-cream hover:border-danger transition-colors cursor-pointer disabled:opacity-50"
                title="Delete this folder and its results"
                @click.stop="deleteFolder(g)"
              >
                <IconTrash2 :size="11" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Empty folder search state -->
      <div v-else-if="folderGroups.length > 0" class="py-12 text-center text-[13px] text-muted">
        No folders match your search query "{{ folderSearch }}".
      </div>

      <!-- Empty state if 0 sessions total -->
      <div v-else class="py-12 text-center text-[13px] text-muted">
        No validation history found in SQLite database. Run a validation to see sessions here.
      </div>
    </div>

    <!-- Active Selected Folder Drill-Down Banner -->
    <div
      v-if="activeFolderGroup"
      class="border-b border-green/30 bg-ok-tile/30 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div class="flex items-center gap-3 min-w-0">
        <div class="grid size-9 shrink-0 place-items-center rounded-xl bg-forest text-cream shadow-xs">
          <IconFolderOpen :size="18" />
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-[10px] font-extrabold uppercase tracking-wider text-green bg-green/10 px-1.5 py-0.2 rounded">
              Selected Folder
            </span>
            <span class="text-[11px] text-muted font-medium">Validated {{ activeFolderGroup.relativeTime }}</span>
          </div>
          <h3 class="font-bold text-forest text-[15px] font-mono truncate" :title="activeFolderGroup.displayName">
            {{ activeFolderGroup.displayName }}
          </h3>
          <p class="text-[12px] text-body mt-0.5">
            Run on <span class="font-semibold text-forest">{{ activeFolderGroup.dateFormatted }} at {{ activeFolderGroup.timeFormatted }}</span>
            · <span class="font-bold text-forest">{{ activeFolderGroup.sessionCount }} account{{ activeFolderGroup.sessionCount === 1 ? '' : 's' }}</span>
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          :disabled="exporting"
          class="inline-flex items-center gap-1.5 rounded-field bg-green px-3 py-1.5 text-[12px] font-bold text-cream hover:bg-forest transition-colors shadow-2xs cursor-pointer disabled:opacity-60"
          @click="doExportFolder(activeFolderGroup)"
        >
          <IconDownload :size="14" :class="exporting ? 'animate-bounce' : ''" />
          <span>{{ exporting ? 'Exporting…' : 'Export Folder' }}</span>
        </button>
        <button
          type="button"
          :disabled="deleting"
          class="inline-flex items-center gap-1.5 rounded-field border border-danger/40 bg-danger-tile px-3 py-1.5 text-[12px] font-bold text-danger hover:bg-danger hover:text-cream transition-colors cursor-pointer disabled:opacity-60"
          title="Delete this folder and its verified sessions"
          @click="deleteFolder(activeFolderGroup)"
        >
          <IconTrash2 :size="14" />
          <span>{{ deleting ? 'Deleting…' : 'Delete Folder' }}</span>
        </button>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-bold text-forest hover:bg-sand transition-colors cursor-pointer"
          @click="clearFolderFilter(); historyViewMode = 'folders'"
        >
          <IconArrowLeft :size="14" />
          <span>All Folders</span>
        </button>
      </div>
    </div>

    <!-- Table Section (rendered when historyViewMode === 'table' or selectedFolder !== 'ALL') -->
    <div v-if="historyViewMode === 'table' || selectedFolder !== 'ALL'">
      <!-- Toolbar -->
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line p-3 sm:p-4">
        <div class="flex flex-wrap items-center gap-2.5 flex-1 max-w-xl">
          <label class="relative flex min-w-[220px] flex-1 items-center">
            <IconSearch :size="16" class="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
            <input
              v-model="search"
              type="search"
              placeholder="Search username, platform, email, site, or any attribute…"
              class="w-full rounded-field border border-line bg-cream py-2 pr-3 pl-9 text-[13px] text-forest placeholder:text-muted focus:border-green focus:outline-none"
            >
          </label>

          <span class="text-[12px] text-muted whitespace-nowrap">
            <span class="font-bold text-forest">{{ total }}</span> verified session{{ total === 1 ? '' : 's' }}
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <!-- Export buttons -->
          <button
            v-if="selectedCount > 0"
            type="button"
            :disabled="exporting"
            class="inline-flex items-center gap-1.5 rounded-field border border-green/60 bg-ok-tile px-3 py-1.5 text-[12px] font-bold text-green transition-colors hover:bg-green hover:text-cream cursor-pointer disabled:opacity-60"
            :aria-label="`Export ${selectedCount} selected sessions as folder`"
            @click="doExportSelected"
          >
            <IconDownload :size="14" :class="exporting ? 'animate-bounce' : ''" aria-hidden="true" />
            Export {{ selectedCount }} selected
          </button>
          <button
            v-if="selectedCount > 0"
            type="button"
            :disabled="deleting"
            class="inline-flex items-center gap-1.5 rounded-field border border-danger/40 bg-danger-tile px-3 py-1.5 text-[12px] font-bold text-danger transition-colors hover:bg-danger hover:text-cream cursor-pointer disabled:opacity-60"
            :aria-label="`Delete ${selectedCount} selected sessions`"
            @click="deleteSelected"
          >
            <IconTrash2 :size="14" />
            {{ deleting ? 'Deleting…' : `Delete ${selectedCount} selected` }}
          </button>
          <button
            v-if="total > 0 && selectedFolder === 'ALL'"
            type="button"
            :disabled="exporting"
            class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-bold text-forest transition-colors hover:bg-sand cursor-pointer disabled:opacity-60"
            aria-label="Export all validated sessions as folder"
            @click="doExportAll"
          >
            <IconDownload :size="14" :class="exporting ? 'animate-bounce' : ''" aria-hidden="true" />
            {{ exporting ? 'Exporting…' : 'Export Folder' }}
          </button>

          <!-- Folder Filter Dropdown (only when in All Folders view with multiple folders) -->
          <label v-if="selectedFolder === 'ALL' && folderGroups.length > 1" class="text-[12px] text-muted flex items-center">
            <span>Folder:</span>
            <select
              v-model="selectedFolder"
              class="ml-1.5 rounded-field border border-line bg-cream px-2 py-1 text-[12px] font-semibold text-forest cursor-pointer focus:outline-none max-w-[170px] truncate"
            >
              <option value="ALL">All Folders ({{ rows.length }})</option>
              <option v-for="g in folderGroups" :key="g.id" :value="g.id">
                📁 {{ g.displayName }} ({{ g.sessionCount }})
              </option>
            </select>
          </label>

          <!-- Platform Filter Dropdown -->
          <label class="text-[12px] text-muted flex items-center">
            <span>Platform:</span>
            <select
              v-model="platformFilter"
              class="ml-1.5 rounded-field border border-line bg-cream px-2 py-1 text-[12px] font-semibold text-forest cursor-pointer focus:outline-none"
            >
              <option value="ALL">All Platforms ({{ folderRows.length }})</option>
              <option
                v-for="platform in allPlatformsForDropdown"
                :key="platform.key"
                :value="platform.key"
                :disabled="platform.count === 0"
              >
                {{ label(platform.key) }} {{ platform.count > 0 ? `(${platform.count})` : '— no results' }}
              </option>
            </select>
          </label>

          <!-- Rows per page -->
          <label class="text-[12px] text-muted flex items-center">
            <span>Rows:</span>
            <select
              v-model.number="pageSize"
              class="ml-1.5 rounded-field border border-line bg-cream px-2 py-1 text-[12px] font-semibold text-forest cursor-pointer focus:outline-none"
            >
              <option :value="10">10</option>
              <option :value="25">25</option>
              <option :value="50">50</option>
            </select>
          </label>
        </div>
      </div>

      <!-- Export error alert -->
      <div
        v-if="exportError"
        role="alert"
        class="flex items-center gap-2 border-b border-line bg-danger-tile px-4 py-2 text-[12px] text-danger"
      >
        <IconAlertCircle :size="14" aria-hidden="true" />
        <span>{{ exportError }}</span>
      </div>

      <!-- Export success alert -->
      <div
        v-if="exportSuccess"
        role="status"
        class="flex items-center justify-between gap-2 border-b border-line bg-ok-tile px-4 py-2.5 text-[12px] text-green font-medium"
      >
        <div class="flex items-center gap-2">
          <IconShieldCheck :size="15" class="shrink-0" aria-hidden="true" />
          <span>{{ exportSuccess }}</span>
        </div>
        <button
          type="button"
          class="text-[11px] font-bold text-forest underline hover:opacity-80 cursor-pointer"
          @click="exportSuccess = null"
        >
          Dismiss
        </button>
      </div>


    <!-- Table Container -->
    <div class="overflow-x-auto">
      <table class="w-full min-w-[900px] border-collapse text-left text-[13px]">
        <thead class="bg-sand/80 text-[11px] font-bold tracking-wider text-muted uppercase select-none border-b border-line">
          <!-- TIKTOK HEADER -->
          <tr v-if="activePlatformCategory === 'tiktok'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-56 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / TikTok User</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-purple-700 dark:text-purple-300" @click="setSort('followers')">
                <span>Followers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('following')">
                <span>Following</span>
                <IconChevronUp v-if="sortKey === 'following' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'following'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-pink-700 dark:text-pink-300" @click="setSort('likes')">
                <span>Likes</span>
                <IconChevronUp v-if="sortKey === 'likes' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'likes'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-24 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('videos')">
                <span>Videos</span>
                <IconChevronUp v-if="sortKey === 'videos' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'videos'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-amber-700 dark:text-amber-300" @click="setSort('coins')">
                <span>Coins / Bal</span>
                <IconChevronUp v-if="sortKey === 'coins' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'coins'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- DISCORD HEADER -->
          <tr v-else-if="activePlatformCategory === 'discord'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-56 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Tag</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Nitro Tier</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>2FA &amp; Verified</span>
            </th>
            <th scope="col" class="w-48 px-3 py-3">
              <span>Email / Phone</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- AI (ChatGPT / Claude / Perplexity) HEADER -->
          <tr v-else-if="activePlatformCategory === 'ai'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-56 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Email</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('plan')">
                <span>Plan / Tier</span>
                <IconChevronUp v-if="sortKey === 'plan' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'plan'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>2FA / Credits</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- ROBLOX HEADER -->
          <tr v-else-if="activePlatformCategory === 'roblox'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-56 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Username / ID</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-amber-700 dark:text-amber-300" @click="setSort('robux')">
                <span>Robux</span>
                <IconChevronUp v-if="sortKey === 'robux' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'robux'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Premium</span>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <span>Friends</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- MINECRAFT HEADER -->
          <tr v-else-if="activePlatformCategory === 'minecraft'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-56 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Player Name</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-emerald-700 dark:text-emerald-300" @click="setSort('capes')">
                <span>Capes</span>
                <IconChevronUp v-if="sortKey === 'capes' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'capes'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-emerald-700 dark:text-emerald-300" @click="setSort('skins')">
                <span>Skins</span>
                <IconChevronUp v-if="sortKey === 'skins' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'skins'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Edition / Minecoins</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- STEAM HEADER -->
          <tr v-else-if="activePlatformCategory === 'steam'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / SteamID</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-indigo-700 dark:text-indigo-300" @click="setSort('games')">
                <span>Games</span>
                <IconChevronUp v-if="sortKey === 'games' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'games'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Wallet / Balance</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Steam Guard</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- HOYOLAB HEADER -->
          <tr v-else-if="activePlatformCategory === 'hoyolab'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>HoYoLAB Nickname</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Genshin AR</span>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Star Rail TL</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Badges / Sign-in</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- YOUTUBE HEADER -->
          <tr v-else-if="activePlatformCategory === 'youtube'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Channel / Handle</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-red-700 dark:text-red-300" @click="setSort('followers')">
                <span>Subscribers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('videos')">
                <span>Videos</span>
                <IconChevronUp v-if="sortKey === 'videos' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'videos'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Views / Status</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- INSTAGRAM HEADER -->
          <tr v-else-if="activePlatformCategory === 'instagram'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Handle</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-pink-700 dark:text-pink-300" @click="setSort('followers')">
                <span>Followers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('following')">
                <span>Following</span>
                <IconChevronUp v-if="sortKey === 'following' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'following'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('posts')">
                <span>Posts &amp; Status</span>
                <IconChevronUp v-if="sortKey === 'posts' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'posts'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- TWITTER / X HEADER -->
          <tr v-else-if="activePlatformCategory === 'twitter'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Handle</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-sky-700 dark:text-sky-300" @click="setSort('followers')">
                <span>Followers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('following')">
                <span>Following</span>
                <IconChevronUp v-if="sortKey === 'following' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'following'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('posts')">
                <span>Tweets / Status</span>
                <IconChevronUp v-if="sortKey === 'posts' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'posts'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- TWITCH HEADER -->
          <tr v-else-if="activePlatformCategory === 'twitch'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Streamer / Channel</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-purple-700 dark:text-purple-300" @click="setSort('followers')">
                <span>Followers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Partner / Status</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Views / Bits</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- GITHUB HEADER -->
          <tr v-else-if="activePlatformCategory === 'github'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Developer</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country / Location</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('posts')">
                <span>Public Repos</span>
                <IconChevronUp v-if="sortKey === 'posts' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'posts'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-purple-700 dark:text-purple-300" @click="setSort('followers')">
                <span>Followers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('plan')">
                <span>Plan / Pro</span>
                <IconChevronUp v-if="sortKey === 'plan' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'plan'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- TRADINGVIEW HEADER -->
          <tr v-else-if="activePlatformCategory === 'tradingview'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Trader</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-teal-700 dark:text-teal-300" @click="setSort('plan')">
                <span>Plan / Tier</span>
                <IconChevronUp v-if="sortKey === 'plan' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'plan'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-amber-700 dark:text-amber-300" @click="setSort('reputation')">
                <span>Reputation</span>
                <IconChevronUp v-if="sortKey === 'reputation' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'reputation'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('followers')">
                <span>Followers &amp; Ideas</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- SEO & MARKETING HEADER -->
          <tr v-else-if="activePlatformCategory === 'seo'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / User</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-teal-700 dark:text-teal-300" @click="setSort('plan')">
                <span>Plan / Tier</span>
                <IconChevronUp v-if="sortKey === 'plan' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'plan'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span class="text-muted">Credits / Limits</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span class="text-muted">Projects</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- AIRBNB HEADER -->
          <tr v-else-if="activePlatformCategory === 'airbnb'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Host</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country / Address</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Host Status</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Phone</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Contact / Email</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- STREAMING (Netflix / Spotify) HEADER -->
          <tr v-else-if="activePlatformCategory === 'streaming'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Member</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('plan')">
                <span>Plan / Quality</span>
                <IconChevronUp v-if="sortKey === 'plan' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'plan'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Members / Screens</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Billing / Renewal</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- AMAZON / SHOPPING / BOOKING HEADER -->
          <tr v-else-if="activePlatformCategory === 'amazon'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Customer / Account</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Prime / Status</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Balance / Currency</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Orders / Payment</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- GAMING (Generic) HEADER -->
          <tr v-else-if="activePlatformCategory === 'gaming'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / ID</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-indigo-700 dark:text-indigo-300" @click="setSort('games')">
                <span>Games / Purchases</span>
                <IconChevronUp v-if="sortKey === 'games' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'games'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Wallet / Balance</span>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <span>Level</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- REDDIT HEADER -->
          <tr v-else-if="activePlatformCategory === 'reddit'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Reddit User</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-orange-700 dark:text-orange-300" @click="setSort('karma')">
                <span>Karma</span>
                <IconChevronUp v-if="sortKey === 'karma' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'karma'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Coins / Gold</span>
            </th>
            <th scope="col" class="w-44 px-3 py-3">
              <span>Status / Badges</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- SOCIAL (Generic) HEADER -->
          <tr v-else-if="activePlatformCategory === 'social'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Handle</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer text-purple-700 dark:text-purple-300" @click="setSort('followers')">
                <span>Followers</span>
                <IconChevronUp v-if="sortKey === 'followers' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'followers'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('following')">
                <span>Following</span>
                <IconChevronUp v-if="sortKey === 'following' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'following'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-28 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('posts')">
                <span>Posts</span>
                <IconChevronUp v-if="sortKey === 'posts' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'posts'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Status</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- ECOMMERCE (Generic) HEADER -->
          <tr v-else-if="activePlatformCategory === 'ecommerce'">
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th scope="col" class="w-52 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account / Email</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-32 px-3 py-3">
              <span>Plan / Tier</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Balance / Currency</span>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <span>Status / Info</span>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>

          <!-- GENERAL / ALL / MIXED PLATFORMS HEADER -->
          <tr v-else>
            <th scope="col" class="w-10 px-3.5 py-3">
              <input type="checkbox" :checked="allPageSelected" :indeterminate="somePageSelected" class="size-4 cursor-pointer rounded accent-forest" aria-label="Select all on this page" @change="toggleSelectAll">
            </th>
            <th v-if="platformFilter === 'ALL'" scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('platform')">
                <span>Platform</span>
                <IconChevronUp v-if="sortKey === 'platform' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'platform'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-48 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('username')">
                <span>Account Identity</span>
                <IconChevronUp v-if="sortKey === 'username' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'username'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" @click="setSort('country')">
                <span>Country</span>
                <IconChevronUp v-if="sortKey === 'country' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'country'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-40 px-3 py-3">
              <span>Primary Metric</span>
            </th>
            <th scope="col" class="px-3 py-3">
              <button type="button" class="inline-flex items-center gap-1 hover:text-forest cursor-pointer" title="Click to sort by validation speed" @click="setSort('duration')">
                <span>Key Attributes &amp; Speed</span>
                <IconChevronUp v-if="sortKey === 'duration' && sortDir === 'asc'" :size="13" />
                <IconChevronDown v-else-if="sortKey === 'duration'" :size="13" />
                <IconChevronsUpDown v-else :size="13" class="text-muted/60" />
              </button>
            </th>
            <th scope="col" class="w-36 px-4 py-3 text-right">
              <span>Actions</span>
            </th>
          </tr>
        </thead>

        <tbody class="divide-y divide-line">
          <template v-for="s in paged" :key="s.id">
            <tr
              class="group align-middle transition-colors cursor-pointer"
              :class="selected.has(s.id) ? 'bg-ok-tile/35' : 'hover:bg-sand/35'"
              @click="openDetail(s)"
            >
              <!-- Row Checkbox -->
              <td class="px-3.5 py-3" @click.stop>
                <input
                  type="checkbox"
                  :checked="selected.has(s.id)"
                  class="size-4 cursor-pointer rounded accent-forest"
                  :aria-label="`Select session for ${s.site}`"
                  @change="toggleSelect(s.id)"
                >
              </td>

              <!-- TIKTOK ROW CELLS -->
              <template v-if="activePlatformCategory === 'tiktok'">
                <!-- Account / Username -->
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-pink-100 dark:bg-pink-950/60 border border-pink-300 dark:border-pink-800 text-pink-700 dark:text-pink-300 font-bold text-[11px]">
                      {{ (s.metadata?.username as string || 'TT').slice(0, 2).toUpperCase() }}
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title.startsWith('@') ? getAccountIdentifier(s).title : `@${getAccountIdentifier(s).title}` }}
                      </div>
                      <div v-if="s.metadata?.nickname && s.metadata?.nickname !== getAccountIdentifier(s).title" class="text-[11px] text-muted truncate">
                        {{ s.metadata.nickname }}
                      </div>
                    </div>
                  </div>
                </td>

                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>

                <!-- Followers -->
                <td class="px-3 py-3">
                  <span
                    v-if="s.metadata?.followers != null"
                    class="inline-flex items-center gap-1 font-mono font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800 text-[12px]"
                  >
                    <IconUsers :size="11" class="text-purple-500" />
                    {{ formatStatNumber(s.metadata.followers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono" title="Not available">—</span>
                </td>

                <!-- Following -->
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.following != null" class="font-mono font-semibold text-forest text-[12px]">
                    {{ formatStatNumber(s.metadata.following) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono" title="Not available">—</span>
                </td>

                <!-- Likes -->
                <td class="px-3 py-3">
                  <span
                    v-if="s.metadata?.likes != null"
                    class="inline-flex items-center gap-1 font-mono font-bold text-pink-700 dark:text-pink-300 bg-pink-50 dark:bg-pink-950/40 px-2 py-0.5 rounded border border-pink-200 dark:border-pink-800 text-[12px]"
                  >
                    <IconHeart :size="11" class="text-pink-600 fill-pink-600" />
                    {{ formatStatNumber(s.metadata.likes) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono" title="Not available">—</span>
                </td>

                <!-- Videos -->
                <td class="px-3 py-3">
                  <span
                    v-if="s.metadata?.videos != null"
                    class="inline-flex items-center gap-1 font-mono font-semibold text-forest text-[12px]"
                  >
                    <IconVideo :size="11" class="text-muted" />
                    {{ formatStatNumber(s.metadata.videos) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono" title="Not available">—</span>
                </td>

                <!-- Coins / Balance -->
                <td class="px-3 py-3">
                  <span
                    v-if="s.metadata?.coins != null || s.metadata?.balance != null"
                    class="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800"
                  >
                    <IconCoins :size="11" class="text-amber-600" />
                    {{ s.metadata?.coins != null ? `${formatStatNumber(s.metadata.coins)} coins` : s.metadata?.balance }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- DISCORD ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'discord'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold text-[11px]">
                      <IconUser :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.name && s.metadata?.name !== getAccountIdentifier(s).title" class="text-[11px] text-muted truncate">
                        {{ s.metadata.name }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.nitro" class="inline-flex items-center gap-1 rounded-md bg-indigo-100 text-indigo-800 border border-indigo-200 px-2 py-0.5 text-[11px] font-bold">
                    <IconSparkles :size="11" /> {{ s.metadata.nitro }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">None</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.twoFactor" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                      2FA ON
                    </span>
                    <span v-else-if="s.metadata?.twoFactor === false" class="rounded bg-sand text-muted border border-line px-1.5 py-0.2 text-[10px] font-bold">
                      2FA OFF
                    </span>
                    <span v-if="s.metadata?.verified" class="rounded bg-blue-100 text-blue-800 border border-blue-200 px-1.5 py-0.2 text-[10px] font-bold">
                      Verified
                    </span>
                  </div>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-col text-[11px]">
                    <span v-if="s.metadata?.email" class="text-forest truncate max-w-[160px]" :title="String(s.metadata.email)">{{ s.metadata.email }}</span>
                    <span v-if="s.metadata?.phone" class="text-muted font-mono">{{ s.metadata.phone }}</span>
                    <span v-if="!s.metadata?.email && !s.metadata?.phone" class="text-muted/60">—</span>
                  </div>
                </td>
              </template>

              <!-- AI ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'ai'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-teal-100 text-teal-800 border border-teal-200 font-bold text-[11px]">
                      <IconBot :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.name && s.metadata?.name !== getAccountIdentifier(s).title" class="text-[11px] text-muted truncate">
                        {{ s.metadata.name }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.plan || s.metadata?.membership || s.metadata?.subscription" class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase tracking-wide bg-teal-100 text-teal-800 border border-teal-200">
                    {{ String(s.metadata?.plan || s.metadata?.membership || s.metadata?.subscription) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">Free</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.credits != null" class="font-mono text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded">
                      ${{ s.metadata.credits }}
                    </span>
                    <span v-if="s.metadata?.twoFactor != null" class="rounded px-1.5 py-0.2 text-[10px] font-bold" :class="s.metadata.twoFactor ? 'bg-ok-tile text-green border border-green/30' : 'bg-sand text-muted border border-line'">
                      {{ s.metadata.twoFactor ? '2FA ON' : '2FA OFF' }}
                    </span>
                    <span v-if="s.metadata?.credits == null && s.metadata?.twoFactor == null" class="text-muted/60 text-[12px]">—</span>
                  </div>
                </td>
              </template>

              <!-- ROBLOX ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'roblox'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px]">
                      R
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.userId" class="text-[11px] text-muted font-mono truncate">
                        ID: {{ s.metadata.userId }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span class="inline-flex items-center gap-1 font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[12px]">
                    <IconCoins :size="11" class="text-amber-600" />
                    R$ {{ formatStatNumber(s.metadata?.robux ?? 0) }}
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.premium" class="rounded bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold">Premium</span>
                  <span v-else class="text-muted/60 text-[12px]">Standard</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.friends != null" class="font-mono text-forest text-[12px] font-semibold">{{ formatStatNumber(s.metadata.friends) }}</span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
              </template>

              <!-- MINECRAFT ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'minecraft'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:border-emerald-800 font-bold text-[11px]">
                      <IconGamepad2 :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.uuid || s.metadata?.id" class="text-[11px] text-muted truncate font-mono" :title="String(s.metadata?.uuid || s.metadata?.id)">
                        UUID: {{ String(s.metadata?.uuid || s.metadata?.id).slice(0, 10) }}...
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span
                    class="inline-flex items-center gap-1 font-mono font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800 text-[12px]"
                  >
                    <IconSparkles :size="11" class="text-emerald-600" />
                    {{ s.metadata?.capes ?? 0 }} capes
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span
                    class="inline-flex items-center gap-1 font-mono font-bold text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/40 px-2 py-0.5 rounded border border-teal-200 dark:border-teal-800 text-[12px]"
                  >
                    <IconUser :size="11" class="text-teal-600" />
                    {{ s.metadata?.skins ?? 0 }} skins
                  </span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.5 text-[10px] font-bold">
                      Java &amp; Bedrock
                    </span>
                    <span v-if="s.metadata?.minecoins != null && Number(s.metadata.minecoins) > 0" class="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                      <IconCoins :size="10" /> {{ s.metadata.minecoins }} MC
                    </span>
                  </div>
                </td>
              </template>

              <!-- STEAM ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'steam'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-[11px]">
                      <IconGamepad2 :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.accountName || s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.steamId" class="text-[11px] text-muted truncate font-mono" :title="String(s.metadata.steamId)">
                        ID: {{ s.metadata.steamId }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.games != null || s.metadata?.purchases != null" class="inline-flex items-center gap-1 font-mono font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded text-[12px]">
                    <IconGamepad2 :size="11" /> {{ formatStatNumber(s.metadata?.games ?? s.metadata?.purchases) }} games
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.wallet || s.metadata?.balance" class="font-mono font-bold text-emerald-800 text-[12px]">
                    {{ s.metadata.wallet || s.metadata.balance }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span
                    v-if="s.metadata?.steamGuard"
                    class="rounded px-1.5 py-0.5 text-[10px] font-bold border"
                    :class="s.metadata.steamGuard === 'Disabled' ? 'bg-danger-tile text-danger border-danger/30' : 'bg-ok-tile text-green border-green/30'"
                  >
                    {{ s.metadata.steamGuard }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- HOYOLAB ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'hoyolab'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-blue-100 text-blue-800 border border-blue-200 font-bold text-[11px]">
                      <IconSparkles :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.nickname || s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.uid || s.metadata?.accountId" class="text-[11px] text-muted truncate font-mono">
                        UID: {{ s.metadata.uid || s.metadata.accountId }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.genshinAr || s.metadata?.level" class="rounded bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 text-[11px] font-bold font-mono">
                    AR {{ s.metadata.genshinAr || s.metadata.level }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.hsrLevel" class="rounded bg-purple-100 text-purple-800 border border-purple-200 px-2 py-0.5 text-[11px] font-bold font-mono">
                    TL {{ s.metadata.hsrLevel }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.gamesCount" class="font-mono text-[11px] text-forest font-bold">
                      {{ s.metadata.gamesCount }} games
                    </span>
                    <span v-if="s.metadata?.signedIn" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                      Check-in
                    </span>
                    <span v-if="!s.metadata?.gamesCount && !s.metadata?.signedIn" class="text-muted/60 text-[12px] font-mono">Active</span>
                  </div>
                </td>
              </template>

              <!-- YOUTUBE ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'youtube'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-red-100 text-red-700 border border-red-200 font-bold text-[11px]">
                      <IconVideo :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.channel || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.handle" class="text-[11px] text-muted truncate font-mono">
                        {{ s.metadata.handle }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.subscribers != null" class="inline-flex items-center gap-1 font-mono font-bold text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 px-2 py-0.5 rounded border border-red-200 dark:border-red-800 text-[12px]">
                    <IconUsers :size="11" class="text-red-600" />
                    {{ formatStatNumber(s.metadata.subscribers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.videos != null" class="font-mono text-forest text-[12px] font-semibold">
                    {{ formatStatNumber(s.metadata.videos) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.views != null" class="font-mono text-muted text-[12px]">
                    {{ formatStatNumber(s.metadata.views) }} views
                  </span>
                  <span v-else-if="s.metadata?.profile" class="text-[11px] text-forest underline truncate max-w-[120px] block">
                    Channel
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- INSTAGRAM ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'instagram'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-pink-100 text-pink-700 border border-pink-200 font-bold text-[11px]">
                      <IconCamera :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title.startsWith('@') ? getAccountIdentifier(s).title : `@${getAccountIdentifier(s).title}` }}
                      </div>
                      <div v-if="s.metadata?.fullName || s.metadata?.name" class="text-[11px] text-muted truncate">
                        {{ s.metadata.fullName || s.metadata.name }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.followers != null" class="inline-flex items-center gap-1 font-mono font-bold text-pink-700 dark:text-pink-300 bg-pink-50 dark:bg-pink-950/40 px-2 py-0.5 rounded border border-pink-200 dark:border-pink-800 text-[12px]">
                    <IconUsers :size="11" class="text-pink-600" />
                    {{ formatStatNumber(s.metadata.followers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.following != null" class="font-mono text-forest text-[12px] font-semibold">
                    {{ formatStatNumber(s.metadata.following) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.posts != null" class="font-mono text-forest text-[12px] font-semibold">
                      {{ formatStatNumber(s.metadata.posts) }} posts
                    </span>
                    <span v-if="s.metadata?.verified || s.metadata?.isVerified" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                      Verified
                    </span>
                    <span v-if="s.metadata?.isBusiness" class="rounded bg-sand text-muted border border-line px-1.5 py-0.2 text-[10px]">
                      Business
                    </span>
                  </div>
                </td>
              </template>

              <!-- TWITTER / X ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'twitter'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-700 border border-sky-200 font-extrabold text-[12px]">
                      𝕏
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title.startsWith('@') ? getAccountIdentifier(s).title : `@${getAccountIdentifier(s).title}` }}
                      </div>
                      <div v-if="s.metadata?.name" class="text-[11px] text-muted truncate">
                        {{ s.metadata.name }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.followers != null" class="inline-flex items-center gap-1 font-mono font-bold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/40 px-2 py-0.5 rounded border border-sky-200 dark:border-sky-800 text-[12px]">
                    <IconUsers :size="11" class="text-sky-600" />
                    {{ formatStatNumber(s.metadata.followers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.following != null" class="font-mono text-forest text-[12px] font-semibold">
                    {{ formatStatNumber(s.metadata.following) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.statusesCount != null || s.metadata?.posts != null" class="font-mono text-forest text-[12px] font-semibold">
                      {{ formatStatNumber(s.metadata?.statusesCount ?? s.metadata?.posts) }} tweets
                    </span>
                    <span v-if="s.metadata?.verified || s.metadata?.isBlueVerified" class="rounded bg-sky-100 text-sky-800 border border-sky-200 px-1.5 py-0.2 text-[10px] font-bold">
                      Verified
                    </span>
                  </div>
                </td>
              </template>

              <!-- TWITCH ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'twitch'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-purple-100 text-purple-700 border border-purple-200 font-bold text-[11px]">
                      <IconTv :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.displayName || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.username" class="text-[11px] text-muted truncate font-mono">
                        @{{ s.metadata.username }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.followers != null" class="inline-flex items-center gap-1 font-mono font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/40 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800 text-[12px]">
                    <IconUsers :size="11" class="text-purple-600" />
                    {{ formatStatNumber(s.metadata.followers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.partner" class="rounded bg-purple-100 text-purple-800 border border-purple-200 px-2 py-0.5 text-[11px] font-bold">Partner</span>
                  <span v-else-if="s.metadata?.affiliate" class="rounded bg-teal-100 text-teal-800 border border-teal-200 px-2 py-0.5 text-[11px] font-bold">Affiliate</span>
                  <span v-else class="text-muted/60 text-[12px]">User</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.views != null" class="font-mono text-muted text-[12px]">
                    {{ formatStatNumber(s.metadata.views) }} views
                  </span>
                  <span v-else-if="s.metadata?.bits != null" class="font-mono text-amber-700 text-[12px] font-bold">
                    {{ s.metadata.bits }} bits
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- GITHUB ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'github'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-sand border border-line text-forest font-bold text-[11px]">
                      <IconGitBranch :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        @{{ s.metadata?.username || s.metadata?.login || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.name" class="text-[11px] text-muted truncate">
                        {{ s.metadata.name }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else-if="s.metadata?.location" class="text-[12px] font-medium text-forest truncate max-w-[110px]" :title="String(s.metadata.location)">
                    {{ s.metadata.location }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.publicRepos != null || s.metadata?.repos != null" class="inline-flex items-center gap-1 font-mono font-bold text-forest text-[12px]">
                    <IconFolder :size="11" class="text-muted" />
                    {{ formatStatNumber(s.metadata?.publicRepos ?? s.metadata?.repos) }} repos
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.followers != null" class="font-mono text-purple-700 dark:text-purple-300 font-bold text-[12px]">
                    {{ formatStatNumber(s.metadata.followers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.plan" class="rounded bg-teal-100 text-teal-800 border border-teal-200 px-2 py-0.5 text-[11px] font-bold uppercase">
                    {{ s.metadata.plan }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">Free</span>
                </td>
              </template>

              <!-- TRADINGVIEW ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'tradingview'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[11px]">
                      <IconTrendingUp :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.email" class="text-[11px] text-muted truncate">
                        {{ s.metadata.email }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase bg-teal-100 text-teal-800 border border-teal-200">
                    {{ s.metadata?.plan || (s.metadata?.isPro ? 'Pro' : 'Basic') }}
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.reputation != null" class="inline-flex items-center gap-1 font-mono font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[12px]">
                    <IconAward :size="11" class="text-amber-600" />
                    {{ formatStatNumber(s.metadata.reputation) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-col text-[11px]">
                    <span v-if="s.metadata?.followers != null" class="font-bold text-forest">
                      {{ formatStatNumber(s.metadata.followers) }} followers
                    </span>
                    <span v-if="s.metadata?.ideas != null" class="text-muted">
                      {{ s.metadata.ideas }} ideas
                    </span>
                    <span v-if="s.metadata?.followers == null && s.metadata?.ideas == null" class="text-muted/60">—</span>
                  </div>
                </td>
              </template>

              <!-- SEO & MARKETING ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'seo'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-blue-100 text-blue-800 border border-blue-200 font-bold text-[11px]">
                      <IconSearch :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.email" class="text-[11px] text-muted truncate">
                        {{ s.metadata.email }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase bg-teal-100 text-teal-800 border border-teal-200">
                    {{ s.metadata?.plan || (s.metadata?.isPro ? 'Pro' : 'Free') }}
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.credits != null" class="inline-flex items-center gap-1 font-mono font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded text-[12px]">
                    <IconCoins :size="11" class="text-blue-600" />
                    {{ formatStatNumber(s.metadata.credits) }}
                  </span>
                  <span v-else-if="s.metadata?.limits != null" class="inline-flex items-center gap-1 font-mono font-bold text-slate-700 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded text-[12px]">
                    {{ formatStatNumber(s.metadata.limits) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.projects != null || s.metadata?.workspaces != null" class="text-[12px] font-medium text-forest">
                    {{ s.metadata?.projects ?? s.metadata?.workspaces }} active
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- AIRBNB ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'airbnb'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px]">
                      <IconHome :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.name || s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.email" class="text-[11px] text-muted truncate">
                        {{ s.metadata.email }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else-if="s.metadata?.country" class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                    {{ s.metadata.country }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.superhost" class="rounded bg-rose-100 text-rose-800 border border-rose-200 px-2 py-0.5 text-[11px] font-bold">
                    Superhost
                  </span>
                  <span v-else-if="s.metadata?.isHost" class="rounded bg-teal-100 text-teal-800 border border-teal-200 px-2 py-0.5 text-[11px] font-bold">
                    Host
                  </span>
                  <span v-else class="rounded bg-sand text-muted border border-line px-2 py-0.5 text-[11px]">
                    Guest
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.phone" class="font-mono text-forest text-[12px] truncate max-w-[110px] block" :title="String(s.metadata.phone)">
                    {{ s.metadata.phone }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.email" class="text-[12px] text-forest truncate max-w-[130px] block" :title="String(s.metadata.email)">
                    {{ s.metadata.email }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- STREAMING (Netflix / Spotify) ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'streaming'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[11px]">
                      <IconPlayCircle :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.email || s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.platform" class="text-[11px] text-muted uppercase font-bold tracking-wider">
                        {{ s.platform }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span class="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold uppercase bg-teal-100 text-teal-800 border border-teal-200">
                    {{ s.metadata?.plan || s.metadata?.tier || 'Premium' }}
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.extraMembers != null" class="font-mono text-forest text-[12px] font-bold">
                    +{{ s.metadata.extraMembers }} seats
                  </span>
                  <span v-else-if="s.metadata?.devices != null" class="font-mono text-forest text-[12px]">
                    {{ s.metadata.devices }} screens
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">Standard</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.nextBilling || s.metadata?.renewal" class="font-mono text-forest text-[11px]">
                    {{ s.metadata.nextBilling || s.metadata.renewal }}
                  </span>
                  <span v-else-if="s.metadata?.paymentMethod" class="text-[11px] text-forest truncate max-w-[110px] block">
                    {{ s.metadata.paymentMethod }}
                  </span>
                  <span v-else class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                    Active
                  </span>
                </td>
              </template>

              <!-- AMAZON / SHOPPING ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'amazon'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-800 border border-amber-200 font-bold text-[11px]">
                      <IconShoppingBag :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ s.metadata?.name || s.metadata?.username || getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="s.metadata?.email && s.metadata?.email !== s.metadata?.name" class="text-[11px] text-muted truncate">
                        {{ s.metadata.email }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.prime || s.metadata?.isPrime" class="rounded bg-sky-100 text-sky-800 border border-sky-200 px-2 py-0.5 text-[11px] font-bold">
                    Prime
                  </span>
                  <span v-else-if="s.metadata?.geniusLevel" class="rounded bg-indigo-100 text-indigo-800 border border-indigo-200 px-2 py-0.5 text-[11px] font-bold">
                    Genius {{ s.metadata.geniusLevel }}
                  </span>
                  <span v-else-if="s.metadata?.plan" class="rounded bg-sand text-muted border border-line px-2 py-0.5 text-[11px]">
                    {{ s.metadata.plan }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">Member</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.balance || s.metadata?.giftCard || s.metadata?.currency" class="font-mono font-bold text-emerald-800 text-[12px]">
                    {{ s.metadata.balance || s.metadata.giftCard || s.metadata.currency }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.orders != null" class="font-mono text-forest text-[11px] font-semibold">
                      {{ s.metadata.orders }} orders
                    </span>
                    <span v-if="s.metadata?.payments != null" class="font-mono text-muted text-[11px]">
                      {{ s.metadata.payments }} cards
                    </span>
                    <span v-if="s.metadata?.orders == null && s.metadata?.payments == null" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                      Verified
                    </span>
                  </div>
                </td>
              </template>

              <!-- GAMING (Generic) ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'gaming'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-[11px]">
                      <IconGamepad2 :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="getAccountIdentifier(s).subtitle" class="text-[11px] text-muted truncate font-mono">
                        {{ getAccountIdentifier(s).subtitle }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.games != null || s.metadata?.purchases != null" class="inline-flex items-center gap-1 font-mono font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded text-[12px]">
                    <IconGamepad2 :size="11" /> {{ formatStatNumber(s.metadata?.games ?? s.metadata?.purchases) }} games
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.balance || s.metadata?.wallet" class="font-mono font-bold text-emerald-800 text-[12px]">
                    {{ s.metadata.balance || s.metadata.wallet }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.level || s.metadata?.hsrLevel" class="font-mono text-[12px] text-forest">
                    Lvl {{ s.metadata?.level || s.metadata?.hsrLevel }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
              </template>

              <!-- REDDIT ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'reddit'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-orange-100 text-orange-800 border border-orange-200 font-bold text-[11px]">
                      u/
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        u/{{ getAccountIdentifier(s).title.replace(/^u\//, '') }}
                      </div>
                      <div v-if="s.metadata?.year" class="text-[11px] text-muted font-mono">
                        Since {{ s.metadata.year }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span class="inline-flex items-center gap-1 font-mono font-bold text-orange-800 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded text-[12px]">
                    {{ formatStatNumber(s.metadata?.karma ?? 0) }} karma
                  </span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.coins != null || s.metadata?.gold" class="font-mono text-amber-800 font-semibold text-[12px]">
                    {{ s.metadata?.coins != null ? `${s.metadata.coins} coins` : 'Gold' }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">0 coins</span>
                </td>
                <td class="px-3 py-3">
                  <div class="flex flex-wrap items-center gap-1">
                    <span v-if="s.metadata?.suspended" class="rounded bg-danger-tile text-danger border border-danger/30 px-1.5 py-0.2 text-[10px] font-bold">Suspended</span>
                    <span v-else-if="s.metadata?.verified" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">Verified</span>
                    <span v-if="s.metadata?.premium" class="rounded bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.2 text-[10px] font-bold">Premium</span>
                  </div>
                </td>
              </template>

              <!-- SOCIAL (Generic) ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'social'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-sand border border-line text-muted">
                      <IconUser :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="getAccountIdentifier(s).subtitle" class="text-[11px] text-muted truncate">
                        {{ getAccountIdentifier(s).subtitle }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.followers != null" class="font-mono font-bold text-purple-700 dark:text-purple-300 bg-purple-50 px-2 py-0.5 rounded border border-purple-200 text-[12px]">
                    {{ formatStatNumber(s.metadata.followers) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.following != null || s.metadata?.friends != null" class="font-mono font-semibold text-forest text-[12px]">
                    {{ formatStatNumber(s.metadata?.following ?? s.metadata?.friends) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.posts != null || s.metadata?.publicRepos != null" class="font-mono text-forest text-[12px]">
                    {{ formatStatNumber(s.metadata?.posts ?? s.metadata?.publicRepos) }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.verified || s.metadata?.isVerified || s.metadata?.partnership" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                    {{ s.metadata?.partnership ? 'Partner' : 'Verified' }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
              </template>

              <!-- ECOMMERCE (Generic) ROW CELLS -->
              <template v-else-if="activePlatformCategory === 'ecommerce'">
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-sand border border-line text-muted">
                      <IconUser :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="getAccountIdentifier(s).subtitle" class="text-[11px] text-muted truncate">
                        {{ getAccountIdentifier(s).subtitle }}
                      </div>
                    </div>
                  </div>
                </td>
                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.plan || s.metadata?.geniusLevel" class="font-bold text-forest text-[12px]">
                    {{ s.metadata?.plan || `Genius ${s.metadata?.geniusLevel}` }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.balance || s.metadata?.currency" class="font-mono font-bold text-emerald-800 text-[12px]">
                    {{ s.metadata?.balance || s.metadata?.currency }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px]">—</span>
                </td>
                <td class="px-3 py-3">
                  <span v-if="s.metadata?.status" class="rounded bg-ok-tile text-green border border-green/30 px-1.5 py-0.2 text-[10px] font-bold">
                    {{ s.metadata.status }}
                  </span>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>
              </template>

              <!-- ALL / MIXED ROW CELLS -->
              <template v-else>
                <!-- Platform & Site -->
                <td v-if="platformFilter === 'ALL'" class="px-3 py-3">
                  <div class="flex flex-col gap-0.5">
                    <button
                      type="button"
                      class="inline-flex self-start items-center rounded-full px-2 py-0.5 text-[10px] font-extrabold tracking-wider uppercase hover:opacity-85 cursor-pointer"
                      :class="platformBadgeClass(s.platform)"
                      :title="`Filter only ${s.platform}`"
                      @click.stop="platformFilter = s.platform || 'generic'"
                    >
                      {{ s.platform || 'GENERIC' }}
                    </button>
                    <span class="text-[12px] font-medium text-muted truncate max-w-[140px]" :title="s.site">
                      {{ s.site }}
                    </span>
                  </div>
                </td>

                <!-- Account Identity -->
                <td class="px-3 py-3">
                  <div class="flex items-center gap-2">
                    <div class="grid size-7 shrink-0 place-items-center rounded-full bg-sand border border-line text-muted">
                      <IconUser :size="13" />
                    </div>
                    <div class="min-w-0 max-w-[170px]">
                      <div class="font-bold text-forest text-[13px] truncate" :title="getAccountIdentifier(s).title">
                        {{ getAccountIdentifier(s).title }}
                      </div>
                      <div v-if="getAccountIdentifier(s).subtitle" class="text-[11px] text-muted truncate font-mono" :title="getAccountIdentifier(s).subtitle!">
                        {{ getAccountIdentifier(s).subtitle }}
                      </div>
                    </div>
                  </div>
                </td>

                <!-- Country -->
                <td class="px-3 py-3">
                  <div v-if="getSessionCountry(s)" class="flex items-center gap-1.5" :title="getSessionCountry(s)!.name">
                    <span class="rounded bg-sand px-1.5 py-0.5 font-mono text-[11px] font-bold text-forest uppercase border border-line">
                      {{ getSessionCountry(s)!.code }}
                    </span>
                    <span class="text-[12px] font-medium text-forest truncate max-w-[110px]">
                      {{ getSessionCountry(s)!.name }}
                    </span>
                  </div>
                  <span v-else class="text-muted/60 text-[12px] font-mono">—</span>
                </td>

                <!-- Primary Metric -->
                <td class="px-3 py-3">
                  <div v-if="getPrimaryMetric(s)">
                    <span
                      class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-bold border shadow-2xs"
                      :class="getPrimaryMetric(s)!.pillClass"
                    >
                      <span class="text-[10px] uppercase font-semibold text-muted">{{ getPrimaryMetric(s)!.label }}:</span>
                      <span>{{ getPrimaryMetric(s)!.value }}</span>
                    </span>
                  </div>
                  <div v-else class="text-[12px] text-muted/60">—</div>
                </td>

                <!-- Key Attributes -->
                <td class="px-3 py-3">
                  <div v-if="getSecondaryBadges(s).length" class="flex flex-wrap items-center gap-1">
                    <span
                      v-for="b in getSecondaryBadges(s).slice(0, 3)"
                      :key="b.label"
                      class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold border"
                      :class="b.pillClass || 'bg-cream border-line text-forest'"
                    >
                      <span class="uppercase text-muted text-[9px]">{{ b.label }}:</span>
                      <span class="font-bold">{{ b.value }}</span>
                    </span>
                    <button
                      v-if="getSecondaryBadges(s).length > 3"
                      type="button"
                      class="inline-flex items-center rounded border border-line bg-sand px-1.5 py-0.5 text-[10px] font-bold text-muted hover:text-forest transition-colors cursor-pointer"
                      title="View all details"
                      @click.stop="openDetail(s)"
                    >
                      +{{ getSecondaryBadges(s).length - 3 }}
                    </button>
                  </div>
                  <div v-else class="text-[12px] text-muted italic">Ready</div>
                </td>
              </template>

              <!-- Common trailing column: Actions -->

              <!-- Actions -->
              <td class="px-4 py-3 text-right" @click.stop>
                <div class="inline-flex items-center gap-1.5">
                  <!-- View Details Button -->
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-field border border-line bg-cream px-2.5 py-1 text-[11px] font-bold text-forest transition-colors hover:border-green hover:text-green cursor-pointer shadow-2xs"
                    title="Click to view all cookies and valid details"
                    @click="openDetail(s)"
                  >
                    <IconEye :size="13" />
                    <span class="hidden sm:inline">Details</span>
                  </button>

                  <!-- Quick Copy Cookies Button -->
                  <button
                    type="button"
                    class="grid size-7 place-items-center rounded-field border border-line bg-cream text-muted transition-colors hover:text-forest hover:bg-sand cursor-pointer"
                    :title="copiedSessionId === s.id ? 'Copied cookies!' : 'Copy raw cookies'"
                    @click="quickCopyCookies(s)"
                  >
                    <IconCheck v-if="copiedSessionId === s.id" :size="13" class="text-green" />
                    <IconCopy v-else :size="13" />
                  </button>

                  <!-- Toggle inline drawer -->
                  <button
                    type="button"
                    class="grid size-7 place-items-center rounded-field text-muted transition-colors hover:bg-sand hover:text-forest cursor-pointer"
                    :title="expanded.has(s.id) ? 'Collapse quick view' : 'Expand quick view'"
                    @click="toggleExpand(s.id)"
                  >
                    <IconChevronDown
                      :size="14"
                      class="transition-transform"
                      :class="expanded.has(s.id) ? '' : '-rotate-90'"
                    />
                  </button>

                  <!-- Delete -->
                  <button
                    type="button"
                    class="grid size-7 place-items-center rounded-field text-muted transition-colors hover:bg-danger-tile hover:text-danger cursor-pointer"
                    title="Delete session"
                    @click="remove(s.id)"
                  >
                    <IconTrash2 :size="13" />
                  </button>
                </div>
              </td>
            </tr>

            <!-- Inline Quick View Drawer -->
            <tr v-if="expanded.has(s.id)" class="border-t border-line bg-cream/40">
              <td colspan="12" class="px-5 py-3.5">
                <div class="flex items-center justify-between pb-2 border-b border-line mb-3">
                  <div class="text-[11px] font-bold uppercase tracking-wider text-forest">
                    Full Account Details Summary
                  </div>
                  <button
                    type="button"
                    class="text-[11px] font-bold text-green hover:underline cursor-pointer"
                    @click="openDetail(s)"
                  >
                    Open Complete Cookie Inspector &rarr;
                  </button>
                </div>

                <div class="mb-3 flex flex-wrap items-center gap-3 rounded bg-sand/60 px-3 py-1.5 text-[11px] text-muted font-mono">
                  <span v-if="s.durationMs"><strong class="text-forest">Validation Time:</strong> ⚡ {{ s.durationMs }}ms</span>
                  <span><strong class="text-forest">HTTP Status:</strong> {{ s.httpStatus || 200 }}</span>
                  <span><strong class="text-forest">Cookies:</strong> {{ s.cookieCount }}</span>
                  <span v-if="s.folderName"><strong class="text-forest">Folder:</strong> {{ s.folderName }}</span>
                  <span v-if="s.sourceFile"><strong class="text-forest">Source:</strong> {{ s.sourceFile }}</span>
                  <span v-if="s.checkedAt"><strong class="text-forest">Checked:</strong> {{ s.checkedAt }}</span>
                </div>
                <dl class="grid grid-cols-1 gap-x-6 gap-y-2 text-[12px] sm:grid-cols-2 lg:grid-cols-4">
                  <div
                    v-for="b in getSessionBadges(s.metadata)"
                    :key="b.label"
                    class="flex flex-col rounded-card bg-panel/70 p-2 border border-line/60"
                  >
                    <dt class="text-[10px] uppercase font-bold tracking-wider text-muted">{{ b.label }}</dt>
                    <dd class="mt-0.5 font-semibold text-forest break-words">{{ b.value }}</dd>
                  </div>
                </dl>
              </td>
            </tr>
          </template>

          <tr v-if="!paged.length">
            <td colspan="7" class="px-4 py-12 text-center text-[13px] text-muted">
              {{
                pending
                  ? 'Loading validation history…'
                  : total === 0
                    ? 'No validated sessions found in SQLite database. Run a validation to see sessions here.'
                    : 'No sessions matched your search filters.'
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Pagination Footer -->
    <div class="flex flex-wrap items-center justify-between gap-3 border-t border-line p-3 sm:p-4 text-[12px] text-muted">
      <span>Showing {{ rangeStart }}–{{ rangeEnd }} of {{ total }} sessions</span>
      <div class="flex items-center gap-1.5">
        <button
          type="button"
          class="grid size-8 place-items-center rounded-field border border-line text-forest transition-colors hover:bg-sand cursor-pointer disabled:opacity-40"
          :disabled="page <= 1"
          aria-label="Previous page"
          @click="page = Math.max(1, page - 1)"
        >
          <IconChevronLeft :size="16" aria-hidden="true" />
        </button>
        <span class="px-2 font-bold text-forest">Page {{ page }} of {{ pageCount }}</span>
        <button
          type="button"
          class="grid size-8 place-items-center rounded-field border border-line text-forest transition-colors hover:bg-sand cursor-pointer disabled:opacity-40"
          :disabled="page >= pageCount"
          aria-label="Next page"
          @click="page = Math.min(pageCount, page + 1)"
        >
          <IconChevronRight :size="16" aria-hidden="true" />
        </button>
      </div>
    </div>
  </div>

    <!-- Rich Session Detail Modal -->
    <ValidatorSessionDetailModal
      :session="activeSession"
      :is-open="isDetailOpen"
      @close="isDetailOpen = false"
      @delete="remove"
    />
  </section>
</template>
