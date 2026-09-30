import { registrableDomain } from '#shared/utils/domain'

/**
 * Check whether a cookie's domain matches any allowed platform domain.
 * Supports exact hostname matches, registrable domain matches, and subdomain matches.
 */
export function isDomainAllowed(cookieDomain: string, allowedDomains: string[]): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return true

  const host = cookieDomain.toLowerCase().trim().replace(/^\./, '')
  if (!host) return false

  const reg = registrableDomain(host)

  for (let i = 0; i < allowedDomains.length; i++) {
    const raw = allowedDomains[i]
    if (!raw) continue
    const cleanAllowed = (raw.charCodeAt(0) === 46 ? raw.slice(1) : raw).toLowerCase().trim()
    if (!cleanAllowed) continue

    if (host === cleanAllowed || reg === cleanAllowed || host.endsWith('.' + cleanAllowed)) {
      return true
    }
  }

  return false
}
