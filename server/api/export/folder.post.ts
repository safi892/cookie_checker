import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { getDb } from '../../utils/db'
import { buildExportFiles, formatExportDateTime, type ExportSession } from '../../utils/session-exporter'

/**
 * POST /api/export/folder
 *
 * Exports validated sessions directly as real folders and files on disk (NO ZIP).
 * Creates the full folder layout:
 *   [Destination]/
 *     [Export Name]/
 *       {Platform}/
 *         Cookies/
 *           [metadata] [username].txt
 *         Sorted/
 *           {Category}/
 *             [metadata] [username].txt
 *
 * Body parameters:
 *   destinationPath? — target folder path on disk (selected via native folder dialog)
 *   ids?             — array of session IDs to export (optional, default: all)
 *   name?            — export folder label prefix (optional, default: "Cookie Extract")
 */
interface FolderExportBody {
  destinationPath?: string
  ids?: string[]
  name?: string
}

export default defineEventHandler(async (event) => {
  const body = (await readBody<FolderExportBody>(event).catch(() => null)) ?? {}

  const ids: string[] = Array.isArray(body.ids)
    ? body.ids.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : []
  const exportLabel = String(body.name ?? 'Cookie Extract').slice(0, 60).replace(/[<>:"/\\|?*]/g, '').trim() || 'Cookie Extract'
  const exportName = `[${exportLabel}] ${formatExportDateTime()}`

  // Fetch validated sessions from DB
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
  if (exportFiles.length === 0) {
    throw createError({ statusCode: 404, message: 'No exportable files generated from the selected sessions.' })
  }

  // Determine base destination directory
  let baseDir: string
  if (body.destinationPath && typeof body.destinationPath === 'string' && body.destinationPath.trim()) {
    baseDir = resolve(body.destinationPath.trim())
  } else {
    // Default to a folder on user's Desktop or Downloads or workspace exports
    const userDownloads = resolve(homedir(), 'Downloads')
    baseDir = userDownloads
  }

  const exportFolderRoot = resolve(baseDir, exportName)
  mkdirSync(exportFolderRoot, { recursive: true })

  // Write all files
  let writtenCount = 0
  for (const file of exportFiles) {
    // file.path starts with `${exportName}/...`
    const relativeSub = file.path.startsWith(`${exportName}/`)
      ? file.path.slice(exportName.length + 1)
      : file.path
    const targetFile = resolve(exportFolderRoot, relativeSub)
    mkdirSync(dirname(targetFile), { recursive: true })
    writeFileSync(targetFile, file.content, 'utf8')
    writtenCount++
  }

  return {
    success: true,
    folderPath: exportFolderRoot,
    fileCount: writtenCount,
    exportName,
  }
})
