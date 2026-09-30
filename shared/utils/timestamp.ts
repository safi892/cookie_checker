import type { NormalizedExpiration } from '#shared/types/cookies'

/**
 * Milliseconds between the WebKit/Chrome epoch (1601-01-01) and the Unix epoch
 * (1970-01-01). Chrome stores cookie expiry internally as microseconds since 1601;
 * some exports leak that raw value instead of converting to Unix seconds.
 */
const WEBKIT_EPOCH_OFFSET_MS = 11_644_473_600_000

/** Largest millisecond value the JS Date type can represent (±271,821 years). */
const MAX_DATE_MS = 8.64e15

/**
 * Normalize a raw Netscape expiration field into a real timestamp.
 *
 * Netscape exports do not agree on units, so we classify by digit count rather than
 * blindly multiplying by 1000 (ARCHITECTURE.md §5):
 *
 *   ""  / "0"        -> session cookie (no expiry)
 *   ≤ 11 digits      -> Unix seconds        (e.g. 1767110445)
 *   12–14 digits     -> Unix milliseconds   (e.g. 1767110445000)
 *   15–18 digits     -> WebKit microseconds since 1601 (e.g. 13361487354000000)
 *   anything else    -> unknown (never guessed)
 *
 * The original string is always preserved on `raw` so nothing is silently rewritten.
 */
export function normalizeExpiration(raw: string, now: number = Date.now()): NormalizedExpiration {
  const trimmed = (raw ?? '').trim()
  const unknown = (u: NormalizedExpiration['unit'] = null): NormalizedExpiration => ({
    raw: trimmed,
    unit: u,
    timestampMs: null,
    expiresAt: null,
    status: 'unknown',
  })

  // No expiration field, "0", or "-1" -> session cookie.
  if (trimmed === '' || /^0+$/.test(trimmed) || trimmed === '-1') {
    return { raw: trimmed, unit: 'none', timestampMs: null, expiresAt: null, status: 'session' }
  }

  // Check if numeric (integer or float timestamp)
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const value = Number(trimmed)
    if (value <= 0) {
      return { raw: trimmed, unit: 'none', timestampMs: null, expiresAt: null, status: 'session' }
    }

    const integerPart = trimmed.split('.')[0] ?? ''
    const digits = integerPart.replace(/^0+/, '')
    const n = digits.length

    let ms: number | null
    let unit: NormalizedExpiration['unit']
    if (n <= 11) {
      ms = Math.round(value * 1000)
      unit = 'seconds'
    } else if (n <= 14) {
      ms = Math.round(value)
      unit = 'milliseconds'
    } else if (n <= 18) {
      ms = Math.round(value / 1000 - WEBKIT_EPOCH_OFFSET_MS)
      unit = 'webkit'
    } else {
      return unknown(null)
    }

    if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_DATE_MS) return unknown(unit)

    let expiresAt: string
    try {
      expiresAt = new Date(ms).toISOString()
    } catch {
      return unknown(unit)
    }

    return {
      raw: trimmed,
      unit,
      timestampMs: ms,
      expiresAt,
      status: ms <= now ? 'expired' : 'expires',
    }
  }

  // Check if standard HTTP date format (e.g. Wed, 21 Oct 2026 07:28:00 GMT or ISO date)
  const parsedDate = Date.parse(trimmed)
  if (!isNaN(parsedDate) && parsedDate > 0 && parsedDate <= MAX_DATE_MS) {
    let expiresAt: string
    try {
      expiresAt = new Date(parsedDate).toISOString()
    } catch {
      return unknown(null)
    }

    return {
      raw: trimmed,
      unit: 'milliseconds',
      timestampMs: parsedDate,
      expiresAt,
      status: parsedDate <= now ? 'expired' : 'expires',
    }
  }

  return unknown(null)
}

/** Whole days between now and `ms`, rounded up. Negative once expired. */
export function daysUntil(ms: number | null, now: number = Date.now()): number | null {
  if (ms === null) return null
  return Math.ceil((ms - now) / 86_400_000)
}
