import type { SourcedCookie } from '#shared/types/cookies'

/** Domains that are purely ad networks, telemetry trackers, or web analytics. */
const COMBINED_NOISE_DOMAIN_REGEX =
  /(?:doubleclick\.net|clarity\.ms|bing\.com|google-analytics\.com|googletagmanager\.com|rubiconproject\.com|pubmatic\.com|scorecardresearch\.com|adnxs\.com|taboola\.com|outbrain\.com|criteo\.com|pixel\.facebook\.com|analytics\.|telemetry\.|tracker\.|adservice\.|adsystem\.)/i


/** Cookie names that are purely analytics counters or tracking IDs. */
const NOISE_COOKIE_NAMES = new Set([
  '_ga',
  '_gid',
  '_gat',
  '_clsk',
  '_clck',
  '_fbp',
  '_fbc',
  '_gcl_au',
  '_uetsid',
  '_uetvid',
  'AnalyticsSyncHistory',
  'UserMatchHistory',
  'MR',
  'MUID',
  'SRM_B',
  'GAESA',
  'OTZ',
  '__cf_bm',
  '__cfruid',
  '_referrer',
  'personalization_id',
  'guest_id_ads',
  'guest_id_marketing',
])

/**
 * Filter raw cookies to remove telemetry trackers, ad networks, and duplicate entries.
 */
export function cleanCookieNoise(cookies: SourcedCookie[]): {
  clean: SourcedCookie[]
  removedCount: number
} {
  const seen = new Set<string>()
  const clean: SourcedCookie[] = []
  let removedCount = 0

  for (const c of cookies) {
    const domain = (c.domain || '').toLowerCase().trim()
    const name = (c.name || '').trim()
    const value = (c.value || '').trim()

    // 1. Drop ad networks and telemetry tracker domains
    if (COMBINED_NOISE_DOMAIN_REGEX.test(domain)) {
      removedCount++
      continue
    }

    // 2. Drop pure tracking cookie names
    if (NOISE_COOKIE_NAMES.has(name)) {
      removedCount++
      continue
    }

    // 3. Deduplicate identical domain + name + value across folders
    const dedupeKey = `${domain}|${name}|${value}`
    if (seen.has(dedupeKey)) {
      removedCount++
      continue
    }
    seen.add(dedupeKey)

    clean.push(c)
  }

  return { clean, removedCount }
}
