import { randomBytes, createHmac } from 'node:crypto'
import { createSignedToken } from './auth'

export type PlanDuration = '7d' | '30d' | '90d' | '180d' | '1y' | 'lifetime'

export function generateLicenseKey(prefix = 'CK-PRO'): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ' // Base32 unambiguous characters (no 0, 1, I, O)
  function chunk(len: number) {
    const bytes = randomBytes(len)
    let str = ''
    for (let i = 0; i < len; i++) {
      str += chars[bytes[i]! % chars.length]
    }
    return str
  }
  return `${prefix}-${chunk(4)}-${chunk(4)}-${chunk(4)}`
}

export function calculateExpiry(duration: PlanDuration | string, fromDate = new Date()): Date | null {
  const normalized = (duration || '30d').toLowerCase().trim()
  if (normalized === 'lifetime' || normalized === 'never' || normalized === 'perpetual') {
    return null
  }

  const d = new Date(fromDate.getTime())

  // Hours: e.g. "1h", "3h", "6h", "12h"
  if (normalized.endsWith('h')) {
    const hours = parseInt(normalized.slice(0, -1), 10) || 1
    d.setTime(d.getTime() + hours * 60 * 60 * 1000)
    return d
  }

  // Days: e.g. "1d", "3d", "7d", "30d"
  if (normalized.endsWith('d')) {
    const days = parseInt(normalized.slice(0, -1), 10) || 1
    d.setDate(d.getDate() + days)
    return d
  }

  // Weeks: e.g. "1w", "2w"
  if (normalized.endsWith('w')) {
    const weeks = parseInt(normalized.slice(0, -1), 10) || 1
    d.setDate(d.getDate() + weeks * 7)
    return d
  }

  // Months: e.g. "1m", "3m", "1mo"
  if (normalized.endsWith('mo') || normalized.endsWith('m')) {
    const cleanStr = normalized.endsWith('mo') ? normalized.slice(0, -2) : normalized.slice(0, -1)
    const months = parseInt(cleanStr, 10) || 1
    d.setMonth(d.getMonth() + months)
    return d
  }

  // Years: e.g. "1y", "2y"
  if (normalized.endsWith('y')) {
    const years = parseInt(normalized.slice(0, -1), 10) || 1
    d.setFullYear(d.getFullYear() + years)
    return d
  }

  // Default fallback 30 days
  d.setDate(d.getDate() + 30)
  return d
}

export function formatRemainingTime(expiresAt: Date | string | null): string {
  if (!expiresAt) return 'Lifetime'
  const exp = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt
  const diffMs = exp.getTime() - Date.now()
  if (diffMs <= 0) return 'Expired'

  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24))
  const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60))
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60))

  if (days > 0) return `${days}d ${hours}h left`
  if (hours > 0) return `${hours}h ${minutes}m left`
  if (minutes > 0) return `${minutes}m left`
  return '< 1m left'
}

export interface LicenseRecord {
  id: number
  key_code: string
  client_name: string
  plan_duration: string
  max_devices: number
  bound_hwids: string[]
  is_active: boolean
  notes: string | null
  created_at: string
  first_activated_at: string | null
  expires_at: string | null
}
