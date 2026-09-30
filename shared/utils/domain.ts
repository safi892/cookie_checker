/**
 * A pragmatic "registrable domain" used only to group cookies in the dashboard
 * (ARCHITECTURE.md §12/§23). This is a heuristic, not a public-suffix-list lookup:
 * it strips a leading dot and keeps the last two labels, widening to three for a
 * short list of common two-part suffixes. Good enough for grouping; it never
 * rewrites the cookie's own domain, which stays exactly as parsed.
 */
const TWO_PART_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'gov.uk', 'ac.uk', 'me.uk',
  'com.au', 'net.au', 'org.au', 'gov.au',
  'co.nz', 'co.jp', 'co.kr', 'co.in', 'co.za',
  'com.br', 'com.cn', 'com.mx', 'com.tr', 'com.sg', 'com.hk',
])

export function registrableDomain(rawDomain: string): string {
  const host = rawDomain.replace(/^\./, '').toLowerCase().trim()
  if (!host || !host.includes('.')) return host || rawDomain

  const labels = host.split('.')
  if (labels.length <= 2) return host

  const lastTwo = labels.slice(-2).join('.')
  if (TWO_PART_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join('.')
  }
  return lastTwo
}
