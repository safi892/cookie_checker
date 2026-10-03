import { clearAdminCookie, isAuthenticatedAdmin } from '~~/server/utils/auth'
import { isUsingMemoryDb } from '~~/server/utils/db'

export default defineEventHandler((event) => {
  clearAdminCookie(event)
  return { success: true }
})
