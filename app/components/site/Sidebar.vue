<script setup lang="ts">
import type { ValidatedSession } from '#shared/types/cookies'
import ProxyManagerModal from '~/components/proxy/ProxyManagerModal.vue'

/**
 * Left navigation. Rendered statically on desktop and as a slide-over drawer on
 * mobile (the layout decides which). Add a destination by adding a <NuxtLink> below.
 * `navigate` is emitted on any link click so the mobile drawer can close itself.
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

const link =
  'flex items-center gap-3 rounded-field px-3 py-2 text-[14px] font-semibold text-body transition-colors hover:bg-panel hover:text-forest'
const active = 'bg-forest text-cream hover:bg-forest hover:text-cream'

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
  <div class="flex h-full w-64 flex-col bg-sand/50">
    <div class="flex h-[68px] shrink-0 items-center border-b border-line px-5">
      <NuxtLink to="/" aria-label="CookieCheck — home" @click="emit('navigate')">
        <UiLogo />
      </NuxtLink>
    </div>

    <!-- Scrollable sidebar body -->
    <div class="flex-1 overflow-y-auto min-h-0 overscroll-contain">
      <nav class="p-3" aria-label="Primary">
      <p class="px-3 pt-2 pb-1 text-[11px] font-bold tracking-[0.12em] text-muted uppercase">Menu</p>
      <ul class="space-y-1">
        <!-- Upload -->
        <li>
          <NuxtLink to="/" :class="link" :exact-active-class="active" @click="emit('navigate')">
            <IconUpload :size="17" aria-hidden="true" />
            <span>Upload</span>
          </NuxtLink>
        </li>

        <!-- Current Validation -->
        <li>
          <NuxtLink
            to="/validate"
            :class="[link, isCurrentActive ? active : '']"
            @click="emit('navigate')"
          >
            <IconPlay :size="17" aria-hidden="true" />
            <span>Current Validation</span>
            <span
              v-if="running"
              class="ml-auto size-2 rounded-full bg-ok animate-ping"
              title="Validation running"
            />
          </NuxtLink>
        </li>

        <!-- Validation History (Database) -->
        <li>
          <NuxtLink
            to="/validate?tab=history"
            :class="[link, isHistoryActive ? active : '']"
            @click="emit('navigate')"
          >
            <IconDatabase :size="17" aria-hidden="true" />
            <span>Validation History</span>
            <span
              v-if="historyCount > 0"
              class="ml-auto rounded-full px-1.5 py-0.2 text-[10px] font-bold font-mono"
              :class="isHistoryActive ? 'bg-cream text-forest' : 'bg-sand text-forest'"
            >
              {{ historyCount }}
            </span>
          </NuxtLink>
        </li>

        <!-- Platforms -->
        <li>
          <NuxtLink to="/platforms" :class="link" :active-class="active" @click="emit('navigate')">
            <IconLayers :size="17" aria-hidden="true" />
            <span>Platforms</span>
          </NuxtLink>
        </li>
      </ul>

      <!-- Validation History Database Summary (when sessions exist) -->
      <div v-if="historyCount > 0" class="mt-4 pt-3 border-t border-line/60">
        <div class="flex items-center justify-between px-1 pb-1.5">
          <p class="text-[11px] font-bold tracking-[0.12em] text-muted uppercase">Saved Database</p>
          <NuxtLink
            to="/validate?tab=history"
            class="text-[10px] font-bold text-green hover:underline cursor-pointer"
            @click="emit('navigate')"
          >
            View →
          </NuxtLink>
        </div>

        <NuxtLink
          to="/validate?tab=history"
          class="block rounded-panel border border-line bg-panel p-2.5 shadow-[0_1px_0_rgba(22,36,30,0.04)] hover:border-green/50 transition-colors"
          @click="emit('navigate')"
        >
          <div class="flex items-center justify-between">
            <p class="text-[12px] font-bold text-forest flex items-center gap-1.5">
              <IconDatabase :size="13" class="text-green shrink-0" aria-hidden="true" />
              <span>Valid Sessions</span>
            </p>
            <span class="rounded bg-ok-tile px-1.5 py-0.5 text-[11px] font-bold font-mono text-ok">
              {{ historyCount }}
            </span>
          </div>
          <p class="mt-1 text-[10px] leading-tight text-muted">
            All accounts saved in local SQLite.
          </p>
        </NuxtLink>
      </div>
    </nav>

    <!-- Validation Concurrency / Threads Control -->
    <div class="border-t border-line p-3">
      <div class="flex items-center justify-between px-1 pb-1.5">
        <p class="text-[11px] font-bold tracking-[0.12em] text-muted uppercase">Validation Threads</p>
        <span
          v-if="running"
          class="inline-flex items-center gap-1 text-[10px] font-bold text-green uppercase"
        >
          <span class="size-1.5 rounded-full bg-green animate-ping" />
          Active
        </span>
      </div>

      <div class="rounded-panel border border-line bg-panel p-2.5 shadow-[0_1px_0_rgba(22,36,30,0.04)]">
        <div class="flex items-center justify-between">
          <label for="sidebar-concurrency" class="text-[12px] font-bold text-forest flex items-center gap-1.5">
            <IconCpu :size="14" class="text-green shrink-0" aria-hidden="true" />
            <span>Parallel Workers</span>
          </label>
          <span class="text-[11px] font-mono font-bold text-green bg-ok-tile px-1.5 py-0.5 rounded">
            {{ concurrency }}x
          </span>
        </div>

        <!-- Quick Select Buttons (10x to 50x) -->
        <div class="mt-2 grid grid-cols-5 gap-1" role="group" aria-label="Quick select thread count">
          <button
            v-for="t in [10, 20, 30, 40, 50]"
            :key="t"
            type="button"
            :disabled="running"
            class="rounded border py-1 text-center font-mono text-[11px] font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            :class="concurrency === t ? 'border-green bg-green text-white shadow-xs' : 'border-line bg-cream text-body hover:border-green/50 hover:text-forest'"
            :title="`Set ${t} parallel threads`"
            @click="concurrency = t"
          >
            {{ t }}x
          </button>
        </div>

        <!-- Interactive Range Slider (10 to 50) -->
        <div class="mt-2.5 space-y-1">
          <div class="flex items-center justify-between text-[10px] font-bold text-muted uppercase">
            <span>Range (10–50)</span>
            <span class="font-mono text-forest">{{ concurrency }} Threads</span>
          </div>
          <div class="flex items-center gap-2">
            <input
              id="sidebar-thread-slider"
              v-model.number="concurrency"
              type="range"
              min="10"
              max="50"
              step="1"
              :disabled="running"
              class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-line accent-green disabled:cursor-not-allowed disabled:opacity-50"
              title="Drag to select thread count between 10 and 50"
            />
            <input
              v-model.number="concurrency"
              type="number"
              min="10"
              max="50"
              :disabled="running"
              class="w-11 rounded border border-line bg-cream px-1 py-0.5 text-center font-mono text-[11px] font-bold text-forest focus:border-green focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              title="Type exact thread count (10 to 50)"
            />
          </div>
        </div>

        <!-- Dropdown Selector -->
        <div class="mt-2 relative">
          <select
            id="sidebar-concurrency"
            v-model.number="concurrency"
            :disabled="running"
            class="w-full appearance-none rounded-field border border-line bg-cream px-2.5 py-1.5 text-[11px] font-semibold text-forest focus:border-green focus:outline-none focus:ring-1 focus:ring-green disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer pr-7 truncate"
            title="Parallel validation threads"
          >
            <option v-for="opt in threadOptions" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </option>
          </select>
          <div class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2 text-muted">
            <IconChevronsUpDown :size="13" aria-hidden="true" />
          </div>
        </div>

        <p class="mt-1.5 text-[10px] leading-tight text-muted">
          {{ concurrency === 1 ? '1 site at a time (low CPU).' : `Runs ${concurrency} parallel browser threads simultaneously.` }}
        </p>
      </div>
    </div>

    <!-- Anti-Ban & Proxy Section -->
    <div class="border-t border-line p-3">
      <div class="flex items-center justify-between px-1 pb-1.5">
        <p class="text-[11px] font-bold tracking-[0.12em] text-muted uppercase">Anti-Ban Protection</p>
        <span class="inline-flex items-center gap-1 rounded bg-ok-tile px-1.5 py-0.5 text-[10px] font-bold text-green">
          <IconShield :size="11" aria-hidden="true" />
          Active
        </span>
      </div>

      <div class="rounded-panel border border-line bg-panel p-2.5 space-y-2">
        <!-- Adaptive Rate Limiter Info -->
        <div class="flex items-start gap-1.5 text-[11px] text-body">
          <IconGauge :size="14" class="text-green shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span class="font-bold text-forest">Domain Rate Guard</span>
            <p class="text-[10px] text-muted leading-tight mt-0.5">
              Caps each domain to max {{ maxPerDomain }} tabs + random jitter to prevent IP blocks.
            </p>
          </div>
        </div>

        <!-- Outbound Proxy Section -->
        <div class="pt-1.5 border-t border-line/60">
          <button
            type="button"
            class="flex w-full items-center justify-between text-[11px] font-bold text-forest hover:text-green transition-colors cursor-pointer"
            @click="showProxySettings = !showProxySettings"
          >
            <span class="flex items-center gap-1.5">
              <IconGlobe :size="13" class="text-muted shrink-0" aria-hidden="true" />
              <span>Outbound Proxy</span>
            </span>
            <span class="text-[10px] text-muted flex items-center gap-1">
              <span v-if="proxyUrl" class="size-1.5 rounded-full bg-green" />
              {{ showProxySettings ? 'Hide' : (proxyUrl ? 'Configured' : 'Setup') }}
              <IconChevronDown :size="12" class="transition-transform" :class="{ 'rotate-180': showProxySettings }" />
            </span>
          </button>

          <!-- Collapsible Proxy Input & Test -->
          <div v-show="showProxySettings" class="mt-2 space-y-2">
            <div>
              <label for="proxy-input" class="text-[10px] font-bold uppercase text-muted block mb-1">
                Proxy URL (HTTP / SOCKS5)
              </label>
              <input
                id="proxy-input"
                v-model="proxyUrl"
                type="text"
                :disabled="running"
                placeholder="http://user:pass@host:port"
                class="w-full rounded border border-line bg-cream px-2 py-1 font-mono text-[10px] text-forest placeholder:text-muted/60 focus:border-green focus:outline-none disabled:opacity-50"
              />
            </div>

            <!-- Test Proxy & Clear Buttons -->
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                :disabled="!proxyUrl || testingProxy || running"
                class="flex-1 rounded bg-green/10 border border-green/30 py-1 text-center font-bold text-[10px] text-green hover:bg-green hover:text-white transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                @click="testProxy"
              >
                {{ testingProxy ? 'Testing IP…' : 'Test Proxy' }}
              </button>
              <button
                v-if="proxyUrl"
                type="button"
                :disabled="running"
                class="rounded border border-line bg-cream px-2 py-1 text-[10px] font-bold text-body hover:text-bad transition-colors cursor-pointer"
                title="Clear proxy"
                @click="clearProxy"
              >
                Clear
              </button>
            </div>

            <!-- Proxy Test Result Status -->
            <div v-if="proxyTestResult" class="text-[10px] rounded p-1.5 font-mono leading-tight">
              <div v-if="proxyTestResult.ok" class="text-green bg-green/10 border border-green/20 rounded p-1.5">
                <p class="font-bold flex items-center gap-1">
                  <IconCheck :size="12" /> Connected
                </p>
                <p class="mt-0.5">Egress IP: {{ proxyTestResult.ip }}</p>
                <p class="text-muted">Ping: {{ proxyTestResult.latencyMs }}ms</p>
              </div>
              <div v-else class="text-bad bg-bad/10 border border-bad/20 rounded p-1.5">
                <p class="font-bold flex items-center gap-1">
                  <IconAlertCircle :size="12" /> Failed
                </p>
                <p class="mt-0.5 break-all">{{ proxyTestResult.error }}</p>
              </div>
            </div>
          </div>
        </div>

        <!-- Rotating Proxy Pool Section -->
        <div class="pt-2 border-t border-line/60 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold text-forest flex items-center gap-1.5">
              <IconServer :size="13" class="text-green shrink-0" aria-hidden="true" />
              <span>Proxy Pool</span>
            </span>
            <span
              v-if="poolEnabled && workingProxies.length > 0"
              class="rounded bg-ok-tile px-1.5 py-0.5 text-[9px] font-bold text-green uppercase"
            >
              {{ workingProxies.length }} Live
            </span>
            <span
              v-else-if="poolList.length > 0"
              class="rounded bg-sand px-1.5 py-0.5 text-[9px] font-bold text-muted uppercase"
            >
              {{ poolList.length }} Loaded
            </span>
            <span v-else class="text-[10px] text-muted">
              Direct
            </span>
          </div>

          <p class="text-[10px] text-muted leading-tight">
            {{ poolEnabled && workingProxies.length > 0
              ? `Rotating requests across ${workingProxies.length} verified working proxies.`
              : 'Import a .txt list of proxies to rotate across parallel validation threads.'
            }}
          </p>

          <button
            type="button"
            class="w-full flex items-center justify-center gap-1.5 rounded-field border border-green/40 bg-green/10 py-1.5 text-center text-[11px] font-bold text-green hover:bg-green hover:text-white transition-all cursor-pointer"
            @click="showProxyModal = true"
          >
            <IconSliders :size="13" />
            <span>Manage Proxy Pool</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Proxy Pool Manager Modal -->
    <Teleport to="body">
      <ProxyManagerModal
        v-if="showProxyModal"
        @close="showProxyModal = false"
      />
    </Teleport>

    <!-- License & Token Option -->
    <div class="border-t border-line p-3">
      <div class="flex items-center justify-between px-2 pb-1.5">
        <p class="text-[11px] font-bold tracking-[0.12em] text-muted uppercase">License &amp; Token</p>
        <button
          type="button"
          class="text-[10px] font-bold text-green hover:underline cursor-pointer"
          @click="showLicenseModal = true"
        >
          Manage
        </button>
      </div>
      <div
        class="rounded-panel border bg-panel p-2.5 transition-all cursor-pointer hover:border-green/50"
        :class="isLicensed ? 'border-line' : 'border-gold/40 bg-gold/5'"
        @click="showLicenseModal = true"
      >
        <div class="flex items-center justify-between">
          <p class="text-[12px] font-bold text-forest flex items-center gap-1.5">
            <IconKey :size="13" :class="isLicensed ? 'text-green' : 'text-gold'" />
            <span class="font-mono text-[11px]">{{ isLicensed ? displayToken : 'Enter Token' }}</span>
          </p>
          <span
            class="rounded-full px-1.5 py-0.2 text-[9px] font-extrabold uppercase"
            :class="isLicensed ? 'bg-green/10 text-green border border-green/30' : 'bg-gold/15 text-gold border border-gold/30'"
          >
            {{ isLicensed ? (remainingFormatted || 'Active') : 'Inactive' }}
          </span>
        </div>
        <p class="mt-1 text-[10px] text-muted truncate">
          {{ isLicensed ? `${licenseData?.clientName || 'Client'} · Click to manage` : 'Click to enter license key' }}
        </p>
      </div>
    </div>

    <!-- Local Processing Engine Info -->
    <div class="border-t border-line p-3">
      <p class="px-2 pb-1.5 text-[11px] font-bold tracking-[0.12em] text-muted uppercase">Engine Status</p>
      <div class="rounded-panel border border-line bg-panel p-2.5">
        <p class="text-[12px] font-bold text-forest flex items-center gap-1.5">
          <IconShieldCheck :size="14" class="text-green shrink-0" aria-hidden="true" />
          100% Offline &amp; Local
        </p>
        <span class="mt-1 block text-[11px] leading-relaxed text-muted">
          Cookies are parsed locally. No analytics or credentials leave this machine.
        </span>
      </div>
    </div>

    <div class="border-t border-line p-3 text-[11px] leading-relaxed text-muted">
      <p class="flex items-start gap-1.5">
        <IconLock :size="12" class="mt-0.5 shrink-0 text-green" aria-hidden="true" />
        Raw cookie values are never uploaded or stored.
      </p>
    </div>
    </div>
  </div>
</template>
