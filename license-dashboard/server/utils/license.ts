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
  if (normalized.endsWith('d')) {
    const days = parseInt(normalized.slice(0, -1), 10) || 30
    d.setDate(d.getDate() + days)
    return d
  }
  if (normalized.endsWith('m')) {
    const months = parseInt(normalized.slice(0, -1), 10) || 1
    d.setMonth(d.getMonth() + months)
    return d
  }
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
  if (days > 0) return `${days}d ${hours}h left`
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60))
  return `${hours}h ${minutes}m left`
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
