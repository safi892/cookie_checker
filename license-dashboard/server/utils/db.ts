import Database from 'better-sqlite3'
import { dirname, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import type { LicenseRecord } from './license'

let sqliteDb: Database.Database | null = null

function getSqliteDb(): Database.Database {
  if (!sqliteDb) {
    const config = useRuntimeConfig()
    const dbPath = resolve((config.sqlitePath as string) || '.data/licenses.sqlite')
    mkdirSync(dirname(dbPath), { recursive: true })

    sqliteDb = new Database(dbPath)
    sqliteDb.pragma('journal_mode = WAL')
    sqliteDb.pragma('foreign_keys = ON')

    // Initialize SQLite schema automatically
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS licenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_code TEXT UNIQUE NOT NULL,
        client_name TEXT NOT NULL,
        plan_duration TEXT NOT NULL DEFAULT '30d',
        max_devices INTEGER NOT NULL DEFAULT 1,
        bound_hwids TEXT NOT NULL DEFAULT '[]',
        is_active INTEGER NOT NULL DEFAULT 1,
        notes TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        first_activated_at TEXT,
        expires_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_licenses_key_code ON licenses(key_code);
    `)
  }
  return sqliteDb
}

export function isUsingMemoryDb(): boolean {
  return false
}

export async function dbGetAllLicenses(): Promise<LicenseRecord[]> {
  const db = getSqliteDb()
  const rows = db.prepare('SELECT * FROM licenses ORDER BY id DESC').all() as Array<Record<string, unknown>>
  return rows.map(mapSqliteRowToLicense)
}

export async function dbGetLicenseByKey(key: string): Promise<LicenseRecord | null> {
  const db = getSqliteDb()
  const normKey = key.trim().toUpperCase()
  const row = db.prepare('SELECT * FROM licenses WHERE UPPER(key_code) = ? LIMIT 1').get(normKey) as Record<string, unknown> | undefined
  if (!row) return null
  return mapSqliteRowToLicense(row)
}

export async function dbGetLicenseById(id: number): Promise<LicenseRecord | null> {
  const db = getSqliteDb()
  const row = db.prepare('SELECT * FROM licenses WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined
  if (!row) return null
  return mapSqliteRowToLicense(row)
}

export async function dbCreateLicense(data: {
  key_code: string
  client_name: string
  plan_duration: string
  max_devices: number
  notes?: string | null
}): Promise<LicenseRecord> {
  const db = getSqliteDb()
  const stmt = db.prepare(`
    INSERT INTO licenses (key_code, client_name, plan_duration, max_devices, notes)
    VALUES (?, ?, ?, ?, ?)
  `)
  const info = stmt.run(data.key_code, data.client_name, data.plan_duration, data.max_devices, data.notes || null)
  const created = await dbGetLicenseById(Number(info.lastInsertRowid))
  if (!created) throw new Error('Failed to retrieve created license')
  return created
}

export async function dbToggleLicenseStatus(id: number, isActive: boolean): Promise<LicenseRecord | null> {
  const db = getSqliteDb()
  db.prepare('UPDATE licenses SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, id)
  return dbGetLicenseById(id)
}

export async function dbResetLicenseHwids(id: number): Promise<LicenseRecord | null> {
  const db = getSqliteDb()
  db.prepare("UPDATE licenses SET bound_hwids = '[]' WHERE id = ?").run(id)
  return dbGetLicenseById(id)
}

export async function dbDeleteLicense(id: number): Promise<boolean> {
  const db = getSqliteDb()
  const info = db.prepare('DELETE FROM licenses WHERE id = ?').run(id)
  return info.changes > 0
}

export async function dbActivateLicenseHwid(
  id: number,
  hwid: string,
  expiresAt: Date | null
): Promise<LicenseRecord | null> {
  const db = getSqliteDb()
  const current = await dbGetLicenseById(id)
  if (!current) return null

  const hwids = current.bound_hwids || []
  if (!hwids.includes(hwid)) {
    hwids.push(hwid)
  }

  const firstActivatedAt = current.first_activated_at || new Date().toISOString()
  const expiresAtStr = expiresAt ? expiresAt.toISOString() : null

  db.prepare(`
    UPDATE licenses 
    SET bound_hwids = ?,
        first_activated_at = ?,
        expires_at = ?
    WHERE id = ?
  `).run(JSON.stringify(hwids), firstActivatedAt, expiresAtStr, id)

  return dbGetLicenseById(id)
}

function mapSqliteRowToLicense(row: Record<string, unknown>): LicenseRecord {
  let boundHwids: string[] = []
  try {
    if (typeof row.bound_hwids === 'string') {
      boundHwids = JSON.parse(row.bound_hwids)
    } else if (Array.isArray(row.bound_hwids)) {
      boundHwids = row.bound_hwids as string[]
    }
  } catch {
    boundHwids = []
  }

  return {
    id: Number(row.id),
    key_code: String(row.key_code),
    client_name: String(row.client_name),
    plan_duration: String(row.plan_duration),
    max_devices: Number(row.max_devices),
    bound_hwids: boundHwids,
    is_active: Boolean(row.is_active),
    notes: row.notes ? String(row.notes) : null,
    created_at: String(row.created_at),
    first_activated_at: row.first_activated_at ? String(row.first_activated_at) : null,
    expires_at: row.expires_at ? String(row.expires_at) : null,
  }
}
