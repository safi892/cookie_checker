function parseMetadata(raw: unknown): Record<string, unknown> | null {
  if (raw == null) return null
  if (typeof raw === 'object') return raw as Record<string, unknown>
  try {
    return JSON.parse(String(raw))
  } catch {
    return null
  }
}

/** GET /api/sessions/:id — a validated session, its metadata, and cookie metadata. */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing id' })

  const sessions = await dbQuery<Record<string, any>[]>(
    `SELECT id, site, platform, validation_url, final_url, http_status, cookie_count,
            earliest_expiry, metadata, checked_at, created_at, source_file, folder_name, raw_cookies_netscape, duration_ms
     FROM validated_sessions WHERE id = ?`,
    [id],
  )
  const session = sessions[0]
  if (!session) throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  session.metadata = parseMetadata(session.metadata)
  session.durationMs = session.duration_ms ?? null
  if (!session.folder_name && session.source_file) {
    const parts = String(session.source_file).split(/[/\\]/)
    session.folderName = parts.length > 1 ? parts[0] : 'Single Files'
  } else {
    session.folderName = session.folder_name || 'Direct Import'
  }

  const cookies = await dbQuery<Record<string, any>[]>(
    `SELECT domain, name, path, local_status, expires_at
     FROM validated_session_cookies WHERE session_id = ?
     ORDER BY domain, name`,
    [id],
  )

  return { session, cookies }
})
