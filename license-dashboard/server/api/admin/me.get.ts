import { isAuthenticatedAdmin } from '~~/server/utils/auth'
import { isUsingMemoryDb } from '~~/server/utils/db'

export default defineEventHandler((event) => {
  const isAuth = isAuthenticatedAdmin(event)
  return {
    authenticated: isAuth,
    isMemoryDb: isUsingMemoryDb(),
  }
})
