import { markRaw } from 'vue'
import { refDebounced } from '@vueuse/core'
import type {
  AnalysisSummary,
  CookieRecord,
  DomainGroup,
  LoadedFile,
  LocalStatus,
  ParseIssue,
  SourcedCookie,
} from '#shared/types/cookies'
import { parseNetscapeCookies } from '#shared/utils/cookie-parser'
import { buildGroups, buildRecords, buildSummary } from '#shared/utils/analyze'
import { isDomainAllowed } from '#shared/utils/platform-filter'
import { toCsv, toJson } from '#shared/utils/export'
import type { WorkerInput, WorkerProgress, WorkerResult } from '../workers/parser.worker'

import { resolvePlatform } from '~/utils/platform'

export type StatusFilter = 'ALL' | LocalStatus
export type ViewMode = 'grouped' | 'flat'

const EMPTY_SUMMARY: AnalysisSummary = {
  files: 0,
  cookies: 0,
  notExpired: 0,
  expired: 0,
  session: 0,
  unknown: 0,
  invalidLines: 0,
  secure: 0,
  httpOnly: 0,
  domains: 0,
}

/**
 * The single source of truth for the dashboard.
 *
 * Everything runs client-side locally:
 * - Cookie files are chunk-read via FileReader without blocking the event loop.
 * - Parsing, noise-cleaning, deduplication, and summary stats are offloaded to a Web Worker.
 * - Records are stored with markRaw to eliminate deep reactive proxy overhead on 10,000+ items.
 * - Targeted platform filtering ensures users only validate platforms they explicitly added.
 * - Search is debounced and table rendering is paginated to maintain a smooth 60 FPS UI.
 */
export function useCookieAnalysis() {
  const { filterEnabled, activeDomains } = usePlatformFilter()

  const raw = useState<SourcedCookie[]>('cc:raw', () => [])
  const records = useState<CookieRecord[]>('cc:records', () => [])
  const summary = useState<AnalysisSummary>('cc:summary', () => ({ ...EMPTY_SUMMARY }))
  const issues = useState<ParseIssue[]>('cc:issues', () => [])
  const files = useState<LoadedFile[]>('cc:files', () => [])
  const checkedAt = useState<number>('cc:checkedAt', () => 0)
  const analyzing = useState<boolean>('cc:analyzing', () => false)
  const cleanNoise = useState<boolean>('cc:cleanNoise', () => false)
  const removedNoiseCount = useState<number>('cc:removedNoiseCount', () => 0)

  // UI filter state.
  const search = useState<string>('cc:search', () => '')
  const debouncedSearch = refDebounced(search, 150)
  const statusFilter = useState<StatusFilter>('cc:statusFilter', () => 'ALL')
  const selectedPlatform = useState<string>('cc:selectedPlatform', () => 'ALL')
  const view = useState<ViewMode>('cc:view', () => 'grouped')

  const { customSites } = usePlatformFilter()

  const filtered = computed<CookieRecord[]>(() => {
    const list = records.value
    if (!list || list.length === 0) return []

    const q = debouncedSearch.value.trim().toLowerCase()
    const status = statusFilter.value
    const plat = selectedPlatform.value
    const shouldFilterPlatform = filterEnabled.value && activeDomains.value.length > 0

    return list.filter((r) => {
      if (shouldFilterPlatform && !isDomainAllowed(r.domain, activeDomains.value)) return false
      if (plat !== 'ALL' && resolvePlatform(r.domain, customSites.value).name !== plat) return false
      if (status !== 'ALL' && r.localStatus !== status) return false
      if (!q) return true
      return (
        r.domain.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.path.toLowerCase().includes(q)
      )
    })
  })

  // Dynamic summary that reflects active platform filtering
  const activeSummary = computed<AnalysisSummary>(() => {
    if (filterEnabled.value && activeDomains.value.length > 0 && records.value.length > 0) {
      return buildSummary(filtered.value, files.value.length, issues.value.length)
    }
    return summary.value
  })

  const groups = computed<DomainGroup[]>(() => {
    if (view.value !== 'grouped') return []
    return buildGroups(filtered.value)
  })

  const hasData = computed(() => records.value.length > 0 || issues.value.length > 0)

  /** Read one file's text off the client; callers convert failures to diagnostics. */
  async function readText(file: File): Promise<string> {
    if (typeof file.text === 'function') {
      return file.text()
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () => reject(new Error('File could not be read.'))
      reader.readAsText(file)
    })
  }

  const progressPercent = useState<number>('cc:progressPercent', () => 0)
  const progressText = useState<string>('cc:progressText', () => '')

  /**
   * Add raw text cookie files (offloaded to a Web Worker to keep UI 100% smooth).
   */
  async function addCookieTextFiles(
    list: { name: string; text: string; size: number }[],
    initialIssues: ParseIssue[] = [],
  ): Promise<void> {
    if (list.length === 0) {
      if (initialIssues.length) {
        issues.value = [...issues.value, ...initialIssues]
        checkedAt.value = Date.now()
        summary.value = buildSummary(records.value, files.value.length, issues.value.length)
      }
      return
    }

    analyzing.value = true
    progressPercent.value = 35
    progressText.value = `Analyzing ${list.length.toLocaleString()} cookie files in background worker...`
    await nextTick()

    const replacing = new Set(list.map((f) => f.name))
    const existingRaw = raw.value.filter((c) => !replacing.has(c.sourceFile))
    const nextIssues = issues.value.filter((i) => !replacing.has(i.file))
    const nextFiles = files.value.filter((f) => !replacing.has(f.name))
    for (const file of list) {
      nextFiles.push({
        name: file.name,
        size: file.size,
        cookies: 0,
        issues: 0,
      })
    }

    const targetCheckedAt = Date.now()
    const allowed = filterEnabled.value && activeDomains.value.length > 0 ? activeDomains.value : null

    return new Promise<void>((resolve, reject) => {
      try {
        const worker = new Worker(new URL('../workers/parser.worker.ts', import.meta.url), {
          type: 'module',
        })

        worker.onmessage = (event: MessageEvent<WorkerProgress | WorkerResult>) => {
          const msg = event.data
          if (msg.type === 'progress') {
            const mappedPercent = Math.min(99, Math.round(35 + (msg.percent * 0.64)))
            progressPercent.value = mappedPercent
            progressText.value =
              msg.percent >= 90
                ? 'Deduplicating & finalizing analysis...'
                : `Parsing ${msg.processedFiles.toLocaleString()} / ${msg.totalFiles.toLocaleString()} files (${mappedPercent}%)`
          } else if (msg.type === 'done') {
            const allIssuesCombined = [...nextIssues, ...initialIssues, ...msg.issues]
            raw.value = markRaw(msg.raw)
            records.value = markRaw(msg.records)
            issues.value = markRaw(allIssuesCombined)
            files.value = markRaw(nextFiles)
            summary.value = {
              ...msg.summary,
              files: nextFiles.length,
              invalidLines: allIssuesCombined.length,
            }
            removedNoiseCount.value += msg.cleanedCount
            checkedAt.value = targetCheckedAt

            analyzing.value = false
            progressPercent.value = 100
            progressText.value = ''
            worker.terminate()
            resolve()
          }
        }

        worker.onmessageerror = (err) => {
          console.error('Parser worker message error.')
          issues.value = [
            ...issues.value,
            {
              file: '',
              lineNumber: 0,
              snippet: '[parser output hidden]',
              code: 'PARSER_MESSAGE_FAILED',
              reason: 'Parsed data could not be transferred from the worker.',
              recoverable: false,
            },
          ]
          analyzing.value = false
          progressPercent.value = 0
          progressText.value = 'Import failed while reading parsed cookies.'
          worker.terminate()
          reject(err)
        }

        worker.onerror = (err) => {
          console.error('Parser worker error.')
          issues.value = [
            ...issues.value,
            {
              file: '',
              lineNumber: 0,
              snippet: '[parser output hidden]',
              code: 'PARSER_WORKER_FAILED',
              reason: 'The background parser failed.',
              recoverable: false,
            },
          ]
          analyzing.value = false
          progressPercent.value = 0
          progressText.value = 'Import failed while parsing cookies.'
          worker.terminate()
          reject(err)
        }

        const workerPayload: WorkerInput = {
          files: list,
          cleanNoise: cleanNoise.value,
          checkedAtMs: targetCheckedAt,
          existingCookies: existingRaw,
          allowedDomains: allowed,
        }
        worker.postMessage(workerPayload)
      } catch (err) {
        console.error('Failed to spawn parser worker.', err)
        try {
          const parsedCookies: SourcedCookie[] = []
          for (const file of list) {
            const result = parseNetscapeCookies(file.text, file.name)
            for (const c of result.cookies) {
              if (!allowed || isDomainAllowed(c.domain, allowed)) {
                parsedCookies.push(c)
              }
            }
            nextIssues.push(...result.issues)
          }
          const finalCookies = [...existingRaw, ...parsedCookies]
          const recs = buildRecords(finalCookies, targetCheckedAt)
          raw.value = markRaw(finalCookies)
          records.value = markRaw(recs)
          issues.value = [...nextIssues, ...initialIssues]
          files.value = nextFiles
          summary.value = buildSummary(recs, nextFiles.length, issues.value.length)
          checkedAt.value = targetCheckedAt
          analyzing.value = false
          resolve()
        } catch (fallbackErr) {
          analyzing.value = false
          reject(fallbackErr)
        }
      }
    })
  }

  /**
   * Parse and merge one or more dropped/selected files from the browser.
   * Processes files in concurrent chunks with cooperative yields to ensure 60 FPS responsiveness.
   */
  async function addFiles(list: File[]): Promise<void> {
    const incoming = list.filter((f) => f && f.size >= 0)
    if (incoming.length === 0) return

    analyzing.value = true
    progressPercent.value = 0
    progressText.value = `Preparing to read ${incoming.length.toLocaleString()} files...`
    await nextTick()
    await new Promise((r) => setTimeout(r, 0))

    // Do not retain the whole folder's text or send it in one structured-clone
    // operation. Large cookie folders can otherwise briefly require several copies
    // of the input (File objects, strings, worker payload and parsed arrays).
    const READ_BATCH_SIZE = 32
    const READ_CONCURRENCY = 8
    let processed = 0

    for (let i = 0; i < incoming.length; i += READ_BATCH_SIZE) {
      const chunk = incoming.slice(i, i + READ_BATCH_SIZE)
      const filesData: { name: string; text: string; size: number }[] = []
      const fileIssues: ParseIssue[] = []

      for (let j = 0; j < chunk.length; j += READ_CONCURRENCY) {
        const readChunk = chunk.slice(j, j + READ_CONCURRENCY)
        await Promise.all(
          readChunk.map(async (file) => {
            try {
              const text = await readText(file)
              filesData.push({ name: file.name, text, size: file.size })
            } catch {
              fileIssues.push({
                file: file.name,
                lineNumber: 0,
                snippet: '[file content hidden]',
                code: 'FILE_READ_FAILED',
                reason: 'The file could not be read.',
                recoverable: true,
              })
            }
          }),
        )
        processed += readChunk.length
        const percent = Math.round((processed / incoming.length) * 35)
        progressPercent.value = percent
        progressText.value = `Reading files: ${processed.toLocaleString()} / ${incoming.length.toLocaleString()} (${percent}%)`
        await new Promise((r) => setTimeout(r, 0))
      }

      if (filesData.length > 0) {
        await addCookieTextFiles(filesData, fileIssues)
      } else if (fileIssues.length > 0) {
        issues.value = [...issues.value, ...fileIssues]
        files.value = [
          ...files.value,
          ...chunk.map((file) => ({ name: file.name, size: file.size, cookies: 0, issues: 1 })),
        ]
        summary.value = buildSummary(records.value, files.value.length, issues.value.length)
      }

      // Release each batch's large strings before reading the next batch.
      await new Promise((r) => setTimeout(r, 0))
    }

    if (files.value.length === 0) {
      analyzing.value = false
      progressPercent.value = 100
      progressText.value = ''
    }
  }

  function removeFile(name: string): void {
    raw.value = markRaw(raw.value.filter((c) => c.sourceFile !== name))
    issues.value = issues.value.filter((i) => i.file !== name)
    files.value = files.value.filter((f) => f.name !== name)
    if (files.value.length === 0) {
      checkedAt.value = 0
      records.value = []
      summary.value = { ...EMPTY_SUMMARY }
    } else {
      const recs = buildRecords(raw.value, checkedAt.value || Date.now())
      records.value = markRaw(recs)
      summary.value = buildSummary(recs, files.value.length, issues.value.length)
    }
  }

  function reset(): void {
    raw.value = []
    records.value = []
    summary.value = { ...EMPTY_SUMMARY }
    issues.value = []
    files.value = []
    checkedAt.value = 0
    search.value = ''
    statusFilter.value = 'ALL'
    selectedPlatform.value = 'ALL'
    removedNoiseCount.value = 0
    progressPercent.value = 0
    progressText.value = ''
  }

  function download(filename: string, contents: string, type: string): void {
    if (import.meta.server) return
    const blob = new Blob([contents], { type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  function exportJson(): void {
    download('cookie-analysis.json', toJson(filtered.value), 'application/json')
  }

  function exportCsv(): void {
    download('cookie-analysis.csv', toCsv(filtered.value), 'text/csv')
  }

  return {
    // state
    raw,
    records,
    files,
    issues,
    analyzing,
    checkedAt,
    search,
    statusFilter,
    selectedPlatform,
    view,
    cleanNoise,
    removedNoiseCount,
    progressPercent,
    progressText,
    // derived
    filtered,
    groups,
    summary: activeSummary,
    hasData,
    // actions
    addFiles,
    addCookieTextFiles,
    removeFile,
    reset,
    exportJson,
    exportCsv,
  }
}
