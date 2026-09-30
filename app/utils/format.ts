/** Absolute date like "Aug 26, 2026" from an ISO string. Deterministic (no now). */
export function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(d)
}

/** Human "time remaining" from a whole-day count (negative = already past). */
export function formatRemaining(days: number | null): string {
  if (days === null) return '—'
  if (days < 0) return 'Expired'
  if (days === 0) return 'Today'
  if (days === 1) return '1 day'
  if (days < 365) return `${days.toLocaleString('en-US')} days`
  const years = days / 365
  return years < 10 ? `${years.toFixed(1)} yr` : `${Math.round(years).toLocaleString('en-US')} yr`
}
