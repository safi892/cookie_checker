import { dbGetLicenseByKey, dbActivateLicenseHwid } from '~~/server/utils/db'
import { calculateExpiry } from '~~/server/utils/license'
import { createSignedToken } from '~~/server/utils/auth'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    key?: string
    hwid?: string
    deviceName?: string
    appVersion?: string
  }>(event)

  const rawKey = String(body?.key || '').trim().toUpperCase()
  const rawHwid = String(body?.hwid || '').trim().toUpperCase()

  if (!rawKey) {
    throw createError({ statusCode: 400, statusMessage: 'License key is required.' })
  }
  if (!rawHwid) {
    throw createError({ statusCode: 400, statusMessage: 'Hardware ID (HWID) is required.' })
  }

  const lic = await dbGetLicenseByKey(rawKey)
  if (!lic) {
    throw createError({
      statusCode: 404,
      statusMessage: 'Invalid license key. Please check the key and try again.',
    })
  }

  if (!lic.is_active) {
    throw createError({
      statusCode: 403,
      statusMessage: 'This license key has been suspended or revoked by the administrator.',
    })
  }

  const now = new Date()
  if (lic.expires_at && new Date(lic.expires_at) <= now) {
    throw createError({
      statusCode: 403,
      statusMessage: 'This license key has expired. Please contact support to renew.',
    })
  }

  const boundHwids = (lic.bound_hwids || []).map((h) => h.toUpperCase())

  // Case 1: Already bound to this device -> Success / Refresh
  if (boundHwids.includes(rawHwid)) {
    const config = useRuntimeConfig()
    const token = createSignedToken(
      {
        key: lic.key_code,
        client: lic.client_name,
        hwid: rawHwid,
        expiresAt: lic.expires_at,
        plan: lic.plan_duration,
      },
      config.jwtSecret as string
    )

    return {
      success: true,
      token,
      clientName: lic.client_name,
      plan: lic.plan_duration,
      expiresAt: lic.expires_at,
      firstActivatedAt: lic.first_activated_at,
      message: 'License activated successfully.',
    }
  }

  // Case 2: Device limit reached -> Reject
  const maxDevices = lic.max_devices || 1
  if (boundHwids.length >= maxDevices) {
    throw createError({
      statusCode: 403,
      statusMessage: `License device limit reached (${maxDevices}/${maxDevices} computers bound). This key cannot be used on another PC. Contact admin to reset.`,
    })
  }

  // Case 3: Bind new device
  let expiresAt: Date | null = lic.expires_at ? new Date(lic.expires_at) : null
  if (!lic.first_activated_at) {
    expiresAt = calculateExpiry(lic.plan_duration, now)
  }

  const updated = await dbActivateLicenseHwid(lic.id, rawHwid, expiresAt)
  if (!updated) {
    throw createError({ statusCode: 500, statusMessage: 'Failed to bind device.' })
  }

  const config = useRuntimeConfig()
  const token = createSignedToken(
    {
      key: updated.key_code,
      client: updated.client_name,
      hwid: rawHwid,
      expiresAt: updated.expires_at,
      plan: updated.plan_duration,
    },
    config.jwtSecret as string
  )

  return {
    success: true,
    token,
    clientName: updated.client_name,
    plan: updated.plan_duration,
    expiresAt: updated.expires_at,
    firstActivatedAt: updated.first_activated_at,
    message: 'License activated successfully and locked to this device.',
  }
})
