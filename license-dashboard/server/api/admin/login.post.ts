import { setAdminCookie } from '~~/server/utils/auth'

export default defineEventHandler(async (event) => {
  const body = await readBody<{ password?: string }>(event)
  const config = useRuntimeConfig()
  const expectedPassword = String(config.adminPassword || 'admin123').trim()

  const enteredPassword = String(body?.password || '').trim()

  if (!enteredPassword || enteredPassword !== expectedPassword) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Invalid admin password.',
    })
  }

  setAdminCookie(event, config.jwtSecret as string)
  return { success: true }
})
