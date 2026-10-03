import { dbGetLicenseByKey } from '~~/server/utils/db'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    key?: string
    hwid?: string
  }>(event)

  const rawKey = String(body?.key || '').trim().toUpperCase()
  const rawHwid = String(body?.hwid || '').trim().toUpperCase()

  if (!rawKey || !rawHwid) {
    throw createError({ statusCode: 400, statusMessage: 'Key and HWID are required.' })
  }

  const lic = await dbGetLicenseByKey(rawKey)
  if (!lic) {
    throw createError({ statusCode: 404, statusMessage: 'License key not found.' })
  }

  if (!lic.is_active) {
    throw createError({ statusCode: 403, statusMessage: 'License has been revoked.' })
  }

  if (lic.expires_at && new Date(lic.expires_at) <= new Date()) {
    throw createError({ statusCode: 403, statusMessage: 'License has expired.' })
  }

  const boundHwids = (lic.bound_hwids || []).map((h) => h.toUpperCase())
  if (!boundHwids.includes(rawHwid)) {
    throw createError({ statusCode: 403, statusMessage: 'Device is no longer authorized for this license.' })
  }

  return {
    valid: true,
    clientName: lic.client_name,
    plan: lic.plan_duration,
    expiresAt: lic.expires_at,
  }
})
