import type { ValidatedSession } from '#shared/types/cookies'

/** Parse a JSON/text metadata column into an object (or null). */
function parseMetadata(raw: unknown): Record<string, unknown> | null {
  if (raw == null) return null
  if (typeof raw === 'object') return raw as Record<string, unknown>
  try {
    return JSON.parse(String(raw))
  } catch {
    return null
  }
}

function extractFolder(sourceFile: unknown): string {
  if (!sourceFile || typeof sourceFile !== 'string') return 'Direct Import'
  const parts = sourceFile.split(/[/\\]/)
  return (parts.length > 1 && parts[0]) ? parts[0] : 'Single Files'
}

/** GET /api/sessions — browser-verified sessions with their metadata, newest first. */
export default defineEventHandler(async (): Promise<ValidatedSession[]> => {
  const rows = await dbQuery<Record<string, any>[]>(
    `SELECT id, site, platform, validation_url, final_url, http_status, cookie_count,
            earliest_expiry, metadata, checked_at, created_at, source_file, folder_name, raw_cookies_netscape, duration_ms
     FROM validated_sessions
     ORDER BY created_at DESC
     LIMIT 1000`,
  )
  return rows.map((r) => ({
    id: r.id,
    site: r.site,
    platform: r.platform ?? null,
    validationUrl: r.validation_url,
    finalUrl: r.final_url,
    httpStatus: r.http_status,
    cookieCount: r.cookie_count,
    earliestExpiry: r.earliest_expiry,
    durationMs: r.duration_ms ?? null,
    metadata: parseMetadata(r.metadata),
    checkedAt: r.checked_at,
    createdAt: r.created_at,
    sourceFile: r.source_file ?? null,
    folderName: r.folder_name || extractFolder(r.source_file),
    rawCookiesNetscape: r.raw_cookies_netscape ?? null,
  }))
})
