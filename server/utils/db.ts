import Database from 'better-sqlite3'
import { dirname, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS site_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  hostname TEXT NOT NULL UNIQUE,
  validation_url TEXT NOT NULL,
  success_type TEXT NOT NULL DEFAULT 'selector'
    CHECK (success_type IN ('url', 'selector', 'response', 'custom')),
  success_value TEXT NULL,
  failure_urls TEXT NULL,
  failure_selectors TEXT NULL,
  timeout_ms INTEGER NOT NULL DEFAULT 15000,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS validated_sessions (
  id TEXT NOT NULL PRIMARY KEY,
  site TEXT NOT NULL,
  platform TEXT NULL,
  validation_url TEXT NOT NULL,
  final_url TEXT NULL,
  http_status INTEGER NULL,
  cookie_count INTEGER NOT NULL DEFAULT 0,
  earliest_expiry TEXT NULL,
  metadata TEXT NULL,
  checked_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  duration_ms INTEGER NULL
);

CREATE INDEX IF NOT EXISTS idx_validated_sessions_site
  ON validated_sessions (site);

CREATE TABLE IF NOT EXISTS validated_session_cookies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  domain TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  local_status TEXT NOT NULL
    CHECK (local_status IN ('NOT_EXPIRED', 'EXPIRED', 'SESSION', 'UNKNOWN')),
  expires_at TEXT NULL,
  FOREIGN KEY (session_id) REFERENCES validated_sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_validated_session_cookies_session
  ON validated_session_cookies (session_id);
`

export type DbParams = unknown[] | Record<string, unknown>
export type DbRunResult = {
  changes: number
  lastInsertRowid: number | bigint
  affectedRows: number
}

declare global {
  // eslint-disable-next-line no-var
  var __cookieValidatorDb: Database.Database | undefined
}

function dbPath(): string {
  try {
    const { db } = useRuntimeConfig()
    return resolve(process.cwd(), db?.path || '.data/cookie-validator.sqlite')
  } catch {
    return resolve(process.cwd(), '.data/cookie-validator.sqlite')
  }
}

export function getDb(): Database.Database {
  if (globalThis.__cookieValidatorDb) return globalThis.__cookieValidatorDb

  const file = dbPath()
  mkdirSync(dirname(file), { recursive: true })
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(SCHEMA)
  // Non-destructive migrations for extra site_profile attributes
  try { db.exec('ALTER TABLE site_profiles ADD COLUMN name TEXT NULL') } catch {}
  try { db.exec('ALTER TABLE site_profiles ADD COLUMN category TEXT NULL') } catch {}
  try { db.exec('ALTER TABLE site_profiles ADD COLUMN required_cookies TEXT NULL') } catch {}
  // Export feature: original source file path + raw Netscape cookie content for file reconstruction
  try { db.exec('ALTER TABLE validated_sessions ADD COLUMN source_file TEXT NULL') } catch {}
  try { db.exec('ALTER TABLE validated_sessions ADD COLUMN raw_cookies_netscape TEXT NULL') } catch {}
  // Folder-based grouping for Validation History
  try { db.exec('ALTER TABLE validated_sessions ADD COLUMN folder_name TEXT NULL') } catch {}
  try { db.exec('ALTER TABLE validated_sessions ADD COLUMN duration_ms INTEGER NULL') } catch {}
  try {
    db.exec(`
      UPDATE validated_sessions
      SET folder_name = substr(source_file, 1, instr(replace(source_file, '\\', '/'), '/') - 1)
      WHERE folder_name IS NULL AND instr(replace(source_file, '\\', '/'), '/') > 0
    `)
  } catch {}
  globalThis.__cookieValidatorDb = db
  return db
}

/** Run a query and return rows for reads, or a small result object for writes. */
export async function dbQuery<T = Record<string, unknown>[]>(
  sql: string,
  params?: DbParams,
): Promise<T> {
  const stmt = getDb().prepare(sql)
  if (stmt.reader) return stmt.all(params ?? []) as T
  const result = stmt.run(params ?? []) as DbRunResult
  return { ...result, affectedRows: result.changes } as T
}

/** Lightweight connectivity check used by the DB health endpoint. */
export async function dbInfo(): Promise<{ database: string; version: string }> {
  const row = getDb().prepare('SELECT sqlite_version() AS version').get() as { version: string }
  return { database: dbPath(), version: `SQLite ${row.version}` }
}
