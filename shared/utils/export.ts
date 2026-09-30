import type { CookieRecord } from '#shared/types/cookies'

/**
 * Fields exported to JSON/CSV. Deliberately excludes the raw cookie value —
 * exports carry metadata only (ARCHITECTURE.md §16). One row per cookie identity.
 */
export interface ExportRow {
  domain: string
  name: string
  path: string
  localStatus: string
  serverStatus: string
  secure: boolean
  httpOnly: boolean
  includeSubdomains: boolean
  expiresAt: string | null
  daysRemaining: number | null
  timestampUnit: string | null
  rawExpiration: string
  sources: string
  checkedAt: string
}

export function toExportRows(records: CookieRecord[]): ExportRow[] {
  return records.map((r) => ({
    domain: r.domain,
    name: r.name,
    path: r.path,
    localStatus: r.localStatus,
    serverStatus: r.serverStatus,
    secure: r.secure,
    httpOnly: r.httpOnly,
    includeSubdomains: r.includeSubdomains,
    expiresAt: r.expiresAt,
    daysRemaining: r.daysRemaining,
    timestampUnit: r.expiration.unit,
    rawExpiration: r.expiration.raw,
    sources: r.sources.join('; '),
    checkedAt: r.checkedAt,
  }))
}

export function toJson(records: CookieRecord[]): string {
  return JSON.stringify(toExportRows(records), null, 2)
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value)
  // Quote when the cell contains a comma, quote, or newline; double inner quotes.
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(records: CookieRecord[]): string {
  const rows = toExportRows(records)
  const headers = Object.keys(
    rows[0] ?? {
      domain: '', name: '', path: '', localStatus: '', serverStatus: '',
      secure: '', httpOnly: '', includeSubdomains: '', expiresAt: '',
      daysRemaining: '', timestampUnit: '', rawExpiration: '', sources: '', checkedAt: '',
    },
  ) as (keyof ExportRow)[]

  const lines = [headers.join(',')]
  for (const row of rows) {
    lines.push(headers.map((h) => csvCell(row[h])).join(','))
  }
  return lines.join('\n')
}
