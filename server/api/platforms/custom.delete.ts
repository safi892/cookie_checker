import { deleteCustomProfile } from '../../utils/profiles'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  let hostname = (query.hostname as string)?.trim()

  if (!hostname) {
    const body = await readBody<{ hostname?: string }>(event).catch(() => null)
    hostname = body?.hostname?.trim() || ''
  }

  if (!hostname) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Hostname parameter is required',
    })
  }

  try {
    const deleted = await deleteCustomProfile(hostname)
    return {
      ok: true,
      deleted,
      hostname,
    }
  } catch (error: any) {
    throw createError({
      statusCode: 500,
      statusMessage: error.message || 'Failed to delete custom profile',
    })
  }
})
