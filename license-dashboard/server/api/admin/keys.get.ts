import { requireAdmin } from '~~/server/utils/auth'
import { dbGetAllLicenses } from '~~/server/utils/db'

export default defineEventHandler(async (event) => {
  requireAdmin(event)

  const query = getQuery(event)
  const search = String(query.search || '').trim().toLowerCase()

  const allKeys = await dbGetAllLicenses()

  const now = new Date()

  const stats = {
    total: allKeys.length,
    active: allKeys.filter((k) => k.is_active && (!k.expires_at || new Date(k.expires_at) > now)).length,
    bound: allKeys.filter((k) => (k.bound_hwids?.length || 0) > 0).length,
    expired: allKeys.filter((k) => k.expires_at && new Date(k.expires_at) <= now).length,
    revoked: allKeys.filter((k) => !k.is_active).length,
  }

  let filtered = allKeys
  if (search) {
    filtered = allKeys.filter((k) =>
      k.key_code.toLowerCase().includes(search) ||
      k.client_name.toLowerCase().includes(search) ||
      k.bound_hwids?.some((h) => h.toLowerCase().includes(search)) ||
      (k.notes && k.notes.toLowerCase().includes(search))
    )
  }

  return {
    keys: filtered,
    stats,
  }
})
