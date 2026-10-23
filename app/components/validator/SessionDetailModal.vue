<script setup lang="ts">
import type { ValidatedSession } from '#shared/types/cookies'
import countryListRaw from '../../../list.md?raw'

const props = defineProps<{
  session: ValidatedSession | null
  isOpen: boolean
}>()

const emit = defineEmits<{
  close: []
  delete: [id: string]
}>()

type CountryEntry = { code: string; name: string }
const countryNames = new Map(
  (JSON.parse(countryListRaw) as CountryEntry[]).map(({ code, name }) => [
    code.toUpperCase(),
    name.replace(/\s*\(\+[^)]*\)$/, ''),
  ]),
)

const activeTab = ref<'details' | 'cookies' | 'raw'>('details')
const copied = ref(false)
const copiedJson = ref(false)
const detailedCookies = ref<any[]>([])
const loadingCookies = ref(false)

// Watch session to fetch detailed cookies if not in session object
watch(
  () => props.session,
  async (sess) => {
    if (!sess) {
      detailedCookies.value = []
      return
    }
    copied.value = false
    copiedJson.value = false
    activeTab.value = 'details'

    // If session doesn't have detailed cookies, fetch from /api/sessions/:id
    try {
      loadingCookies.value = true
      const res = await $fetch<{ session: ValidatedSession; cookies: any[] }>(`/api/sessions/${sess.id}`)
      if (res?.cookies) {
        detailedCookies.value = res.cookies
      }
      if (res?.session?.rawCookiesNetscape && !sess.rawCookiesNetscape) {
        sess.rawCookiesNetscape = res.session.rawCookiesNetscape
      }
    } catch {
      // Fallback
    } finally {
      loadingCookies.value = false
    }
  },
  { immediate: true },
)

function countryName(v: unknown): string | null {
  if (typeof v !== 'string' || !/^[A-Za-z]{2}$/.test(v.trim())) return null
  const code = v.trim().toUpperCase()
  return countryNames.get(code) ?? null
}

function label(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function display(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (v === null || v === undefined) return '—'
  if (typeof v === 'number') return v.toLocaleString('en-US')
  if (Array.isArray(v)) return v.map((item) => display(item)).join(', ')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function isUrl(v: unknown): v is string {
  return typeof v === 'string' && /^https?:\/\//.test(v)
}

const HIDDEN_FIELDS = new Set(['title', 'siteName', 'description', 'url', '__error'])

const validMetadataEntries = computed(() => {
  if (!props.session?.metadata) return []
  return Object.entries(props.session.metadata).filter(
    ([k, v]) => !HIDDEN_FIELDS.has(k) && !k.startsWith('__') && v !== null && v !== undefined && v !== '' && v !== 'N/A',
  )
})

const accountIdentifier = computed(() => {
  if (!props.session) return { title: '', subtitle: null }
  const m = props.session.metadata ?? {}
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
  return { title: props.session.site, subtitle: props.session.id.slice(0, 8) }
})

const rawNetscapeString = computed(() => {
  if (props.session?.rawCookiesNetscape) {
    return props.session.rawCookiesNetscape
  }
  if (detailedCookies.value.length > 0) {
    return detailedCookies.value
      .map((c) => `${c.domain}\tTRUE\t${c.path || '/'}\tTRUE\t${c.expires_at || '0'}\t${c.name}\t${c.value || '[session_cookie]'}`)
      .join('\n')
  }
  return '# No raw cookies stored for this session.'
})

async function copyCookies() {
  if (!import.meta.client) return
  try {
    await navigator.clipboard.writeText(rawNetscapeString.value)
    copied.value = true
    setTimeout(() => (copied.value = false), 2500)
  } catch {}
}

async function copyJsonMetadata() {
  if (!import.meta.client || !props.session) return
  try {
    await navigator.clipboard.writeText(JSON.stringify(props.session.metadata ?? {}, null, 2))
    copiedJson.value = true
    setTimeout(() => (copiedJson.value = false), 2500)
  } catch {}
}

function downloadTxt() {
  if (!import.meta.client || !props.session) return
  const filename = `${props.session.platform || props.session.site}_${accountIdentifier.value.title || 'session'}.txt`
  const blob = new Blob([rawNetscapeString.value], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.replace(/[^a-zA-Z0-9._-]/g, '_')
  a.click()
  URL.revokeObjectURL(url)
}

function formatRelativeTime(dateStr: string): string {
  try {
    const d = new Date(dateStr)
    const diff = (Date.now() - d.getTime()) / 1000
    if (diff < 60) return 'just now'
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return dateStr
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.isOpen) {
    emit('close')
  }
}

onMounted(() => {
  if (import.meta.client) {
    window.addEventListener('keydown', onKeydown)
  }
})

onUnmounted(() => {
  if (import.meta.client) {
    window.removeEventListener('keydown', onKeydown)
  }
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen && session"
      class="overlay-in fixed inset-0 z-50 flex items-center justify-center bg-scrim/70 p-3 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-modal-title"
      @click.self="emit('close')"
    >
      <div
        class="panel-in flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-panel border border-line bg-panel shadow-2xl text-left transition-all"
      >
        <!-- Modal Header -->
        <div class="flex items-start justify-between border-b border-line bg-cream/70 px-5 py-4">
          <div class="flex items-start gap-3">
            <div class="grid size-10 shrink-0 place-items-center rounded-card bg-sand border border-line text-forest font-bold shadow-xs">
              <span class="text-[12px] uppercase tracking-wider">{{ (session.platform || session.site).slice(0, 2) }}</span>
            </div>
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="rounded-cell bg-forest px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide text-cream uppercase shadow-xs"
                >
                  {{ session.platform || 'generic' }}
                </span>
                <span class="text-[13px] text-muted font-medium">· {{ session.site }}</span>
                <span class="inline-flex items-center gap-1 rounded-cell bg-ok-tile px-2 py-0.5 text-[11px] font-bold text-green">
                  <IconShieldCheck :size="12" /> Verified Valid
                </span>
              </div>
              <h2 id="session-modal-title" class="mt-1 text-[17px] font-bold text-forest break-all">
                {{ accountIdentifier.title }}
              </h2>
              <p v-if="accountIdentifier.subtitle" class="text-[12px] text-muted font-mono">
                {{ accountIdentifier.subtitle }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="rounded-field border border-line bg-cream p-1.5 text-muted transition-colors hover:bg-sand hover:text-forest cursor-pointer"
              aria-label="Close modal"
              @click="emit('close')"
            >
              <IconX :size="16" aria-hidden="true" />
            </button>
          </div>
        </div>

        <!-- Navigation Tabs -->
        <div class="flex items-center gap-2 border-b border-line bg-cream/30 px-5 pt-2 text-[12px] font-bold">
          <button
            type="button"
            class="flex items-center gap-1.5 border-b-2 px-3 py-2 transition-colors cursor-pointer"
            :class="activeTab === 'details' ? 'border-green text-green font-bold' : 'border-transparent text-muted hover:text-forest'"
            @click="activeTab = 'details'"
          >
            <IconUser :size="14" />
            <span>Account Details ({{ validMetadataEntries.length }})</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 border-b-2 px-3 py-2 transition-colors cursor-pointer"
            :class="activeTab === 'cookies' ? 'border-green text-green font-bold' : 'border-transparent text-muted hover:text-forest'"
            @click="activeTab = 'cookies'"
          >
            <IconCookie :size="14" />
            <span>Cookies ({{ session.cookieCount }})</span>
          </button>
          <button
            type="button"
            class="flex items-center gap-1.5 border-b-2 px-3 py-2 transition-colors cursor-pointer"
            :class="activeTab === 'raw' ? 'border-green text-green font-bold' : 'border-transparent text-muted hover:text-forest'"
            @click="activeTab = 'raw'"
          >
            <IconFileText :size="14" />
            <span>Raw Netscape &amp; Audit</span>
          </button>
        </div>

        <!-- Modal Body Content -->
        <div class="flex-1 overflow-y-auto p-5 space-y-4">
          <!-- TAB 1: Valid Account Details -->
          <div v-if="activeTab === 'details'" class="space-y-4">
            <div class="flex items-center justify-between">
              <h3 class="text-[13px] font-bold text-forest uppercase tracking-wider">
                Extracted Verified Attributes
              </h3>
              <button
                type="button"
                class="inline-flex items-center gap-1 text-[11px] font-semibold text-green hover:underline cursor-pointer"
                @click="copyJsonMetadata"
              >
                <IconCopy :size="12" />
                <span>{{ copiedJson ? 'Copied JSON!' : 'Copy Metadata JSON' }}</span>
              </button>
            </div>

            <!-- Empty State if no metadata -->
            <div v-if="!validMetadataEntries.length" class="rounded-panel border border-dashed border-line p-8 text-center text-muted">
              <IconUser :size="24" class="mx-auto mb-2 opacity-50" />
              <p class="text-[13px]">No specific profile metadata extracted for this session.</p>
              <p class="text-[12px] mt-1">Cookies were verified and authenticated successfully on {{ session.site }}.</p>
            </div>

            <!-- Grid of Valid Details (Zero empty dashes!) -->
            <div v-else class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <div
                v-for="[k, v] in validMetadataEntries"
                :key="k"
                class="rounded-card border border-line bg-cream/50 p-3 shadow-2xs hover:border-green/40 transition-colors"
              >
                <div class="text-[11px] font-bold tracking-wider text-muted uppercase">
                  {{ label(k) }}
                </div>
                <div class="mt-1 text-[14px] font-semibold text-forest break-words">
                  <a
                    v-if="isUrl(v)"
                    :href="String(v)"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 text-green underline underline-offset-2"
                  >
                    <span>Visit Link</span>
                    <IconExternalLink :size="12" />
                  </a>
                  <span v-else-if="k === 'country'">
                    {{ v }} <span v-if="countryName(v)" class="text-[12px] font-normal text-muted">({{ countryName(v) }})</span>
                  </span>
                  <span v-else>
                    {{ display(v) }}
                  </span>
                </div>
              </div>
            </div>

            <!-- Session Metadata Specs -->
            <div class="mt-4 rounded-panel border border-line bg-sand/30 p-3.5 text-[12px] text-muted space-y-2">
              <div class="font-bold text-forest text-[11px] uppercase tracking-wider">Verification Context &amp; Performance</div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div><span class="font-semibold text-body">Validation URL:</span> {{ session.validationUrl }}</div>
                <div v-if="session.finalUrl"><span class="font-semibold text-body">Landing URL:</span> {{ session.finalUrl }}</div>
                <div><span class="font-semibold text-body">Checked Time:</span> {{ formatRelativeTime(session.checkedAt) }} ({{ session.checkedAt }})</div>
                <div v-if="session.durationMs != null">
                  <span class="font-semibold text-body">Run Duration:</span>
                  <span class="font-mono font-bold text-forest ml-1">⚡ {{ session.durationMs < 1000 ? `${session.durationMs}ms` : `${(session.durationMs / 1000).toFixed(2)}s` }}</span>
                  <span class="text-[11px] text-muted ml-1">({{ session.durationMs < 500 ? 'Fast API check' : 'Browser validation' }})</span>
                </div>
                <div><span class="font-semibold text-body">HTTP Status:</span> <span class="font-mono font-bold text-forest">{{ session.httpStatus || 200 }}</span></div>
                <div v-if="session.folderName"><span class="font-semibold text-body">Batch Folder:</span> {{ session.folderName }}</div>
                <div v-if="session.sourceFile"><span class="font-semibold text-body">Source File:</span> {{ session.sourceFile }}</div>
                <div><span class="font-semibold text-body">Total Cookies:</span> {{ session.cookieCount }}</div>
                <div v-if="session.earliestExpiry"><span class="font-semibold text-body">Earliest Expiry:</span> {{ session.earliestExpiry }}</div>
              </div>
            </div>
          </div>

          <!-- TAB 2: Cookies Inspector -->
          <div v-else-if="activeTab === 'cookies'" class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-[13px] font-bold text-forest uppercase tracking-wider">
                  Session Cookie Tokens ({{ session.cookieCount }})
                </h3>
                <p class="text-[12px] text-muted">Authentication cookies loaded and scoped for {{ session.site }}.</p>
              </div>

              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-field bg-green px-3 py-1.5 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer"
                  @click="copyCookies"
                >
                  <IconCheck v-if="copied" :size="13" />
                  <IconCopy v-else :size="13" />
                  <span>{{ copied ? 'Copied to Clipboard!' : 'Copy Netscape Cookies' }}</span>
                </button>
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-1.5 text-[12px] font-bold text-forest hover:bg-sand transition-colors cursor-pointer"
                  @click="downloadTxt"
                >
                  <IconDownload :size="13" />
                  <span>Download .txt</span>
                </button>
              </div>
            </div>

            <!-- Detailed Cookies Table -->
            <div v-if="detailedCookies.length" class="overflow-x-auto rounded-card border border-line">
              <table class="w-full text-left text-[12px]">
                <thead class="bg-sand/70 text-[11px] font-bold text-muted uppercase tracking-wider">
                  <tr>
                    <th class="px-3 py-2">Cookie Name</th>
                    <th class="px-3 py-2">Domain</th>
                    <th class="px-3 py-2">Path</th>
                    <th class="px-3 py-2">Status</th>
                    <th class="px-3 py-2">Expires</th>
                  </tr>
                </thead>
                <tbody class="rows-resolve divide-y divide-line">
                  <tr v-for="c in detailedCookies" :key="c.name" class="hover:bg-sand/20">
                    <td class="px-3 py-2 font-mono font-bold text-forest">{{ c.name }}</td>
                    <td class="px-3 py-2 font-mono text-muted text-[11px]">{{ c.domain }}</td>
                    <td class="px-3 py-2 font-mono text-muted text-[11px]">{{ c.path || '/' }}</td>
                    <td class="px-3 py-2">
                      <span
                        class="rounded px-1.5 py-0.5 text-[11px] font-bold"
                        :class="c.local_status === 'NOT_EXPIRED' ? 'bg-ok-tile text-green' : 'bg-sand text-muted'"
                      >
                        {{ c.local_status }}
                      </span>
                    </td>
                    <td class="px-3 py-2 text-muted text-[11px]">
                      {{ c.expires_at ? formatRelativeTime(c.expires_at) : 'Session' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Fallback if only raw Netscape string exists -->
            <div v-else class="rounded-panel border border-line bg-panel p-4">
              <div class="flex items-center justify-between mb-2">
                <span class="text-[11px] font-bold text-forest uppercase">Netscape Cookie String</span>
                <span class="text-[11px] text-muted">{{ session.cookieCount }} cookies</span>
              </div>
              <pre class="max-h-72 overflow-auto rounded-card border border-line bg-sand-deep p-3 text-[12px] font-mono text-forest leading-relaxed select-all">{{ rawNetscapeString }}</pre>
            </div>
          </div>

          <!-- TAB 3: Raw Netscape & Technical Audit -->
          <div v-else-if="activeTab === 'raw'" class="space-y-4">
            <div class="flex items-center justify-between">
              <div>
                <h3 class="text-[13px] font-bold text-forest uppercase tracking-wider">
                  Raw Netscape Cookies
                </h3>
                <p class="text-[12px] text-muted">Direct format used by curl, Puppeteer, and competitor checkers.</p>
              </div>
              <button
                type="button"
                class="inline-flex items-center gap-1.5 rounded-field bg-green px-3 py-1.5 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer"
                @click="copyCookies"
              >
                <IconCheck v-if="copied" :size="13" />
                <IconCopy v-else :size="13" />
                <span>{{ copied ? 'Copied!' : 'Copy String' }}</span>
              </button>
            </div>

            <pre class="max-h-80 overflow-auto rounded-card border border-line bg-sand-deep p-3.5 text-[12px] font-mono text-forest leading-relaxed select-all whitespace-pre">{{ rawNetscapeString }}</pre>

            <div class="rounded-panel border border-line bg-sand/30 p-3 text-[11px] text-muted font-mono space-y-1">
              <div><span class="text-forest font-bold">Session ID:</span> {{ session.id }}</div>
              <div v-if="session.durationMs != null"><span class="text-forest font-bold">Validation Duration:</span> ⚡ {{ session.durationMs }}ms</div>
              <div><span class="text-forest font-bold">HTTP Status:</span> {{ session.httpStatus || 200 }}</div>
              <div><span class="text-forest font-bold">Checked At:</span> {{ session.checkedAt }}</div>
              <div><span class="text-forest font-bold">Created At:</span> {{ session.createdAt }}</div>
            </div>
          </div>
        </div>

        <!-- Modal Footer Actions -->
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-cream/70 px-5 py-3.5">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 rounded-field border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] font-bold text-danger hover:bg-danger hover:text-cream transition-colors cursor-pointer"
            @click="emit('delete', session.id); emit('close')"
          >
            <IconTrash2 :size="14" />
            <span>Delete Session</span>
          </button>

          <div class="flex items-center gap-2">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-field bg-green px-4 py-2 text-[12px] font-bold text-cream hover:bg-green/90 transition-colors cursor-pointer shadow-xs"
              @click="copyCookies"
            >
              <IconCheck v-if="copied" :size="14" />
              <IconCopy v-else :size="14" />
              <span>{{ copied ? 'Copied Cookies!' : 'Copy All Cookies' }}</span>
            </button>
            <button
              type="button"
              class="rounded-field border border-line bg-cream px-4 py-2 text-[12px] font-bold text-forest hover:bg-sand transition-colors cursor-pointer"
              @click="emit('close')"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
