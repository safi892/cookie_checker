/**
 * GET /api/health/db — verifies the app can reach the database. Returns the server
 * version and current schema, or a 503 with the failure reason.
 */
export default defineEventHandler(async () => {
  try {
    const info = await dbInfo()
    return { ok: true, ...info }
  } catch (error) {
    throw createError({
      statusCode: 503,
      statusMessage: 'Database unavailable',
      data: { ok: false, reason: (error as Error).message },
    })
  }
})
