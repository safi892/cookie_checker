<script setup lang="ts">
import ProxyManagerModal from '~/components/proxy/ProxyManagerModal.vue'
import { apiFetch, waitForBackendReady, getBackendStatus } from '~/utils/api'

const {
  files,
  issues,
  analyzing,
  addCookieTextFiles,
  reset,
  cleanNoise,
  removedNoiseCount,
  progressPercent,
  progressText,
  checkedAt,
} = useCookieAnalysis()
const { clearCurrentRun, running: validating, startJob, validate, concurrency, proxyUrl, maxPerDomain } = useCookieValidation()
const { activeProxyUrls, poolEnabled } = useProxyPool()

const isTauri = ref(false)
const showProxyModal = ref(false)
const showProxyWarningDialog = ref(false)
const folderError = ref('')
const pendingScanPath = ref('')
const dontShowProxyWarningAgain = ref(false)

const hasActiveProxy = computed(() => {
  return (poolEnabled.value && activeProxyUrls.value.length > 0) || Boolean(proxyUrl.value?.trim())
})

const proxyStatusSummary = computed(() => {
  if (poolEnabled.value && activeProxyUrls.value.length > 0) {
    return `${activeProxyUrls.value.length} rotating proxies active`
  }
  if (proxyUrl.value?.trim()) {
    return '1 outbound proxy active'
  }
  return 'No proxy configured (Direct IP)'
})

onMounted(() => {
  isTauri.value = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__
  if (import.meta.client && localStorage.getItem('cc:dismissProxyFolderWarning') === 'true') {
    dontShowProxyWarningAgain.value = true
  }
  if (isTauri.value) {
    // The Rust launcher leaves the bundled UI in place when the engine fails, so tell
    // the user here instead of only failing once they start a scan.
    waitForBackendReady(10000)
      .then((ready) => {
        if (!ready) {
          folderError.value = 'Local validation engine did not start. Check app.log in the app data folder.'
        }
      })
      .catch((err) => {
        folderError.value = `Local validation engine failed: ${(err as Error)?.message || err}`
      })
  }
})

function onToggleDismissWarning() {
  if (import.meta.client) {
    if (dontShowProxyWarningAgain.value) {
      localStorage.setItem('cc:dismissProxyFolderWarning', 'true')
    } else {
      localStorage.removeItem('cc:dismissProxyFolderWarning')
    }
  }
}

function confirmScanDirect() {
  showProxyWarningDialog.value = false
  const target = pendingScanPath.value || customPath.value.trim()
  if (target) {
    scanPath(target)
  }
}

function openProxyConfigFromWarning() {
  showProxyWarningDialog.value = false
  showProxyModal.value = true
}

const customPath = ref('')
const lastScannedPath = ref('')
const loadedFileCount = computed(() => files.value.length)
const loadedSize = computed(() => files.value.reduce((sum, file) => sum + file.size, 0))

function cleanPath(input: string): string {
  let p = input.trim()
  if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) {
    p = p.slice(1, -1).trim()
  }
  // Only unescape backslash spaces if not a Windows drive or UNC path
  if (!/^[a-zA-Z]:[\\/]/.test(p) && !p.startsWith('\\\\')) {
    p = p.replace(/\\ /g, ' ')
  }
  return p
}

async function pickFolderTauri() {
  if (analyzing.value || validating.value) return
  folderError.value = ''
  try {
    const { open } = await import('@tauri-apps/plugin-dialog')

    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Select Cookie Folder',
    })

    if (!selected) return
    const dirPath = cleanPath(String(selected))
    customPath.value = dirPath

    if (!hasActiveProxy.value && !dontShowProxyWarningAgain.value) {
      pendingScanPath.value = dirPath
      showProxyWarningDialog.value = true
      return
    }

    await scanPath(dirPath)
  } catch (err) {
    console.error('Tauri Folder Pick failed:', err)
    // An alert() is swallowed by the Tauri webview, so the failure has to land in the page.
    folderError.value = `Could not open the folder picker: ${(err as Error)?.message || err}`
  }
}

async function handlePathScan() {
  if (analyzing.value || validating.value) return

  const raw = customPath.value.trim()
  if (!raw) {
    if (isTauri.value) {
      await pickFolderTauri()
    } else {
      folderError.value = 'Enter a folder path to scan.'
    }
    return
  }

  const cleaned = cleanPath(raw)
  customPath.value = cleaned

  if (!hasActiveProxy.value && !dontShowProxyWarningAgain.value) {
    pendingScanPath.value = cleaned
    showProxyWarningDialog.value = true
    return
  }

  await scanPath(cleaned)
}

const scanStatusText = ref('')

async function scanPath(dirPath: string) {
  if (validating.value || analyzing.value) {
    folderError.value = 'A scan or validation is already in progress.'
    return
  }
  folderError.value = ''
  clearLoadedFiles()
  analyzing.value = true
  lastScannedPath.value = dirPath
  scanStatusText.value = 'Preparing local validation engine...'
  try {
    if (isTauri.value) {
      scanStatusText.value = 'Connecting to local engine...'
      const ready = await waitForBackendReady(15000)
      if (!ready) {
        const diag = await getBackendStatus()
        if (diag?.error_message) {
          throw new Error(`Engine startup error: ${diag.error_message}`)
        }
        throw new Error('Local validation engine is still initializing. Please wait a few seconds and try again.')
      }
    }
    scanStatusText.value = 'Starting zero-copy folder streaming validation...'
    const { filterEnabled, activeDomains } = usePlatformFilter()
    const poolPayload = poolEnabled.value && activeProxyUrls.value.length > 0 ? activeProxyUrls.value : undefined
    const singleProxy = !poolPayload && proxyUrl.value ? proxyUrl.value : undefined

    const response = await apiFetch<{ jobId: string }>('/api/validation/import-folder', {
      method: 'POST',
      body: {
        dirPath,
        concurrency: concurrency.value,
        checkedAt: checkedAt.value || Date.now(),
        cleanNoise: cleanNoise.value,
        proxyUrl: singleProxy,
        proxyPool: poolPayload,
        maxPerDomain: maxPerDomain.value,
        targetDomains: filterEnabled.value && activeDomains.value.length > 0 ? activeDomains.value : undefined,
        onlyTestable: true,
      },
    })
    analyzing.value = false
    scanStatusText.value = ''
    await navigateTo('/validate')
    startJob(response.jobId)
  } catch (err: any) {
    console.error('Path Scan failed:', err)
    alert(`Failed to import folder: ${err?.data?.statusMessage || err?.message || err}`)
  } finally {
    analyzing.value = false
    scanStatusText.value = ''
  }
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function clearLoadedFiles() {
  clearCurrentRun()
  reset()
  lastScannedPath.value = ''
}
</script>

<template>
  <div>
    <!-- Targeted Platform Filter Controls -->
    <ValidatorPlatformSelector class="mb-4" />

    <!-- Dedicated Path Intake Card -->
    <div class="rounded-panel border border-line bg-panel p-5 sm:p-6 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="font-display text-[17px] font-bold text-forest flex items-center gap-2">
            <span class="grid size-8 place-items-center rounded-card bg-ok-tile text-green ring-1 ring-green/20" aria-hidden="true">
              <IconFolderSearch :size="18" />
            </span>
            <span>Scan Cookie Folder Path</span>
          </h2>
          <p class="mt-1.5 text-[12px] text-muted leading-relaxed">
            Enter the absolute directory path containing your cookie exports. All subfolders and nested <span class="font-mono font-semibold">.txt</span> files are scanned recursively.
          </p>
        </div>
      </div>

      <!-- Path Input & Action Buttons -->
      <div class="mt-4 flex flex-col sm:flex-row gap-2">
        <div class="relative flex-1">
          <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-muted">
            <IconFolder :size="16" />
          </div>
          <input
            v-model="customPath"
            type="text"
            :disabled="analyzing || validating"
            placeholder="e.g. C:\Users\Username\Downloads\cookies or /path/to/cookies"
            class="w-full rounded-field border border-line bg-cream pl-9 pr-3 py-2 text-[13px] font-mono text-forest placeholder:text-muted placeholder:font-sans focus:outline-none focus:border-green focus:ring-1 focus:ring-green disabled:opacity-60 transition-all"
            @keydown.enter="handlePathScan"
          >
        </div>

        <button
          v-if="isTauri"
          type="button"
          :disabled="analyzing || validating"
          class="inline-flex items-center justify-center gap-1.5 rounded-field border border-line bg-cream px-3.5 py-2 text-[13px] font-bold text-forest hover:border-green hover:bg-sand/60 focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all"
          title="Open native directory dialog to choose a folder"
          @click="pickFolderTauri"
        >
          <IconFolderOpen :size="16" class="text-green" />
          <span>Browse Folder</span>
        </button>

        <button
          type="button"
          :disabled="analyzing || validating || !customPath.trim()"
          class="inline-flex items-center justify-center gap-2 rounded-field bg-green px-5 py-2 text-[13px] font-bold text-cream shadow-sm hover:bg-green/90 focus:outline-none cursor-pointer disabled:bg-sand disabled:text-neutral disabled:border-line disabled:cursor-not-allowed disabled:cursor-not-allowed transition-all shrink-0"
          @click="handlePathScan"
        >
          <IconLoaderCircle v-if="analyzing" :size="15" class="animate-spin" aria-hidden="true" />
          <IconSearch v-else :size="15" />
          <span>{{ analyzing ? 'Scanning Folder...' : 'Scan Folder' }}</span>
        </button>
      </div>

      <p v-if="folderError" role="alert" class="mt-2 flex items-start gap-1.5 text-[12px] font-semibold text-warn">
        <IconShieldAlert :size="14" class="shrink-0 mt-0.5" aria-hidden="true" />
        <span>{{ folderError }}</span>
      </p>

      <!-- Proxy Status & Performance Reminder Banner -->
      <div
        v-if="!hasActiveProxy"
        class="mt-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-warn/10 px-3.5 py-2.5 text-[12px] text-warn"
      >
        <div class="flex items-start sm:items-center gap-2">
          <IconShieldAlert :size="16" class="text-warn shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
          <div>
            <span class="font-bold text-warn">Speed &amp; Anti-Ban Reminder:</span>
            <span class="ml-1 text-warn/90 leading-tight">
              No proxy or IP pool is active. Running large folders on a single direct IP will be slower and risk rate limits (HTTP 429).
            </span>
          </div>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-field bg-warn px-3 py-1.5 text-[11px] font-bold text-cream shadow-xs hover:bg-warn/90 transition-colors cursor-pointer shrink-0 self-start sm:self-center"
          @click="showProxyModal = true"
        >
          <IconGlobe :size="12" />
          <span>Setup Proxies / IPs</span>
        </button>
      </div>

      <div
        v-else
        class="mt-3.5 flex items-center justify-between gap-2 bg-ok-tile/60 px-3.5 py-2 text-[12px] text-forest"
      >
        <div class="flex items-center gap-2">
          <IconShield :size="15" class="text-green shrink-0" aria-hidden="true" />
          <span class="font-medium text-forest">
            <strong class="font-bold text-green">Proxy Protection Active:</strong>
            {{ proxyStatusSummary }} · High-speed parallel checking enabled
          </span>
        </div>
        <button
          type="button"
          class="text-[11px] font-bold text-green hover:underline cursor-pointer shrink-0"
          @click="showProxyModal = true"
        >
          Manage
        </button>
      </div>

      <!-- Live Progress Bar Card -->
      <div v-if="analyzing" class="mt-4 overflow-hidden rounded-field border border-green/30 bg-ok-tile/60 p-3.5">
        <div class="flex items-center justify-between text-[12px] font-semibold text-forest">
          <span class="flex items-center gap-2">
            <IconLoaderCircle :size="15" class="animate-spin text-green shrink-0" aria-hidden="true" />
            <span>{{ progressText || scanStatusText || 'Scanning folder & parsing cookies in parallel...' }}</span>
          </span>
          <span class="text-[12px] font-mono text-green font-bold">{{ progressPercent }}%</span>
        </div>
        <!-- Real-time Progress Bar Indicator -->
        <div class="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-line-warm relative">
          <div
            class="h-full bg-green rounded-full transition-all duration-150 ease-out"
            :style="{ width: `${Math.max(progressPercent, scanStatusText ? 15 : 5)}%` }"
          />
        </div>
      </div>

      <!-- Fast Mode Noise Filter Checkbox -->
      <div class="mt-4 pt-3 border-t border-line/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <label class="flex items-center gap-2 text-[12px] font-medium text-body cursor-pointer select-none">
          <input
            v-model="cleanNoise"
            type="checkbox"
            class="size-4 rounded border-line text-green focus:ring-green"
          >
          <span>Fast mode: skip obvious ad/telemetry cookies before validation</span>
        </label>
        <span class="text-[12px] text-muted">
          100% Local · Zero network requests
        </span>
      </div>
    </div>

    <!-- Noise Filter Active Summary Banner -->
    <div v-if="removedNoiseCount > 0" class="mt-3 flex items-center gap-2 bg-ok-tile/60 px-3.5 py-2.5 text-[12px] text-forest">
      <IconShieldCheck :size="15" class="text-ok shrink-0" aria-hidden="true" />
      <span class="font-semibold">Noise Filter Active:</span>
      <span class="text-body">Automatically cleaned {{ removedNoiseCount.toLocaleString() }} ad/telemetry tracking cookies and duplicate entries.</span>
    </div>

    <!-- Cookie Files Loaded Summary Bar -->
    <div
      v-if="files.length"
      class="mt-4 flex items-center gap-3 rounded-panel border border-line-warm bg-panel px-4 py-3 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      <span class="grid size-9 shrink-0 place-items-center rounded-field bg-sand text-green" aria-hidden="true">
        <IconFileText :size="18" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="text-[13px] font-bold text-forest flex items-center gap-1.5 flex-wrap">
          <span>Cookie files loaded</span>
          <span v-if="lastScannedPath" class="font-mono text-[11px] font-normal text-muted max-w-xs truncate" :title="lastScannedPath">
            ({{ lastScannedPath }})
          </span>
        </p>
        <p class="mt-0.5 text-[12px] text-muted">
          {{ loadedFileCount.toLocaleString() }} {{ loadedFileCount === 1 ? 'file' : 'files' }} · {{ formatSize(loadedSize) }}
        </p>
      </div>
      <button
        type="button"
        class="inline-flex shrink-0 items-center gap-1.5 rounded-field border border-line bg-cream px-3 py-2 text-[12px] font-bold text-body transition-colors hover:border-danger/40 hover:bg-danger-tile hover:text-danger focus:outline-none focus:ring-2 focus:ring-danger/25 cursor-pointer"
        aria-label="Clear loaded files"
        @click="clearLoadedFiles"
      >
        <IconX :size="14" aria-hidden="true" />
        <span>Clear</span>
      </button>
    </div>

    <!-- Diagnostic issues notice -->
    <p v-if="issues.length" class="mt-2 text-[12px] font-semibold text-warn">
      {{ issues.length.toLocaleString() }} import diagnostic{{ issues.length === 1 ? '' : 's' }} recorded; cookie contents are hidden.
    </p>

    <!-- Proxy Warning Dialog Before Large Folder Scan -->
    <Teleport to="body">
      <div
        v-if="showProxyWarningDialog"
        class="overlay-in fixed inset-0 z-50 flex items-center justify-center bg-scrim/70 backdrop-blur-xs p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="proxy-warning-title"
      >
        <div class="panel-in w-full max-w-lg overflow-hidden rounded-panel border border-warn/40 bg-panel shadow-2xl text-left">
          <!-- Header -->
          <div class="flex items-center justify-between border-b border-warn/20 bg-warn/10 px-5 py-4">
            <div class="flex items-center gap-2.5">
              <div class="grid size-9 place-items-center rounded-card bg-warn-tile text-warn ring-1 ring-warn/20">
                <IconShieldAlert :size="20" aria-hidden="true" />
              </div>
              <div>
                <h3 id="proxy-warning-title" class="text-[15px] font-bold text-forest">
                  No Outbound Proxy Configured
                </h3>
                <p class="text-[12px] text-warn font-medium">
                  Direct IP Warning · Slower scan speeds &amp; 429 rate limit risk
                </p>
              </div>
            </div>
            <button
              type="button"
              class="rounded-field border border-line bg-cream p-1.5 text-muted transition-colors hover:bg-sand hover:text-forest cursor-pointer"
              aria-label="Close dialog"
              @click="showProxyWarningDialog = false"
            >
              <IconX :size="16" aria-hidden="true" />
            </button>
          </div>

          <!-- Body Content -->
          <div class="p-5 space-y-3.5 text-[13px] text-body leading-relaxed">
            <p>
              You are about to scan a folder on your <strong>direct home/server IP</strong>.
            </p>
            <div class="bg-warn/10 p-3 text-[12px] text-warn space-y-1.5">
              <div class="flex items-start gap-2">
                <IconAlertTriangle :size="16" class="text-warn shrink-0 mt-0.5" />
                <div>
                  <strong>Why does this matter?</strong>
                  <p class="mt-0.5 leading-normal">
                    When scanning thousands of accounts without rotating proxies, services like <em>Netflix, Steam, Spotify, and YouTube</em> will quickly rate-limit (HTTP 429) or block your direct IP, forcing threads to stall or fall back to slow browser checks.
                  </p>
                </div>
              </div>
            </div>

            <div class="flex items-center gap-2 text-[12px] text-forest font-medium">
              <IconZap :size="15" class="text-green shrink-0" />
              <span>
                Adding a <strong>rotating proxy pool</strong> unlocks maximum parallel speed (40+ threads) without stalls.
              </span>
            </div>

            <!-- "Don't show again" toggle -->
            <label class="flex items-center gap-2 pt-2 border-t border-line text-[12px] text-muted cursor-pointer select-none">
              <input
                v-model="dontShowProxyWarningAgain"
                type="checkbox"
                class="size-4 rounded border-line text-green focus:ring-green"
                @change="onToggleDismissWarning"
              >
              <span>Don't show this warning again for folder scans</span>
            </label>
          </div>

          <!-- Footer Actions -->
          <div class="flex flex-col-reverse sm:flex-row items-center justify-end gap-2.5 border-t border-line bg-cream/40 px-5 py-3.5">
            <button
              type="button"
              class="w-full sm:w-auto px-4 py-2 rounded-field border border-line bg-cream text-[12px] font-semibold text-muted hover:text-forest hover:bg-sand transition-colors cursor-pointer"
              @click="confirmScanDirect"
            >
              Continue on Direct IP (Slower)
            </button>
            <button
              type="button"
              class="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-field bg-green hover:bg-green/90 text-[12px] font-bold text-cream shadow-xs transition-colors cursor-pointer"
              @click="openProxyConfigFromWarning"
            >
              <IconGlobe :size="14" />
              <span>Setup Proxies / IPs First</span>
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Proxy Pool Manager Modal -->
    <Teleport to="body">
      <ProxyManagerModal
        v-if="showProxyModal"
        @close="showProxyModal = false"
      />
    </Teleport>
  </div>
</template>
