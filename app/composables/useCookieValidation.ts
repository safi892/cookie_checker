import type {
  BundlePreview,
  BundleUpdate,
  PipelineFrame,
  StepFrame,
  ValidationDiagnostic,
  ValidationRunResponse,
} from '#shared/types/cookies'
import type { RawCookieInput } from '#shared/utils/bundle'
import { deriveDomainCap } from '#shared/utils/concurrency'
import { resolveApiUrl, apiFetch } from '~/utils/api'

/** A terminal status is anything past the in-flight QUEUED/TESTING states. */
function isTerminal(status: string): boolean {
  return status !== 'QUEUED' && status !== 'TESTING'
}

/**
 * Drives the validation-first pipeline from the client (ARCHITECTURE.md §3/§14).
 *
 * Sends the analyzed cookie set to `POST /api/validation/run` and reads the NDJSON
 * response stream, updating each bundle's live state as the server tests it in an
 * isolated headless-browser context. Only VALID bundles are persisted server-side.
 */
export function useCookieValidation() {
  const { raw, checkedAt } = useCookieAnalysis()

  const browserAvailable = useState<boolean | null>('cc:browserOk', () => null)
  const testableSites = useState<string[]>('cc:testable', () => [])
  const updates = useState<Record<string, BundleUpdate>>('cc:updates', () => ({}))
  const steps = useState<Record<string, StepFrame[]>>('cc:steps', () => ({}))
  const activeId = useState<string | null>('cc:activeId', () => null)
  const running = useState<boolean>('cc:running', () => false)
  const jobId = useState<string | null>('cc:jobId', () => null)
  const concurrency = useState<number>('cc:concurrency', () => 30)
  const proxyUrl = useState<string>('cc:proxyUrl', () => '')
  // Derived, not stored: the browser ceiling per domain follows the thread setting, so a
  // higher thread count finally raises per-domain parallelism instead of being clamped at 2.
  const maxPerDomain = computed(() => deriveDomainCap(concurrency.value))
  const error = useState<string>('cc:validationError', () => '')
  const diagnostics = useState<ValidationDiagnostic[]>('cc:validationDiagnostics', () => [])
  const bundlePreviews = useState<BundlePreview[]>('cc:bundlePreviews', () => [])
  const doneCount = useState<number>('cc:doneCount', () => 0)
  const validCount = useState<number>('cc:validCount', () => 0)
  const discoveredTotal = useState<number>('cc:discoveredTotal', () => 0)
  const validBundles = useState<BundleUpdate[]>('cc:validBundles', () => [])
  const runStartedAt = useState<number | null>('cc:runStartedAt', () => null)
  const runFinishedAt = useState<number | null>('cc:runFinishedAt', () => null)
  const runDurationMs = useState<number>('cc:runDurationMs', () => 0)

  const downloadState = useState<{
    downloading: boolean
    progressPercent: number
    downloadedBytes: number
    totalBytes: number
    error: string | null
    executablePath: string | null
  }>('cc:browserDownload', () => ({
    downloading: false,
    progressPercent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    error: null,
    executablePath: null,
  }))

  let pollInterval: ReturnType<typeof setInterval> | null = null

  async function downloadBrowser(): Promise<void> {
    if (downloadState.value.downloading) return
    downloadState.value.downloading = true
    downloadState.value.error = null

    try {
      await apiFetch('/api/validation/download-browser', { method: 'POST' })
      if (pollInterval) clearInterval(pollInterval)
      pollInterval = setInterval(async () => {
        try {
          const res = await apiFetch<{ ok: boolean; state: typeof downloadState.value }>('/api/validation/download-browser')
          if (res?.state) {
            downloadState.value = res.state
            if (!res.state.downloading) {
              if (pollInterval) {
                clearInterval(pollInterval)
                pollInterval = null
              }
              await loadStatus()
            }
          }
        } catch {
          if (pollInterval) {
            clearInterval(pollInterval)
            pollInterval = null
          }
        }
      }, 1000)
    } catch (e: unknown) {
      downloadState.value.downloading = false
      downloadState.value.error = e instanceof Error ? e.message : String(e)
    }
  }

  if (import.meta.client) {
    const savedProxy = localStorage.getItem('cc:proxyUrl')
    if (savedProxy && !proxyUrl.value) {
      proxyUrl.value = savedProxy
    }
    watch(proxyUrl, (val) => {
      if (val) {
        localStorage.setItem('cc:proxyUrl', val)
      } else {
        localStorage.removeItem('cc:proxyUrl')
      }
    })
  }

  const { filterEnabled, matchesFilter } = usePlatformFilter()

  /** Map analyzed records to the minimal input the validator needs (values included). */
  function toInputs(): RawCookieInput[] {
    const source = filterEnabled.value ? raw.value.filter((c) => matchesFilter(c.domain)) : raw.value
    return source.map((c) => ({
      domain: c.domain,
      sourceFile: c.sourceFile,
      path: c.path,
      name: c.name,
      value: c.value,
      secure: c.secure,
      httpOnly: c.httpOnly,
      includeSubdomains: c.includeSubdomains,
      expiresRaw: c.expiresRaw,
    }))
  }

  // Bundling is server-owned. This snapshot is returned with the job start response.
  const bundles = computed(() => bundlePreviews.value)
  const testableCount = computed(() => bundlePreviews.value.length)

  async function loadStatus(autoDownload?: boolean): Promise<void> {
    try {
      const url = autoDownload ? '/api/validation/status?autoDownload=true' : '/api/validation/status'
      const res = await apiFetch<{
        browserAvailable: boolean
        downloadState?: typeof downloadState.value
        profiles: { hostname: string }[]
      }>(url)
      browserAvailable.value = res.browserAvailable
      if (res.downloadState) {
        downloadState.value = res.downloadState
      }
      testableSites.value = res.profiles.map((p) => p.hostname)
    } catch {
      browserAvailable.value = false
      testableSites.value = []
      diagnostics.value = [...diagnostics.value, {
        stage: 'validation' as const,
        code: 'BROWSER_STATUS_FAILED',
        message: 'Browser readiness could not be checked.',
        recoverable: true,
      }].slice(-32)
    }
  }

  const completedBundleIds = new Set<string>()
  const validBundleIds = new Set<string>()

  function clearCurrentRun(): void {
    if (running.value) return
    updates.value = {}
    steps.value = {}
    activeId.value = null
    jobId.value = null
    error.value = ''
    diagnostics.value = []
    bundlePreviews.value = []
    doneCount.value = 0
    validCount.value = 0
    discoveredTotal.value = 0
    validBundles.value = []
    runStartedAt.value = null
    runFinishedAt.value = null
    runDurationMs.value = 0
    completedBundleIds.clear()
    validBundleIds.clear()
  }

  const pendingFrames: PipelineFrame[] = []
  let flushScheduled = false

  function applyFrames(frames: PipelineFrame[]): void {
    const nextSteps = { ...steps.value }
    const nextUpdates = { ...updates.value }
    let nextActiveId = activeId.value
    let newDone = doneCount.value
    let newValid = validCount.value
    let newDiscovered = discoveredTotal.value
    const nextValidBundles = [...validBundles.value]

    for (const frame of frames) {
      if (frame.kind === 'ping') {
        continue
      }
      if (frame.kind === 'step') {
        const list = nextSteps[frame.id] ?? []
        // Only the active bundle's step history is useful to the UI. This keeps
        // reconnects bounded even when the server reports many bundles.
        nextSteps[frame.id] = [...list, frame].slice(-12)
        for (const id of Object.keys(nextSteps)) {
          if (id !== frame.id) delete nextSteps[id]
        }
        nextActiveId = frame.id
      } else if (frame.kind === 'diagnostic') {
        diagnostics.value = [...diagnostics.value, frame.diagnostic].slice(-32)
      } else {
        const { kind: _kind, ...u } = frame
        const nowTerminal = isTerminal(u.status)
        if (nowTerminal && !completedBundleIds.has(u.id)) {
          completedBundleIds.add(u.id)
          newDone++
        }

        const nowValid = u.status === 'VALID' || u.verdict === 'authenticated'
        if (nowValid && !validBundleIds.has(u.id)) {
          validBundleIds.add(u.id)
          newValid++
          nextValidBundles.unshift(u)
        } else if (nowValid) {
          const idx = nextValidBundles.findIndex((v) => v.id === u.id)
          if (idx >= 0) nextValidBundles[idx] = u
        }

        if (typeof u.doneCount === 'number' && u.doneCount > newDone) {
          newDone = u.doneCount
        }

        if (typeof u.validCount === 'number' && u.validCount > newValid) {
          newValid = u.validCount
        }

        if (typeof u.total === 'number' && u.total > newDiscovered) {
          newDiscovered = u.total
        }

        if (completedBundleIds.size > 2000) completedBundleIds.clear()
        if (validBundleIds.size > 2000) validBundleIds.clear()

        nextUpdates[u.id] = u
        if (u.diagnostics?.length) {
          diagnostics.value = [...diagnostics.value, ...u.diagnostics].slice(-32)
        }
      }
    }

    // Bound nextValidBundles to the most recent 100 valid accounts in memory
    if (nextValidBundles.length > 100) {
      nextValidBundles.splice(100)
    }

    // Bound nextUpdates buffer to prevent reactive memory leaks over large datasets
    const MAX_UPDATES_BUFFER = 120
    const updateKeys = Object.keys(nextUpdates)
    if (updateKeys.length > MAX_UPDATES_BUFFER) {
      const excess = updateKeys.length - MAX_UPDATES_BUFFER
      let removed = 0
      for (let i = 0; i < updateKeys.length && removed < excess; i++) {
        const k = updateKeys[i]
        if (k && k !== nextActiveId && isTerminal(nextUpdates[k]?.status || '')) {
          delete nextUpdates[k]
          removed++
        }
      }
    }

    steps.value = nextSteps
    updates.value = nextUpdates
    activeId.value = nextActiveId
    doneCount.value = newDone
    validCount.value = newValid
    discoveredTotal.value = newDiscovered
    validBundles.value = nextValidBundles
  }

  function enqueueFrame(frame: PipelineFrame): void {
    pendingFrames.push(frame)
    if (flushScheduled) return

    flushScheduled = true
    const flush = () => {
      flushScheduled = false
      const frames = pendingFrames.splice(0)
      if (frames.length) applyFrames(frames)
    }

    if (import.meta.client) window.requestAnimationFrame(flush)
    else setTimeout(flush, 16)
  }

  let streamAbortController: AbortController | null = null

  /** Consume a job's NDJSON stream (replay + live), updating steps + statuses with auto-reconnect resilience. */
  async function consumeStream(id: string): Promise<void> {
    if (streamAbortController) {
      streamAbortController.abort()
      streamAbortController = null
    }
    streamAbortController = new AbortController()
    const signal = streamAbortController.signal

    running.value = true
    jobId.value = id
    let retryCount = 0
    const maxRetries = 5

    try {
      while (!signal.aborted) {
        try {
          const res = await fetch(resolveApiUrl(`/api/validation/stream?jobId=${encodeURIComponent(id)}`), { signal })
          if (!res.ok || !res.body) {
            if (signal.aborted) return
            // If 404, check if the job is already completed or cleaned up
            if (res.status === 404) {
              const activeCheck = await apiFetch<{ active: boolean; jobId?: string }>('/api/validation/active').catch(() => null)
              if (!activeCheck?.active || activeCheck.jobId !== id) {
                // Job has finished and retired
                break
              }
            }
            throw new Error(`HTTP ${res.status}: Validation stream could not be opened`)
          }

          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          retryCount = 0 // Successfully connected / reconnected

          const handleLine = (line: string) => {
            const trimmed = line.trim()
            if (!trimmed) return
            try {
              const parsed = JSON.parse(trimmed) as PipelineFrame
              if (parsed.kind === 'ping') return
              enqueueFrame(parsed)
            } catch {
              diagnostics.value = [...diagnostics.value, {
                stage: 'stream-parse' as const,
                code: 'MALFORMED_STREAM_FRAME',
                message: 'A validation progress frame could not be parsed.',
                recoverable: true,
              }].slice(-32)
            }
          }

          for (;;) {
            if (signal.aborted) {
              await reader.cancel().catch(() => {})
              return
            }
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            let nl: number
            while ((nl = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, nl)
              buffer = buffer.slice(nl + 1)
              handleLine(line)
            }
          }

          if (!signal.aborted) {
            buffer += decoder.decode()
            handleLine(buffer)
          }

          // Clean end of stream chunk: check if server job is truly finished or if the connection closed prematurely
          if (!signal.aborted) {
            const check = await apiFetch<{ active: boolean; jobId?: string }>('/api/validation/active').catch(() => null)
            if (check?.active && check.jobId === id) {
              // Server job is still running! Stream ended prematurely, reconnect immediately.
              console.warn(`Validation stream closed while job ${id} is still running. Reconnecting...`)
              await new Promise((r) => setTimeout(r, 500))
              continue
            }
            // Job has completed
            break
          }
        } catch (err: any) {
          if (signal.aborted || err?.name === 'AbortError') return

          retryCount++
          if (retryCount <= maxRetries) {
            const delay = Math.min(1000 * Math.pow(1.5, retryCount - 1), 5000)
            console.warn(`Validation stream disconnected (attempt ${retryCount}/${maxRetries}). Retrying in ${delay}ms...`, err)
            diagnostics.value = [...diagnostics.value, {
              stage: 'stream-parse' as const,
              code: 'STREAM_RETRYING',
              message: `Connection interrupted. Reconnecting (attempt ${retryCount}/${maxRetries})...`,
              recoverable: true,
            }].slice(-32)
            await new Promise((r) => setTimeout(r, delay))
            continue
          }

          // Retries exhausted
          error.value = 'Validation stream disconnected; the server job may still be running.'
          diagnostics.value = [...diagnostics.value, {
            stage: 'stream-parse' as const,
            code: 'STREAM_DISCONNECTED',
            message: error.value,
            recoverable: true,
          }].slice(-32)
          break
        }
      }
    } finally {
      if (pendingFrames.length) applyFrames(pendingFrames.splice(0))
      running.value = false
      activeId.value = null
      // Keep the finished job ID so partial results can be exported after Stop.
      if (streamAbortController?.signal === signal) {
        streamAbortController = null
      }
      if (runStartedAt.value && !runFinishedAt.value) {
        runFinishedAt.value = Date.now()
        runDurationMs.value = runFinishedAt.value - runStartedAt.value
      }
    }
  }

  /** Start a background validation job and stream its progress. */
  async function startJob(id: string, previews: BundlePreview[] = []): Promise<void> {
    if (running.value && jobId.value === id) return
    running.value = true
    runStartedAt.value = Date.now()
    runFinishedAt.value = null
    runDurationMs.value = 0
    error.value = ''
    diagnostics.value = []
    updates.value = {}
    steps.value = {}
    activeId.value = null
    bundlePreviews.value = previews
    jobId.value = id
    doneCount.value = 0
    validCount.value = 0
    discoveredTotal.value = 0
    validBundles.value = []
    completedBundleIds.clear()
    validBundleIds.clear()
    await consumeStream(id)
  }

  async function validate(): Promise<void> {
    if (running.value || raw.value.length === 0) return
    running.value = true // Synchronously lock to prevent double-clicks
    runStartedAt.value = Date.now()
    runFinishedAt.value = null
    runDurationMs.value = 0
    error.value = ''
    try {
      const { activeProxyUrls, poolEnabled } = useProxyPool()
      const poolPayload = poolEnabled.value && activeProxyUrls.value.length > 0 ? activeProxyUrls.value : undefined
      const singleProxy = !poolPayload && proxyUrl.value ? proxyUrl.value : undefined

      const res = await apiFetch<ValidationRunResponse>('/api/validation/run', {
        method: 'POST',
        body: {
          cookies: toInputs(),
          concurrency: concurrency.value,
          checkedAt: checkedAt.value,
          proxyUrl: singleProxy,
          proxyPool: poolPayload,
          maxPerDomain: maxPerDomain.value,
        },
      })
      await startJob(res.jobId, res.bundles)
    } catch (err) {
      const message = (err as any)?.statusMessage || (err as Error).message
      error.value = message || 'Validation could not start.'
      diagnostics.value = [{
        stage: 'validation',
        code: 'VALIDATION_START_FAILED',
        message: error.value,
        recoverable: false,
      }]
      running.value = false
    }
  }

  /**
   * On page load, reconnect to a validation still running in the background so a
   * reload never hides an in-progress run — it replays progress and continues live.
   */
  async function resume(): Promise<void> {
    if (running.value) return
    try {
      const res = await apiFetch<{ active: boolean; jobId?: string }>('/api/validation/active')
      if (res.active && res.jobId) {
        updates.value = {}
        steps.value = {}
        activeId.value = null
        completedBundleIds.clear()
        validBundleIds.clear()
        await consumeStream(res.jobId)
      }
    } catch {
      diagnostics.value = [...diagnostics.value, {
        stage: 'stream-parse' as const,
        code: 'RESUME_FAILED',
        message: 'An active validation job could not be resumed.',
        recoverable: true,
      }].slice(-32)
    }
  }

  /** Stop the running job on the server; its stream then ends on its own. */
  async function cancel(): Promise<void> {
    const currentJobId = jobId.value
    // Set the server flag before closing the stream. This guarantees that the
    // partial-results export cannot race with bundles still being pulled.
    try {
      await apiFetch('/api/validation/cancel', { method: 'POST', body: { jobId: currentJobId } })
    } catch {
      diagnostics.value = [...diagnostics.value, {
        stage: 'validation' as const,
        code: 'CANCEL_FAILED',
        message: 'The validation job could not be stopped immediately.',
        recoverable: true,
      }].slice(-32)
    }
    if (streamAbortController) {
      streamAbortController.abort()
      streamAbortController = null
    }
    running.value = false
    if (runStartedAt.value && !runFinishedAt.value) {
      runFinishedAt.value = Date.now()
      runDurationMs.value = runFinishedAt.value - runStartedAt.value
    }
  }

  const activeSteps = computed<StepFrame[]>(() =>
    activeId.value ? (steps.value[activeId.value] ?? []) : [],
  )

  // Whether there is anything to show — a run in progress, or results from one.
  const hasActivity = computed(() => running.value || doneCount.value > 0 || Object.keys(updates.value).length > 0)

  return {
    browserAvailable,
    testableSites,
    updates,
    steps,
    activeId,
    activeSteps,
    running,
    jobId,
    concurrency,
    proxyUrl,
    maxPerDomain,
    error,
    diagnostics,
    hasActivity,
    bundles,
    testableCount,
    doneCount,
    validCount,
    discoveredTotal,
    validBundles,
    runStartedAt,
    runFinishedAt,
    runDurationMs,
    downloadState,
    downloadBrowser,
    loadStatus,
    clearCurrentRun,
    validate,
    startJob,
    resume,
    cancel,
  }
}
