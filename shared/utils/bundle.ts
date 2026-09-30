import type { LocalStatus } from '#shared/types/cookies'
import { normalizeExpiration } from '#shared/utils/timestamp'
import { localStatusOf } from '#shared/utils/analyze'
import { registrableDomain } from '#shared/utils/domain'

/** Minimal cookie shape needed to test a session (values included). */
export interface RawCookieInput {
  domain: string
  sourceFile?: string
  folderName?: string
  path?: string
  name: string
  value: string
  secure?: boolean
  httpOnly?: boolean
  includeSubdomains?: boolean
  expiresRaw?: string
}

export interface BundleCookie extends RawCookieInput {
  path: string
  localStatus: LocalStatus
  timestampMs: number | null
}

/**
 * A session bundle — the unit of validation (ARCHITECTURE.md §4/§9). Authentication
 * is a property of a site's *whole* cookie set, so cookies are grouped by their
 * registrable domain and tested together, never one at a time.
 */
export interface SessionBundle {
  id: string
  site: string
  sourceFile?: string
  folderName?: string
  cookies: BundleCookie[]
  cookieCount: number
  /** At least one cookie is not-expired or a session cookie → worth testing. */
  hasLiveCookie: boolean
  /** Earliest real expiry across the bundle, ISO (for display), or null. */
  earliestExpiry: string | null
}

/**
 * Group raw cookies into per-site session bundles. De-duplicates by domain|path|name
 * (keeping the latest-expiring copy) and computes liveness so all-expired bundles can
 * be dropped before any browser work.
 */
export function bundleCookies(inputs: RawCookieInput[], now: number = Date.now()): SessionBundle[] {
  // De-dupe by identity inside a source file, preferring the copy that expires latest.
  const byId = new Map<string, BundleCookie>()
  for (const input of inputs) {
    const path = input.path || '/'
    const sourceFile = input.sourceFile || ''
    const exp = normalizeExpiration(input.expiresRaw ?? '', now)
    const cookie: BundleCookie = {
      ...input,
      sourceFile,
      path,
      localStatus: localStatusOf(exp.status),
      timestampMs: exp.timestampMs,
    }
    const id = `${sourceFile}|${input.domain}|${path}|${input.name}`
    const existing = byId.get(id)
    if (!existing || (cookie.timestampMs ?? -1) > (existing.timestampMs ?? -1)) {
      byId.set(id, cookie)
    }
  }

function extractFolder(sourceFile?: string): string | undefined {
  if (!sourceFile) return undefined
  const parts = sourceFile.split(/[/\\]/).filter(Boolean)
  const start = parts.length > 1 && /^[a-zA-Z]:$/.test(parts[0] || '') ? 1 : 0
  return parts.length > start + 1 ? parts[start] : undefined
}

  const bySite = new Map<string, SessionBundle>()
  for (const cookie of byId.values()) {
    const site = registrableDomain(cookie.domain)
    const sourceFile = cookie.sourceFile || ''
    const key = `${sourceFile}|${site}`
    let bundle = bySite.get(key)
    if (!bundle) {
      bundle = {
        id: `b:${encodeURIComponent(`${sourceFile}\n${site}`)}`,
        site,
        sourceFile,
        folderName: cookie.folderName || extractFolder(sourceFile),
        cookies: [],
        cookieCount: 0,
        hasLiveCookie: false,
        earliestExpiry: null,
      }
      bySite.set(key, bundle)
    }
    bundle.cookies.push(cookie)
    bundle.cookieCount++
    if (cookie.localStatus === 'NOT_EXPIRED' || cookie.localStatus === 'SESSION') {
      bundle.hasLiveCookie = true
    }
    if (cookie.timestampMs !== null) {
      const iso = new Date(cookie.timestampMs).toISOString()
      if (!bundle.earliestExpiry || iso < bundle.earliestExpiry) bundle.earliestExpiry = iso
    }
  }

  // Companion bundles for multi-service credentials (e.g. Microsoft MSA auth -> Minecraft, Twitter -> Twitter Ads)
  const companionBundles: SessionBundle[] = []
  const filesSeen = new Set<string>()
  for (const bundle of bySite.values()) {
    if (bundle.sourceFile && !filesSeen.has(bundle.sourceFile)) {
      filesSeen.add(bundle.sourceFile)

      // 1. Microsoft MSA auth -> Minecraft
      const hasMsaAuth = bundle.cookies.some((c) =>
        ['__Host-MSAAUTHP', 'WLSSC', 'MSPAuth'].includes(c.name),
      )
      const mcKey = `${bundle.sourceFile}|minecraft.net`
      if (hasMsaAuth && !bySite.has(mcKey)) {
        companionBundles.push({
          id: `b:${encodeURIComponent(`${bundle.sourceFile}\nminecraft.net`)}`,
          site: 'minecraft.net',
          sourceFile: bundle.sourceFile,
          folderName: bundle.folderName,
          cookies: [...bundle.cookies],
          cookieCount: bundle.cookies.length,
          hasLiveCookie: bundle.hasLiveCookie,
          earliestExpiry: bundle.earliestExpiry,
        })
      }

      // 2. Twitter -> Twitter Ads
      const hasTwitterAuth = bundle.cookies.some((c) => c.name === 'auth_token')
      const adsKey = `${bundle.sourceFile}|ads.x.com`
      if (hasTwitterAuth && (bundle.site === 'x.com' || bundle.site === 'twitter.com') && !bySite.has(adsKey)) {
        companionBundles.push({
          id: `b:${encodeURIComponent(`${bundle.sourceFile}\nads.x.com`)}`,
          site: 'ads.x.com',
          sourceFile: bundle.sourceFile,
          folderName: bundle.folderName,
          cookies: [...bundle.cookies],
          cookieCount: bundle.cookies.length,
          hasLiveCookie: bundle.hasLiveCookie,
          earliestExpiry: bundle.earliestExpiry,
        })
      }
    }
  }
  for (const cb of companionBundles) {
    bySite.set(`${cb.sourceFile}|${cb.site}`, cb)
  }

  // Testable-looking bundles (have a live cookie) first, then busiest.
  return Array.from(bySite.values()).sort(
    (a, b) =>
      Number(b.hasLiveCookie) - Number(a.hasLiveCookie) ||
      b.cookieCount - a.cookieCount ||
      (a.sourceFile || '').localeCompare(b.sourceFile || '') ||
      a.site.localeCompare(b.site),
  )
}
