import { getDb } from '~~/server/utils/db'

interface DeleteSessionsBody {
  ids?: string[]
  folderName?: string
  all?: boolean
}

/**
 * DELETE /api/sessions
 * Batch delete validated sessions by array of IDs, by folder name, or all.
 */
export default defineEventHandler(async (event) => {
  const body = (await readBody<DeleteSessionsBody>(event).catch(() => null)) ?? {}

  const db = getDb()

  if (body.all) {
    const deleteSessions = db.prepare('DELETE FROM validated_sessions')
    const res = deleteSessions.run()
    return { deleted: true, count: res.changes }
  }

  if (body.folderName) {
    const deleteByFolder = db.prepare(
      'DELETE FROM validated_sessions WHERE folder_name = ? OR source_file LIKE ? OR source_file LIKE ?',
    )
    const folderPatternUnix = `${body.folderName}/%`
    const folderPatternWin = `${body.folderName}\\%`
    const res = deleteByFolder.run(body.folderName, folderPatternUnix, folderPatternWin)
    return { deleted: true, count: res.changes }
  }

  const ids: string[] = Array.isArray(body.ids)
    ? body.ids.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : []

  if (!ids.length) {
    throw createError({ statusCode: 400, statusMessage: 'No session IDs provided for deletion' })
  }

  const deleteStmt = db.prepare('DELETE FROM validated_sessions WHERE id = ?')
  const deleteMany = db.transaction((idList: string[]) => {
    let deletedCount = 0
    for (const id of idList) {
      const info = deleteStmt.run(id)
      deletedCount += info.changes
    }
    return deletedCount
  })

  const count = deleteMany(ids)
  return { deleted: true, count }
})
