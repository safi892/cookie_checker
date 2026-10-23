<script setup lang="ts">
import type { ValidatedSession } from '#shared/types/cookies'
import ProxyManagerModal from '~/components/proxy/ProxyManagerModal.vue'

/**
 * The rail: the app's one committed colour field, and everything an operator tunes
 * before a run — destinations, parallel workers, the rate guard, the proxy pool, the
 * licence and the engine. Static on desktop, a slide-over drawer on mobile (the
 * layout decides which).
 *
 * Inside the rail there are no cards: blocks are separated by rules and their
 * controls sit in recessed wells, the way a real operations panel is built.
 */
const emit = defineEmits<{ navigate: [] }>()

const route = useRoute()
const { concurrency, running, validCount, proxyUrl, maxPerDomain } = useCookieValidation()
const {
  poolEnabled,
  workingProxies,
  proxies: poolList,
  workingOnly: poolWorkingOnly,
} = useProxyPool()

const {
  isLicensed,
  licenseData,
  displayToken,
  remainingFormatted,
  showLicenseModal,
} = useLicense()

const showProxyModal = ref(false)
const showProxySettings = ref(false)
const testingProxy = ref(false)
const proxyTestResult = ref<{ ok: boolean; ip?: string; latencyMs?: number; error?: string } | null>(null)

async function testProxy() {
  if (!proxyUrl.value) return
  testingProxy.value = true
  proxyTestResult.value = null
  try {
    const res = await $fetch<{ ok: boolean; ip?: string; latencyMs?: number; error?: string }>('/api/validation/test-proxy', {
      method: 'POST',
      body: { proxyUrl: proxyUrl.value },
    })
    proxyTestResult.value = res
  } catch (err: any) {
    proxyTestResult.value = {
      ok: false,
      error: err?.data?.statusMessage || err.message || 'Proxy test failed',
    }
  } finally {
    testingProxy.value = false
  }
}

function clearProxy() {
  proxyUrl.value = ''
  proxyTestResult.value = null
}

const { data: savedSessions, refresh: refreshSessions } = await useFetch<ValidatedSession[]>('/api/sessions', {
  default: () => [],
})
const historyCount = computed(() => savedSessions.value?.length || 0)

watch(validCount, () => {
  refreshSessions()
})

/** One destination row. The lamp is the active marker; the label always reads. */
const link =
  'group flex items-center gap-3 rounded-field px-3 py-2 text-[13px] font-semibold text-rail-ink transition-colors hover:bg-rail-2'
const active = 'bg-rail-2 text-sign'

const isCurrentActive = computed(() => route.path === '/validate' && route.query.tab !== 'history')
const isHistoryActive = computed(() => (route.path === '/validate' && route.query.tab === 'history') || route.path === '/history')

const threadOptions = [
  { value: 20, label: '20 Parallel (Default - Fast)' },
  { value: 10, label: '10 Parallel (Standard)' },
  { value: 15, label: '15 Parallel (Speedy)' },
  { value: 25, label: '25 Parallel (High Speed)' },
  { value: 30, label: '30 Parallel (Turbo)' },
  { value: 40, label: '40 Parallel (Extreme)' },
  { value: 50, label: '50 Parallel (Max Capacity)' },
]
</script>

<template>
  <div class="flex h-full w-64 flex-col bg-rail text-rail-ink">
    <div class="flex h-[64px] shrink-0 items-center border-b border-rail-line px-5">
      <NuxtLink to="/" aria-label="CookieCheck — home" @click="emit('navigate')">
        <UiLogo />
      </NuxtLink>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <!-- Destinations -->
      <nav class="px-3 py-4" aria-label="Primary">
        <p class="sign-label px-3 pb-2 text-rail-quiet">Destinations</p>
        <ul class="space-y-1">
          <li>
            <NuxtLink to="/" :class="link" :exact-active-class="active" @click="emit('navigate')">
              <IconUpload :size="16" aria-hidden="true" />
              <span>Upload</span>
            </NuxtLink>
          </li>

          <li>
            <NuxtLink to="/validate" :class="[link, isCurrentActive ? active : '']" @click="emit('navigate')">
              <IconPlay :size="16" aria-hidden="true" />
              <span>Current Validation</span>
              <span
                v-if="running"
                class="lamp ml-auto size-2"
                :class="isCurrentActive ? 'lamp-ok' : 'lamp-ok animate-pulse'"
                title="Validation running"
              />
            </NuxtLink>
          </li>

          <li>
            <NuxtLink
              to="/validate?tab=history"
              :class="[link, isHistoryActive ? active : '']"
              @click="emit('navigate')"
            >
              <IconDatabase :size="16" aria-hidden="true" />
              <span>Validation History</span>
              <span
                v-if="historyCount > 0"
                class="sign-digits ml-auto rounded-cell px-1.5 text-[11px] font-bold"
                :class="isHistoryActive ? 'bg-sign text-sign-ink' : 'bg-rail-2 text-rail-quiet'"
              >
                {{ historyCount }}
              </span>
            </NuxtLink>
          </li>

          <li>
            <NuxtLink to="/platforms" :class="link" :active-class="active" @click="emit('navigate')">
              <IconLayers :size="16" aria-hidden="true" />
              <span>Platforms</span>
            </NuxtLink>
          </li>
        </ul>

        <!-- Saved database summary -->
        <div v-if="historyCount > 0" class="mt-4 border-t border-rail-line pt-4">
          <p class="sign-label px-3 pb-2 text-rail-quiet">Saved database</p>
          <NuxtLink
            to="/validate?tab=history"
            class="flex items-center justify-between rounded-field bg-rail-2 px-3 py-2 transition-colors hover:bg-rail-2/80"
            @click="emit('navigate')"
          >
            <span class="text-[12px] font-semibold text-rail-ink">Valid sessions</span>
            <span class="sign-digits text-[12px] font-bold text-sign">{{ historyCount }}</span>
          </NuxtLink>
          <p class="mt-2 px-3 text-[12px] leading-snug text-rail-quiet">
            Browser-verified accounts stored in the local SQLite database.
          </p>
        </div>
      </nav>

      <!-- Throughput -->
      <section class="border-t border-rail-line px-3 py-4">
        <div class="flex items-center justify-between px-3 pb-2">
          <p class="sign-label text-rail-quiet">Parallel workers</p>
          <span v-if="running" class="sign-label !text-sign">Running</span>
        </div>

        <div class="rounded-field bg-rail-2 p-3">
          <div class="flex items-baseline justify-between">
            <label for="sidebar-concurrency" class="text-[12px] font-semibold">Simultaneous sites</label>
            <span class="sign-digits text-[16px] font-bold text-sign">{{ concurrency }}x</span>
          </div>

          <div class="mt-3 grid grid-cols-5 gap-1" role="group" aria-label="Quick select thread count">
            <button
              v-for="t in [10, 20, 30, 40, 50]"
              :key="t"
              type="button"
              :disabled="running"
              class="sign-digits cursor-pointer rounded-cell border py-1 text-center text-[11px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50"
              :class="
                concurrency === t
                  ? 'border-sign bg-sign text-sign-ink'
                  : 'border-rail-line text-rail-quiet hover:border-rail-quiet hover:text-rail-ink'
              "
              :title="`Set ${t} parallel threads`"
              @click="concurrency = t"
            >
              {{ t }}x
            </button>
          </div>

          <div class="mt-3 space-y-1.5">
            <input
              id="sidebar-thread-slider"
              v-model.number="concurrency"
              type="range"
              min="10"
              max="50"
              step="1"
              :disabled="running"
              class="h-1.5 w-full cursor-pointer appearance-none rounded-cell bg-rail-line accent-sign disabled:cursor-not-allowed disabled:opacity-50"
              title="Drag to select thread count between 10 and 50"
            />
            <div class="relative">
              <select
                id="sidebar-concurrency"
                v-model.number="concurrency"
                :disabled="running"
                class="w-full cursor-pointer appearance-none truncate rounded-cell border border-rail-line bg-rail py-1.5 pr-7 pl-2.5 text-[11px] font-semibold text-rail-ink focus:border-sign focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                title="Parallel validation threads"
              >
                <option v-for="opt in threadOptions" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
              <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2 text-rail-quiet">
                <IconChevronsUpDown :size="13" aria-hidden="true" />
              </div>
            </div>
          </div>

          <p class="mt-2 text-[12px] leading-snug text-rail-quiet">
            {{ concurrency === 1 ? 'One site at a time (low CPU).' : `Tests ${concurrency} sites simultaneously. Browser-heavy sites queue so RAM stays free.` }}
          </p>
        </div>
      </section>

      <!-- Protection -->
      <section class="border-t border-rail-line px-3 py-4">
        <p class="sign-label px-3 pb-2 text-rail-quiet">Protection</p>

        <div class="space-y-3 rounded-field bg-rail-2 p-3">
          <div class="flex items-start gap-2">
            <IconGauge :size="14" class="mt-0.5 shrink-0 text-sign" aria-hidden="true" />
            <div>
              <span class="text-[12px] font-semibold">Domain rate guard</span>
              <p class="mt-0.5 text-[12px] leading-snug text-rail-quiet">
                Caps each domain at {{ maxPerDomain }} tabs plus random jitter, so an IP is not blocked.
              </p>
            </div>
          </div>

          <div class="border-t border-rail-line pt-3">
            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-between text-[12px] font-semibold transition-colors hover:text-sign"
              @click="showProxySettings = !showProxySettings"
            >
              <span class="flex items-center gap-2">
                <IconGlobe :size="13" class="shrink-0 text-rail-quiet" aria-hidden="true" />
                <span>Outbound proxy</span>
              </span>
              <span class="flex items-center gap-1.5 text-[11px] text-rail-quiet">
                <span v-if="proxyUrl" class="lamp lamp-ok size-1.5" />
                {{ showProxySettings ? 'Hide' : proxyUrl ? 'Configured' : 'Setup' }}
                <IconChevronDown :size="12" class="transition-transform" :class="{ 'rotate-180': showProxySettings }" />
              </span>
            </button>

            <div v-show="showProxySettings" class="mt-3 space-y-2">
              <label for="proxy-input" class="sign-label block text-rail-quiet">Proxy URL (HTTP / SOCKS5)</label>
              <input
                id="proxy-input"
                v-model="proxyUrl"
                type="text"
                :disabled="running"
                placeholder="http://user:pass@host:port"
                class="w-full rounded-cell border border-rail-line bg-rail px-2 py-1.5 font-mono text-[11px] text-rail-ink placeholder:text-rail-quiet/70 focus:border-sign focus:outline-none disabled:opacity-50"
              />

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  :disabled="!proxyUrl || testingProxy || running"
                  class="flex-1 cursor-pointer rounded-cell border border-sign/50 bg-sign/10 py-1 text-center text-[11px] font-bold text-sign transition-colors hover:bg-sign hover:text-sign-ink disabled:cursor-not-allowed disabled:opacity-50"
                  @click="testProxy"
                >
                  {{ testingProxy ? 'Testing IP…' : 'Test proxy' }}
                </button>
                <button
                  v-if="proxyUrl"
                  type="button"
                  :disabled="running"
                  class="cursor-pointer rounded-cell border border-rail-line px-2 py-1 text-[11px] font-bold text-rail-quiet transition-colors hover:text-rail-ink"
                  title="Clear proxy"
                  @click="clearProxy"
                >
                  Clear
                </button>
              </div>

              <div v-if="proxyTestResult" class="rounded-cell border border-rail-line p-2 font-mono text-[12px] leading-snug">
                <template v-if="proxyTestResult.ok">
                  <p class="flex items-center gap-1 font-bold text-ok">
                    <IconCheck :size="12" /> Connected
                  </p>
                  <p class="mt-0.5">Egress IP: {{ proxyTestResult.ip }}</p>
                  <p class="text-rail-quiet">Ping: {{ proxyTestResult.latencyMs }}ms</p>
                </template>
                <template v-else>
                  <p class="flex items-center gap-1 font-bold text-danger">
                    <IconAlertCircle :size="12" /> Failed
                  </p>
                  <p class="mt-0.5 break-all text-rail-quiet">{{ proxyTestResult.error }}</p>
                </template>
              </div>
            </div>
          </div>

          <div class="space-y-2 border-t border-rail-line pt-3">
            <div class="flex items-center justify-between">
              <span class="flex items-center gap-2 text-[12px] font-semibold">
                <IconServer :size="13" class="shrink-0 text-rail-quiet" aria-hidden="true" />
                <span>Proxy pool</span>
              </span>
              <span v-if="poolEnabled && workingProxies.length > 0" class="sign-digits text-[11px] font-bold text-ok">
                {{ workingProxies.length }} live
              </span>
              <span v-else-if="poolList.length > 0" class="sign-digits text-[11px] font-bold text-rail-quiet">
                {{ poolList.length }} loaded
              </span>
              <span v-else class="sign-digits text-[11px] text-rail-quiet">Direct</span>
            </div>

            <p class="text-[12px] leading-snug text-rail-quiet">
              {{
                poolEnabled && workingProxies.length > 0
                  ? `Rotating across ${workingProxies.length} verified proxies.`
                  : 'Import a .txt list of proxies to rotate across the parallel threads.'
              }}
            </p>

            <button
              type="button"
              class="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-cell border border-rail-line py-1.5 text-[11px] font-bold transition-colors hover:border-sign hover:text-sign"
              @click="showProxyModal = true"
            >
              <IconSliders :size="13" />
              <span>Manage proxy pool</span>
            </button>
          </div>
        </div>
      </section>

      <!-- Licence -->
      <section class="border-t border-rail-line px-3 py-4">
        <div class="flex items-center justify-between px-3 pb-2">
          <p class="sign-label text-rail-quiet">Licence</p>
          <button
            type="button"
            class="cursor-pointer text-[11px] font-bold text-sign hover:underline"
            @click="showLicenseModal = true"
          >
            Manage
          </button>
        </div>

        <button
          type="button"
          class="flex w-full cursor-pointer items-center justify-between rounded-field bg-rail-2 px-3 py-2 text-left transition-colors hover:bg-rail-2/80"
          @click="showLicenseModal = true"
        >
          <span class="min-w-0">
            <span class="sign-digits block truncate text-[11px] font-semibold">
              {{ isLicensed ? displayToken : 'Enter token' }}
            </span>
            <span class="mt-0.5 block truncate text-[11px] text-rail-quiet">
              {{ isLicensed ? `${licenseData?.clientName || 'Client'} · managed on this machine` : 'Click to enter a licence key' }}
            </span>
          </span>
          <span class="flex shrink-0 items-center gap-1.5">
            <span class="lamp size-2" :class="isLicensed ? 'lamp-ok' : 'lamp-warn'" />
            <span class="sign-digits text-[11px] font-bold" :class="isLicensed ? 'text-sign' : 'text-rail-quiet'">
              {{ isLicensed ? remainingFormatted || 'Active' : 'Inactive' }}
            </span>
          </span>
        </button>
      </section>

      <!-- Engine -->
      <section class="border-t border-rail-line px-3 py-4">
        <p class="sign-label px-3 pb-2 text-rail-quiet">Engine</p>
        <div class="rounded-field bg-rail-2 px-3 py-2.5">
          <p class="flex items-center gap-2 text-[12px] font-semibold">
            <IconShieldCheck :size="14" class="shrink-0 text-sign" aria-hidden="true" />
            Local parsing, offline
          </p>
          <p class="mt-1 text-[12px] leading-relaxed text-rail-quiet">
            Cookie files are parsed on this machine. Raw cookie values are never uploaded or stored.
          </p>
        </div>
      </section>
    </div>

    <Teleport to="body">
      <ProxyManagerModal v-if="showProxyModal" @close="showProxyModal = false" />
    </Teleport>
  </div>
</template>
