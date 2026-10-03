import { requireAdmin } from '~~/server/utils/auth'
import { dbCreateLicense } from '~~/server/utils/db'
import { generateLicenseKey } from '~~/server/utils/license'

export default defineEventHandler(async (event) => {
  requireAdmin(event)

  const body = await readBody<{
    clientName?: string
    planDuration?: string
    maxDevices?: number
    customPrefix?: string
    notes?: string
  }>(event)

  const clientName = String(body?.clientName || '').trim()
  if (!clientName) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Client / customer name is required.',
    })
  }

  const prefix = String(body?.customPrefix || 'CK-PRO').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '') || 'CK-PRO'
  const keyCode = generateLicenseKey(prefix)
  const planDuration = String(body?.planDuration || '30d').toLowerCase().trim()
  const maxDevices = Math.max(1, Math.min(10, Number(body?.maxDevices) || 1))
  const notes = body?.notes ? String(body.notes).trim() : null

  const record = await dbCreateLicense({
    key_code: keyCode,
    client_name: clientName,
    plan_duration: planDuration,
    max_devices: maxDevices,
    notes,
  })

  return {
    success: true,
    key: record,
  }
})
