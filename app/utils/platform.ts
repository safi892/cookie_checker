import { PLATFORMS, type PlatformInfo } from '~/data/platforms'
import { isDomainAllowed } from '#shared/utils/platform-filter'
import { registrableDomain } from '#shared/utils/domain'

export interface ResolvedPlatform {
  name: string
  isKnown: boolean
  category?: string
}

const platformCache = new Map<string, ResolvedPlatform>()

/**
 * Resolve a cookie's domain to its corresponding platform name and category.
 * If known in PLATFORMS, returns the official platform name (e.g. YouTube, Netflix, ChatGPT).
 * If in customSites, returns the custom site name.
 * Otherwise, falls back to the clean registrable domain.
 * Results are cached in a fast in-memory map to keep 60 FPS during filtering of 50,000+ cookies.
 */
export function resolvePlatform(domain: string, customSites: string[] = []): ResolvedPlatform {
  if (!domain) return { name: 'Unknown', isKnown: false }

  const clean = domain.toLowerCase().trim().replace(/^\./, '')
  const cacheKey = customSites.length > 0 ? `${clean}::${customSites.join(',')}` : clean
  const cached = platformCache.get(cacheKey)
  if (cached) return cached

  const reg = registrableDomain(clean)

  // 1. Check known platforms in catalog
  for (const p of PLATFORMS) {
    if (p.sites.some((site) => isDomainAllowed(clean, [site]))) {
      const res: ResolvedPlatform = {
        name: p.name,
        isKnown: true,
        category: p.category,
      }
      if (platformCache.size > 10000) platformCache.clear()
      platformCache.set(cacheKey, res)
      return res
    }
  }

  // 2. Check custom user-added domains
  for (const custom of customSites) {
    if (isDomainAllowed(clean, [custom])) {
      const res: ResolvedPlatform = {
        name: custom,
        isKnown: true,
      }
      if (platformCache.size > 10000) platformCache.clear()
      platformCache.set(cacheKey, res)
      return res
    }
  }

  // 3. Fallback to clean registrable domain
  const res: ResolvedPlatform = {
    name: reg || clean,
    isKnown: false,
  }
  if (platformCache.size > 10000) platformCache.clear()
  platformCache.set(cacheKey, res)
  return res
}

