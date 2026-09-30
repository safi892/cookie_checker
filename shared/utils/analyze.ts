import type {
  AnalysisSummary,
  CookieRecord,
  DomainGroup,
  ExpirationStatus,
  LocalStatus,
  SourcedCookie,
} from '#shared/types/cookies'
import { daysUntil, normalizeExpiration } from '#shared/utils/timestamp'
import { registrableDomain } from '#shared/utils/domain'

/** Map the timestamp verdict onto the local-status vocabulary (ARCHITECTURE.md §28). */
export function localStatusOf(status: ExpirationStatus): LocalStatus {
  switch (status) {
    case 'expires':
      return 'NOT_EXPIRED'
    case 'expired':
      return 'EXPIRED'
    case 'session':
      return 'SESSION'
    default:
      return 'UNKNOWN'
  }
}

/** Stable identity for a cookie: domain + path + name (ARCHITECTURE.md §22). */
export function cookieId(domain: string, path: string, name: string): string {
  return `${domain}|${path}|${name}`
}

/**
 * De-duplicate parsed cookies by identity, normalize expirations, and derive each
 * record's local status. `checkedAt` is captured once by the caller so every row in
 * a batch shares one reference time (results don't drift as the user scrolls).
 *
 * When the same identity appears more than once, the entry with the latest known
 * expiry wins (so a stale duplicate never masks a still-valid cookie), and every
 * source file it came from is recorded.
 */
export function buildRecords(cookies: SourcedCookie[], checkedAtMs: number): CookieRecord[] {
  const checkedAt = new Date(checkedAtMs).toISOString()
  const byId = new Map<string, CookieRecord>()

  for (const cookie of cookies) {
    const id = cookieId(cookie.domain, cookie.path, cookie.name)
    const expiration = normalizeExpiration(cookie.expiresRaw, checkedAtMs)

    const record: CookieRecord = {
      id,
      domain: cookie.domain,
      path: cookie.path,
      name: cookie.name,
      value: cookie.value,
      includeSubdomains: cookie.includeSubdomains,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      localStatus: localStatusOf(expiration.status),
      serverStatus: 'NOT_TESTED',
      expiration,
      expiresAt: expiration.expiresAt,
      daysRemaining: daysUntil(expiration.timestampMs, checkedAtMs),
      checkedAt,
      sources: [cookie.sourceFile].filter(Boolean),
    }

    const existing = byId.get(id)
    if (!existing) {
      byId.set(id, record)
      continue
    }

    // Merge source files across duplicates.
    const sources = Array.from(new Set([...existing.sources, ...record.sources]))
    // Keep whichever copy expires later; a dated cookie beats session/unknown.
    const winner = preferLater(existing, record)
    winner.sources = sources
    byId.set(id, winner)
  }

  return Array.from(byId.values())
}

function rank(record: CookieRecord): number {
  // Dated cookies sort by their timestamp; session/unknown sink below any date.
  return record.expiration.timestampMs ?? -1
}

function preferLater(a: CookieRecord, b: CookieRecord): CookieRecord {
  return rank(b) > rank(a) ? b : a
}

export function buildSummary(
  records: CookieRecord[],
  fileCount: number,
  invalidLines: number,
): AnalysisSummary {
  const summary: AnalysisSummary = {
    files: fileCount,
    cookies: records.length,
    notExpired: 0,
    expired: 0,
    session: 0,
    unknown: 0,
    invalidLines,
    secure: 0,
    httpOnly: 0,
    domains: 0,
  }

  const domains = new Set<string>()
  for (const r of records) {
    if (r.localStatus === 'NOT_EXPIRED') summary.notExpired++
    else if (r.localStatus === 'EXPIRED') summary.expired++
    else if (r.localStatus === 'SESSION') summary.session++
    else summary.unknown++
    if (r.secure) summary.secure++
    if (r.httpOnly) summary.httpOnly++
    domains.add(registrableDomain(r.domain))
  }
  summary.domains = domains.size
  return summary
}

/** Group records by registrable domain, each group carrying its own status tallies. */
export function buildGroups(records: CookieRecord[]): DomainGroup[] {
  const byDomain = new Map<string, DomainGroup>()

  for (const r of records) {
    const key = registrableDomain(r.domain)
    let group = byDomain.get(key)
    if (!group) {
      group = { domain: key, cookies: [], notExpired: 0, expired: 0, session: 0, unknown: 0 }
      byDomain.set(key, group)
    }
    group.cookies.push(r)
    if (r.localStatus === 'NOT_EXPIRED') group.notExpired++
    else if (r.localStatus === 'EXPIRED') group.expired++
    else if (r.localStatus === 'SESSION') group.session++
    else group.unknown++
  }

  // Busiest domains first; alphabetical tiebreak keeps the order stable.
  return Array.from(byDomain.values()).sort(
    (a, b) => b.cookies.length - a.cookies.length || a.domain.localeCompare(b.domain),
  )
}
