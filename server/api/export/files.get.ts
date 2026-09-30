import { getDb } from '../../utils/db'
import { buildExportFiles, formatExportDateTime, type ExportSession } from '../../utils/session-exporter'

/**
 * GET /api/export/files
 *
 * Returns raw file tree objects ({ path, content }) for browser-side
 * folder export using the File System Access API (showDirectoryPicker).
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const ids: string[] = query.ids
    ? String(query.ids)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : []
  const exportLabel = String(query.name ?? 'Cookie Extract').slice(0, 60).replace(/[<>:"/\\|?*]/g, '').trim() || 'Cookie Extract'
  const exportName = `[${exportLabel}] ${formatExportDateTime()}`

  let sql = `
    SELECT id, site, platform, metadata, source_file, raw_cookies_netscape, checked_at
    FROM validated_sessions
    WHERE raw_cookies_netscape IS NOT NULL
  `
  const params: unknown[] = []
  if (ids.length > 0) {
    sql += ` AND id IN (${ids.map(() => '?').join(',')})`
    params.push(...ids)
  }
  sql += ' ORDER BY created_at DESC LIMIT 5000'

  const rows = getDb()
    .prepare(sql)
    .all(...params) as Array<Record<string, unknown>>

  const sessions: ExportSession[] = rows.map((r) => ({
    id: String(r.id),
    site: String(r.site),
    platform: (r.platform as string | null) ?? null,
    metadata: (() => {
      try { return typeof r.metadata === 'string' ? JSON.parse(r.metadata) : (r.metadata as Record<string, unknown> | null) } catch { return null }
    })(),
    sourceFile: (r.source_file as string | null) ?? null,
    rawCookiesNetscape: (r.raw_cookies_netscape as string | null) ?? null,
    checkedAt: String(r.checked_at ?? ''),
  }))

  if (sessions.length === 0) {
    throw createError({ statusCode: 404, message: 'No validated sessions with cookie data found to export.' })
  }

  const exportFiles = buildExportFiles(sessions, exportName)
  return {
    exportName,
    files: exportFiles,
  }
})
