/** ISO string -> SQLite-friendly UTC datetime, or null for empty/invalid input. */
export function toSqlDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toISOString().slice(0, 19).replace('T', ' ')
}
