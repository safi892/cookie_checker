/** DELETE /api/sessions/:id — remove a validated session (cookies cascade). */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'Missing id' })

  const result = await dbQuery<{ affectedRows: number }>(
    'DELETE FROM validated_sessions WHERE id = ?',
    [id],
  )
  if (!result.affectedRows) throw createError({ statusCode: 404, statusMessage: 'Session not found' })
  return { deleted: true, id }
})
