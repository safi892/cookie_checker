import * as archiverModule from 'archiver'
import { getDb } from '~~/server/utils/db'
import { buildExportFiles, formatExportDateTime, type ExportSession } from '~~/server/utils/session-exporter'

function createZipArchive(options: Record<string, unknown> = {}) {
  const mod = archiverModule as Record<string, unknown>
  if (typeof mod.ZipArchive === 'function') {
    return new (mod.ZipArchive as new (opts: unknown) => any)(options)
  }
  const fn = (mod.default ?? (typeof archiverModule === 'function' ? archiverModule : null)) as ((fmt: string, opts: unknown) => any) | null
  if (typeof fn === 'function') {
    return fn('zip', options)
  }
  throw new Error('Unable to initialize zip archiver')
}

/**
 * GET /api/export/sessions
 *
 * Streams a ZIP archive of all valid sessions in the professional "Cookie Checker"
 * folder format: each account is a single .txt file containing the account header
 * (email, username, platform-specific stats) and the raw Netscape cookie block.
 *
 * Query params:
 *   ids   — comma-separated session IDs to export (default: all)
 *   name  — export folder name prefix (default: "Cookie Extract")
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const ids: string[] = query.ids
    ? String(query.ids)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : []
  const exportLabel = String(query.name ?? 'Cookie Extract').slice(0, 60).replace(/[<>:"/\\|?*]/g, '')

  const exportName = `[${exportLabel}] ${formatExportDateTime()}`

  // Fetch sessions from DB (raw_cookies_netscape included)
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
    throw createError({ statusCode: 404, message: 'No validated sessions with cookie data found. Run a validation first.' })
  }

  const exportFiles = buildExportFiles(sessions, exportName)

  if (exportFiles.length === 0) {
    throw createError({ statusCode: 404, message: 'No exportable sessions (sessions may lack cookie data from before this feature was added).' })
  }

  // Stream as ZIP
  setResponseHeader(event, 'Content-Type', 'application/zip')
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="${exportName}.zip"`)
  // Disable Nuxt response compression — ZIP is already compressed
  setResponseHeader(event, 'Cache-Control', 'no-store')

  const archive = createZipArchive({ zlib: { level: 6 } })

  // Pipe archiver into the response stream
  const res = event.node.res
  archive.pipe(res)

  for (const file of exportFiles) {
    archive.append(file.content, { name: file.path })
  }

  await archive.finalize()
  return undefined // response is already sent via pipe
})
