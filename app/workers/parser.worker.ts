import type { AnalysisSummary, CookieRecord, ParseIssue, SourcedCookie } from '#shared/types/cookies'
import { parseNetscapeCookies } from '#shared/utils/cookie-parser'
import { cleanCookieNoise } from '#shared/utils/noise-cleaner'
import { buildRecords, buildSummary } from '#shared/utils/analyze'
import { isDomainAllowed } from '#shared/utils/platform-filter'

export interface WorkerInput {
  files: { name: string; text: string; size: number }[]
  cleanNoise: boolean
  checkedAtMs?: number
  existingCookies?: SourcedCookie[]
  allowedDomains?: string[] | null
}

export interface WorkerProgress {
  type: 'progress'
  processedFiles: number
  totalFiles: number
  percent: number
  cleanedCount: number
}

export interface WorkerResult {
  type: 'done'
  records: CookieRecord[]
  summary: AnalysisSummary
  issues: ParseIssue[]
  cleanedCount: number
  raw: SourcedCookie[]
}

self.onmessage = async (event: MessageEvent<WorkerInput>) => {
  const { files, cleanNoise, checkedAtMs = Date.now(), existingCookies = [], allowedDomains = null } = event.data
  const totalFiles = files.length
  const allCookies: SourcedCookie[] = []
  const allIssues: ParseIssue[] = []

  const hasDomainFilter = Array.isArray(allowedDomains) && allowedDomains.length > 0

  if (totalFiles === 0 && existingCookies.length === 0) {
    const emptyRecords: CookieRecord[] = []
    self.postMessage({
      type: 'done',
      records: emptyRecords,
      summary: buildSummary(emptyRecords, 0, 0),
      issues: [],
      cleanedCount: 0,
      raw: [],
    } as WorkerResult)
    return
  }

  const BATCH_SIZE = 250
  let processed = 0
  let totalCleanedCount = 0
  let totalIssueCount = 0

  for (let i = 0; i < totalFiles; i += BATCH_SIZE) {
    const batch = files.slice(i, i + BATCH_SIZE)

    for (const file of batch) {
      const result = parseNetscapeCookies(file.text, file.name)
      for (const c of result.cookies) {
        // Only keep cookies matching added platforms if domain filter is active
        if (!hasDomainFilter || isDomainAllowed(c.domain, allowedDomains!)) {
          allCookies.push(c)
        }
      }
      totalIssueCount += result.issues.length
      if (allIssues.length < 500) {
        for (const issue of result.issues) {
          if (allIssues.length >= 500) break
          allIssues.push(issue)
        }
      }
    }

    processed = Math.min(totalFiles, i + BATCH_SIZE)
    const percent = Math.round((processed / totalFiles) * 85) // 0-85% for parsing

    self.postMessage({
      type: 'progress',
      processedFiles: processed,
      totalFiles,
      percent,
      cleanedCount: totalCleanedCount,
    } as WorkerProgress)

    // Yield to the worker event loop to ensure progress events dispatch smoothly
    await new Promise((r) => setTimeout(r, 0))
  }

  // Combine newly parsed cookies with any existing ones not being replaced
  const filteredExisting = hasDomainFilter
    ? existingCookies.filter((c) => isDomainAllowed(c.domain, allowedDomains!))
    : existingCookies

  let finalCookies = filteredExisting.length > 0 ? [...filteredExisting, ...allCookies] : allCookies

  if (cleanNoise) {
    const { clean, removedCount } = cleanCookieNoise(finalCookies)
    finalCookies = clean
    totalCleanedCount = removedCount
  }

  self.postMessage({
    type: 'progress',
    processedFiles: totalFiles,
    totalFiles,
    percent: 92,
    cleanedCount: totalCleanedCount,
  } as WorkerProgress)

  // Yield before CPU deduplication
  await new Promise((r) => setTimeout(r, 0))

  // Run deduplication & normalization in background thread
  const records = buildRecords(finalCookies, checkedAtMs)

  self.postMessage({
    type: 'progress',
    processedFiles: totalFiles,
    totalFiles,
    percent: 98,
    cleanedCount: totalCleanedCount,
  } as WorkerProgress)

  // Run summary statistics in background thread
  const summary = buildSummary(records, totalFiles, totalIssueCount)

  self.postMessage({
    type: 'done',
    records,
    summary,
    issues: allIssues,
    cleanedCount: totalCleanedCount,
    raw: finalCookies,
  } as WorkerResult)
}
