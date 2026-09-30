<script setup lang="ts">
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

const isTauri = ref(false)

onMounted(() => {
  isTauri.value = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__
})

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
  if (!/^[a-zA-Z]:\\/.test(p) && !p.startsWith('\\\\')) {
    p = p.replace(/\\ /g, ' ')
  }
  return p
}

async function pickFolderTauri() {
  if (analyzing.value || validating.value) return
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
    await scanPath(dirPath)
  } catch (err) {
    console.error('Tauri Folder Pick failed:', err)
    alert(`Folder selection failed: ${(err as Error).message || err}`)
  }
}

async function handlePathScan() {
  if (analyzing.value || validating.value) return

  const raw = customPath.value.trim()
  if (!raw) {
    if (isTauri.value) {
      await pickFolderTauri()
    } else {
      alert('Please enter a folder path to scan.')
    }
    return
  }

  const cleaned = cleanPath(raw)
  customPath.value = cleaned
  await scanPath(cleaned)
}

const scanStatusText = ref('')

async function scanPath(dirPath: string) {
  if (validating.value || analyzing.value) {
    alert('A scan or validation is already in progress.')
    return
  }
  clearLoadedFiles()
  analyzing.value = true
  lastScannedPath.value = dirPath
  scanStatusText.value = 'Walking directory & discovering .txt files across CPU threads...'
  try {
    if (isTauri.value) {
      try {
        const { invoke } = await import('@tauri-apps/api/core')
        const result = await invoke<{
          files: Array<{ name: string; text: string; size: number }>
          diagnostics: Array<{ name: string; code: string; message: string }>
        }>('fast_scan_folder', { dirPath })

        if (result && Array.isArray(result.files)) {
          if (result.files.length === 0) {
            const diagMsg = result.diagnostics?.map((d) => d.message).join('\n')
            alert(diagMsg || 'No .txt cookie files found in the selected folder.')
            analyzing.value = false
            scanStatusText.value = ''
            return
          }
          if (result.diagnostics?.length) {
            console.warn('Native fast scan warnings:', result.diagnostics)
          }
          scanStatusText.value = 'Folder scanned! Loading cookies...'
          const folderName = dirPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || ''
          const filesWithFolder = result.files.map((f) => ({
            ...f,
            name: folderName && !f.name.startsWith(`${folderName}/`) ? `${folderName}/${f.name}` : f.name,
          }))
          await addCookieTextFiles(filesWithFolder)
          analyzing.value = false
          scanStatusText.value = ''
          await navigateTo('/validate')
          validate()
          return
        }
      } catch (tauriErr) {
        console.warn('Native fast_scan_folder failed or unavailable, falling back to server import:', tauriErr)
      }
    }

    const { activeProxyUrls, poolEnabled } = useProxyPool()
    const poolPayload = poolEnabled.value && activeProxyUrls.value.length > 0 ? activeProxyUrls.value : undefined
    const singleProxy = !poolPayload && proxyUrl.value ? proxyUrl.value : undefined

    const response = await $fetch<{ jobId: string }>('/api/validation/import-folder', {
      method: 'POST',
      body: {
        dirPath,
        concurrency: concurrency.value,
        checkedAt: checkedAt.value || Date.now(),
        cleanNoise: cleanNoise.value,
        proxyUrl: singleProxy,
        proxyPool: poolPayload,
        maxPerDomain: maxPerDomain.value,
      },
    })
    analyzing.value = false
    scanStatusText.value = ''
    await navigateTo('/validate')
    startJob(response.jobId)
  } catch (err) {
    console.error('Path Scan failed:', err)
    alert('Failed to scan that folder path. Please verify it and try again.')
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
    <div class="rounded-panel border border-line bg-panel p-5 sm:p-6 text-left shadow-[0_1px_0_rgba(22,36,30,0.04)]">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="font-display text-[17px] font-bold text-forest flex items-center gap-2">
            <span class="grid size-8 place-items-center rounded-xl bg-ok-tile text-green ring-1 ring-green/20" aria-hidden="true">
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
          class="inline-flex items-center justify-center gap-2 rounded-field bg-green px-5 py-2 text-[13px] font-bold text-white shadow-sm hover:bg-forest focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-all shrink-0"
          @click="handlePathScan"
        >
          <IconLoaderCircle v-if="analyzing" :size="15" class="animate-spin" aria-hidden="true" />
          <IconSearch v-else :size="15" />
          <span>{{ analyzing ? 'Scanning Folder...' : 'Scan Folder' }}</span>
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
        <span class="text-[11px] text-muted">
          100% Local · Zero network requests
        </span>
      </div>
    </div>

    <!-- Noise Filter Active Summary Banner -->
    <div v-if="removedNoiseCount > 0" class="mt-3 flex items-center gap-2 rounded-field bg-ok-tile/60 border border-ok/30 px-3.5 py-2.5 text-[12px] text-forest">
      <IconShieldCheck :size="15" class="text-ok shrink-0" aria-hidden="true" />
      <span class="font-semibold">Noise Filter Active:</span>
      <span class="text-body">Automatically cleaned {{ removedNoiseCount.toLocaleString() }} ad/telemetry tracking cookies and duplicate entries.</span>
    </div>

    <!-- Cookie Files Loaded Summary Bar -->
    <div
      v-if="files.length"
      class="mt-4 flex items-center gap-3 rounded-panel border border-line-warm bg-panel px-4 py-3 text-left shadow-[0_1px_0_rgba(22,36,30,0.04)]"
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
    <p v-if="issues.length" class="mt-2 text-[11px] font-semibold text-warn">
      {{ issues.length.toLocaleString() }} import diagnostic{{ issues.length === 1 ? '' : 's' }} recorded; cookie contents are hidden.
    </p>
  </div>
</template>
