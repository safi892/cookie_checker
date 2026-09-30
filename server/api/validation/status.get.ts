import { getBrowserDownloadState, downloadChromiumIfNeeded } from '~~/server/utils/validator'

/**
 * GET /api/validation/status — whether headless validation is available and which
 * sites currently have a profile (i.e. are testable). Warms the browser as a side
 * effect so the first real validation is faster.
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const autoDownload = query.autoDownload === 'true' || query.autoDownload === '1'

  const browserAvailable = await isBrowserAvailable()

  if (!browserAvailable && autoDownload) {
    downloadChromiumIfNeeded().catch((err) => {
      console.warn('[Validator] Background auto-download failed:', err?.message || err)
    })
  }

  const downloadState = getBrowserDownloadState()

  let profiles: { hostname: string; validationUrl: string }[] = []
  try {
    const rows = await dbQuery<Record<string, any>[]>(
      'SELECT hostname, validation_url FROM site_profiles ORDER BY hostname',
    )
    profiles = rows.map((r) => ({ hostname: r.hostname, validationUrl: r.validation_url }))
  } catch {
    profiles = []
  }

  return { browserAvailable, downloadState, profiles }
})
