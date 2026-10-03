import { requireAdmin } from '~~/server/utils/auth'
import { dbGetLicenseById, dbToggleLicenseStatus } from '~~/server/utils/db'

export default defineEventHandler(async (event) => {
  requireAdmin(event)

  const idParam = getRouterParam(event, 'id')
  const id = Number(idParam)
  if (!id || isNaN(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid key ID.' })
  }

  const existing = await dbGetLicenseById(id)
  if (!existing) {
    throw createError({ statusCode: 404, statusMessage: 'Key not found.' })
  }

  const updated = await dbToggleLicenseStatus(id, !existing.is_active)
  return {
    success: true,
    key: updated,
  }
})
