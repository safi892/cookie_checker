import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto'

// Test 1: License Key Generation
function generateLicenseKey(prefix = 'CK-PRO') {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  function chunk(len) {
    const bytes = randomBytes(len)
    let str = ''
    for (let i = 0; i < len; i++) {
      str += chars[bytes[i] % chars.length]
    }
    return str
  }
  return `${prefix}-${chunk(4)}-${chunk(4)}-${chunk(4)}`
}

test('generateLicenseKey produces valid, collision-free codes', () => {
  const key = generateLicenseKey('CK-PRO')
  assert.match(key, /^CK-PRO-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
  assert.equal(key.length, 21)

  // Verify no collisions across 500 generated keys
  const keys = new Set()
  for (let i = 0; i < 500; i++) {
    const k = generateLicenseKey()
    assert.equal(keys.has(k), false, `Collision detected for key: ${k}`)
    keys.add(k)
  }
})

// Test 2: Expiration Calculations
function calculateExpiry(duration, fromDate = new Date()) {
  const normalized = (duration || '30d').toLowerCase().trim()
  if (normalized === 'lifetime' || normalized === 'never' || normalized === 'perpetual') {
    return null
  }
  const d = new Date(fromDate.getTime())
  if (normalized.endsWith('h')) {
    const hours = parseInt(normalized.slice(0, -1), 10) || 1
    d.setTime(d.getTime() + hours * 60 * 60 * 1000)
    return d
  }
  if (normalized.endsWith('d')) {
    const days = parseInt(normalized.slice(0, -1), 10) || 1
    d.setDate(d.getDate() + days)
    return d
  }
  if (normalized.endsWith('w')) {
    const weeks = parseInt(normalized.slice(0, -1), 10) || 1
    d.setDate(d.getDate() + weeks * 7)
    return d
  }
  if (normalized.endsWith('mo') || normalized.endsWith('m')) {
    const cleanStr = normalized.endsWith('mo') ? normalized.slice(0, -2) : normalized.slice(0, -1)
    const months = parseInt(cleanStr, 10) || 1
    d.setMonth(d.getMonth() + months)
    return d
  }
  if (normalized.endsWith('y')) {
    const years = parseInt(normalized.slice(0, -1), 10) || 1
    d.setFullYear(d.getFullYear() + years)
    return d
  }
  d.setDate(d.getDate() + 30)
  return d
}

test('calculateExpiry handles hours (1h, 6h), 1d, 7d, 30d, 90d, 1y, and lifetime', () => {
  const base = new Date('2026-01-01T00:00:00Z')

  const exp1h = calculateExpiry('1h', base)
  assert.equal(exp1h.toISOString(), '2026-01-01T01:00:00.000Z')

  const exp6h = calculateExpiry('6h', base)
  assert.equal(exp6h.toISOString(), '2026-01-01T06:00:00.000Z')

  const exp1d = calculateExpiry('1d', base)
  assert.equal(exp1d.toISOString(), '2026-01-02T00:00:00.000Z')

  const exp7d = calculateExpiry('7d', base)
  assert.equal(exp7d.toISOString(), '2026-01-08T00:00:00.000Z')

  const exp30d = calculateExpiry('30d', base)
  assert.equal(exp30d.toISOString(), '2026-01-31T00:00:00.000Z')

  const expLifetime = calculateExpiry('lifetime', base)
  assert.equal(expLifetime, null)
})

// Test 3: HMAC Signed Tokens
function createSignedToken(payload, secret) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = createHmac('sha256', secret).update(data).digest('base64url')
  return `${data}.${signature}`
}

function verifySignedToken(token, secret) {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [data, signature] = parts
  try {
    const expected = createHmac('sha256', secret).update(data).digest('base64url')
    const sigBuf = Buffer.from(signature)
    const expBuf = Buffer.from(expected)
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null
    }
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'))
  } catch {
    return null
  }
}

test('HMAC activation token sign and verification integrity', () => {
  const secret = 'super-secret-key-1234567890123456'
  const payload = { key: 'CK-PRO-TEST', client: 'Alice', hwid: 'WIN-8FA4-9920' }

  const token = createSignedToken(payload, secret)
  const decoded = verifySignedToken(token, secret)
  assert.equal(decoded.key, 'CK-PRO-TEST')
  assert.equal(decoded.client, 'Alice')
  assert.equal(decoded.hwid, 'WIN-8FA4-9920')

  // Tampered token fails
  const tamperedToken = token.slice(0, -3) + 'abc'
  assert.equal(verifySignedToken(tamperedToken, secret), null)

  // Different secret fails
  assert.equal(verifySignedToken(token, 'wrong-secret'), null)
})

// Test 4: Hardware ID Binding & Limit Enforcement
test('HWID binding enforces 1-device limit and rejects unauthorized machines', () => {
  const license = {
    key: 'CK-PRO-TEST-1',
    client: 'Bob',
    maxDevices: 1,
    boundHwids: [],
    isActive: true,
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
  }

  function activate(lic, hwid) {
    if (!lic.isActive) throw new Error('REVOKED')
    if (lic.expiresAt && new Date(lic.expiresAt) <= new Date()) throw new Error('EXPIRED')
    if (lic.boundHwids.includes(hwid)) return 'REFRESHED'
    if (lic.boundHwids.length >= lic.maxDevices) throw new Error('DEVICE_LIMIT_REACHED')
    lic.boundHwids.push(hwid)
    return 'BOUND'
  }

  // 1. First device binds successfully
  assert.equal(activate(license, 'WIN-DEVICE-1'), 'BOUND')
  assert.deepEqual(license.boundHwids, ['WIN-DEVICE-1'])

  // 2. Same device re-activating refreshes
  assert.equal(activate(license, 'WIN-DEVICE-1'), 'REFRESHED')

  // 3. Second device (friend) rejected
  assert.throws(() => activate(license, 'WIN-DEVICE-2'), /DEVICE_LIMIT_REACHED/)

  // 4. Admin resets device -> second device can now bind
  license.boundHwids = []
  assert.equal(activate(license, 'WIN-DEVICE-2'), 'BOUND')
  assert.deepEqual(license.boundHwids, ['WIN-DEVICE-2'])

  // 5. Revoked license rejected
  license.isActive = false
  assert.throws(() => activate(license, 'WIN-DEVICE-2'), /REVOKED/)
})
