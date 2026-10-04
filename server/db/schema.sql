-- Cookie Session Validator — SQLite schema (validation-first).
-- Raw cookie VALUES are never persisted. Only metadata is stored.
--
-- The app creates and migrates this schema automatically in server/utils/db.ts.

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
