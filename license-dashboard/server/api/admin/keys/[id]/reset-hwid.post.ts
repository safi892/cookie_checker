import { requireAdmin } from '~~/server/utils/auth'
import { dbResetLicenseHwids } from '~~/server/utils/db'

export default defineEventHandler(async (event) => {
  requireAdmin(event)

  const idParam = getRouterParam(event, 'id')
  const id = Number(idParam)
  if (!id || isNaN(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid key ID.' })
  }

  const updated = await dbResetLicenseHwids(id)
  if (!updated) {
    throw createError({ statusCode: 404, statusMessage: 'Key not found.' })
  }

  return {
    success: true,
    key: updated,
  }
})
