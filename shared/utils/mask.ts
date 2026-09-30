/**
 * Mask a cookie value for display. Cookie values are credentials (ARCHITECTURE.md
 * §20) and must never be shown in full by default.
 *
 *   short (≤ 6 chars) -> fully dotted, length hidden
 *   longer            -> first 4 … last 3, middle dotted
 */
export function maskValue(value: string): string {
  if (!value) return '—'
  if (value.length <= 6) return '••••'
  return `${value.slice(0, 4)}••••${value.slice(-3)}`
}
