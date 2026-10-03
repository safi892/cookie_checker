import { createHmac, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'

const SESSION_COOKIE_NAME = 'license_admin_session'
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7 // 7 days

export function createSignedToken(payload: Record<string, unknown>, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = createHmac('sha256', secret).update(data).digest('base64url')
  return `${data}.${signature}`
}

export function verifySignedToken<T = Record<string, unknown>>(token: string, secret: string): T | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [data, signature] = parts
  if (!data || !signature) return null

  try {
    const expected = createHmac('sha256', secret).update(data).digest('base64url')
    const sigBuf = Buffer.from(signature)
    const expBuf = Buffer.from(expected)
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null
    }
    const jsonStr = Buffer.from(data, 'base64url').toString('utf8')
    return JSON.parse(jsonStr) as T
  } catch {
    return null
  }
}

export function setAdminCookie(event: H3Event, secret: string) {
  const token = createSignedToken({ admin: true, iat: Date.now() }, secret)
  setCookie(event, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: SESSION_MAX_AGE_SEC,
    path: '/',
  })
}

export function clearAdminCookie(event: H3Event) {
  deleteCookie(event, SESSION_COOKIE_NAME, {
    path: '/',
  })
}

export function isAuthenticatedAdmin(event: H3Event): boolean {
  const config = useRuntimeConfig()
  const secret = (config.jwtSecret as string) || 'fallback-secret'
  const cookie = getCookie(event, SESSION_COOKIE_NAME)
  if (!cookie) return false
  const verified = verifySignedToken<{ admin: boolean }>(cookie, secret)
  return verified?.admin === true
}

export function requireAdmin(event: H3Event) {
  if (!isAuthenticatedAdmin(event)) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized. Please log in as admin.',
    })
  }
}
