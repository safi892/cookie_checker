import { RECIPE_CATALOG } from '../data/recipe-catalog'
import type { RecipeDefinition } from '#shared/types/recipe'
import { dbQuery, type DbRunResult } from './db'

/** How to test whether a site still accepts a session (ARCHITECTURE.md §10). */
export interface SiteProfile {
  hostname: string
  name?: string
  category?: string
  validationUrl: string
  successType: 'url' | 'selector' | 'response' | 'custom' | 'generic'
  successValue: string | null
  failureUrls: string[]
  failureSelectors: string[]
  requiredCookies?: string[]
  timeoutMs: number
  /** 'profile' = exact per-site check; 'generic' = best-effort heuristic check. */
  mode: 'profile' | 'generic'
}

/**
 * A fallback profile for a known platform adapter without an exact database recipe.
 * Unknown sites are rejected by the validation runner instead of receiving this
 * profile, so the generic path cannot silently expand the validation scope.
 */
export function genericProfile(site: string): SiteProfile {
  return {
    hostname: site,
    validationUrl: `https://${site}/`,
    successType: 'generic',
    successValue: null,
    failureUrls: [],
    failureSelectors: [],
    // Heavy SPAs (Netflix, TikTok…) can be slow to load; give navigation room. If it
    // still times out, the pipeline records TIMEOUT and moves to the next record.
    timeoutMs: 30000,
    mode: 'generic',
  }
}

function parseList(raw: unknown): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(String(raw))
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return String(raw).split(',').map((s) => s.trim()).filter(Boolean)
  }
}

/**
 * Look up the profile for a site:
 * 1. Checks SQLite `site_profiles` (custom user-added profiles).
 * 2. Falls back to pre-verified `RECIPE_CATALOG` community recipes.
 * 3. Returns null if untestable.
 */
export async function getProfile(site: string): Promise<SiteProfile | null> {
  const cleanSite = (site || '').toLowerCase().trim().replace(/^\./, '')
  if (!cleanSite) return null

  // 1. Check local SQLite custom profiles
  try {
    const rows = await dbQuery<Record<string, any>[]>(
      `SELECT hostname, name, category, validation_url, success_type, success_value,
              failure_urls, failure_selectors, required_cookies, timeout_ms
       FROM site_profiles WHERE hostname = ? LIMIT 1`,
      [cleanSite],
    )
    const row = rows[0]
    if (row) {
      return {
        hostname: row.hostname,
        name: row.name || undefined,
        category: row.category || undefined,
        validationUrl: row.validation_url,
        successType: row.success_type,
        successValue: row.success_value,
        failureUrls: parseList(row.failure_urls),
        failureSelectors: parseList(row.failure_selectors),
        requiredCookies: parseList(row.required_cookies),
        timeoutMs: row.timeout_ms ?? 15000,
        mode: 'profile',
      }
    }
  } catch {
    // Database read fallback
  }

  // 2. Check built-in recipe catalog
  const match = RECIPE_CATALOG.find((r) => {
    const target = r.hostname.toLowerCase()
    if (target === cleanSite) return true
    if (r.aliases && r.aliases.some((a) => a.toLowerCase() === cleanSite)) return true
    if (cleanSite.endsWith(`.${target}`)) return true
    return false
  })

  if (match) {
    return {
      hostname: match.hostname,
      name: match.name,
      category: match.category,
      validationUrl: match.validationUrl,
      successType: match.successType,
      successValue: match.successValue,
      failureUrls: match.failureUrls ?? [],
      failureSelectors: match.failureSelectors ?? [],
      requiredCookies: match.requiredCookies ?? [],
      timeoutMs: match.timeoutMs ?? 15000,
      mode: 'profile',
    }
  }

  return null
}

/** Save or update a site profile in SQLite. */
export async function saveCustomProfile(recipe: RecipeDefinition): Promise<void> {
  const cleanHost = recipe.hostname.toLowerCase().trim().replace(/^\./, '')
  await dbQuery(
    `INSERT INTO site_profiles
       (hostname, name, category, validation_url, success_type, success_value,
        failure_urls, failure_selectors, required_cookies, timeout_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(hostname) DO UPDATE SET
       name = excluded.name,
       category = excluded.category,
       validation_url = excluded.validation_url,
       success_type = excluded.success_type,
       success_value = excluded.success_value,
       failure_urls = excluded.failure_urls,
       failure_selectors = excluded.failure_selectors,
       required_cookies = excluded.required_cookies,
       timeout_ms = excluded.timeout_ms`,
    [
      cleanHost,
      recipe.name || cleanHost,
      recipe.category || 'other',
      recipe.validationUrl,
      recipe.successType,
      recipe.successValue,
      JSON.stringify(recipe.failureUrls ?? []),
      JSON.stringify(recipe.failureSelectors ?? []),
      JSON.stringify(recipe.requiredCookies ?? []),
      recipe.timeoutMs ?? 15000,
    ],
  )
}

/** Delete a custom profile from SQLite. */
export async function deleteCustomProfile(hostname: string): Promise<boolean> {
  const cleanHost = hostname.toLowerCase().trim().replace(/^\./, '')
  const res = await dbQuery<DbRunResult>(`DELETE FROM site_profiles WHERE hostname = ?`, [cleanHost])
  return (res.affectedRows || res.changes) > 0
}

/** List all available site profiles (custom DB entries + catalog entries). */
export async function listAllProfiles(): Promise<RecipeDefinition[]> {
  let dbRows: Record<string, any>[] = []
  try {
    dbRows = await dbQuery<Record<string, any>[]>(
      `SELECT hostname, name, category, validation_url, success_type, success_value,
              failure_urls, failure_selectors, required_cookies, timeout_ms
       FROM site_profiles ORDER BY hostname ASC`,
    )
  } catch {
    dbRows = []
  }

  const dbHostnames = new Set(dbRows.map((r) => r.hostname.toLowerCase()))
  const results: RecipeDefinition[] = dbRows.map((row) => ({
    hostname: row.hostname,
    name: row.name || row.hostname,
    category: row.category || 'other',
    validationUrl: row.validation_url,
    successType: row.success_type,
    successValue: row.success_value,
    failureUrls: parseList(row.failure_urls),
    failureSelectors: parseList(row.failure_selectors),
    requiredCookies: parseList(row.required_cookies),
    timeoutMs: row.timeout_ms ?? 15000,
    isBuiltin: false,
  }))

  for (const item of RECIPE_CATALOG) {
    if (!dbHostnames.has(item.hostname.toLowerCase())) {
      results.push({ ...item, isBuiltin: true })
    }
  }

  return results
}

/** Idempotently seed the built-in demo profile pointing at /api/demo/account. */
export async function seedDemoProfile(): Promise<void> {
  const { public: pub } = useRuntimeConfig()
  const base = (pub.siteUrl || 'http://localhost:3000').replace(/\/$/, '')
  await dbQuery(
    `INSERT INTO site_profiles
       (hostname, validation_url, success_type, success_value, failure_selectors, timeout_ms)
     VALUES ('localhost', ?, 'selector', '[data-user-menu]', ?, 15000)
     ON CONFLICT(hostname) DO UPDATE SET
       validation_url = excluded.validation_url,
       success_type = excluded.success_type,
       success_value = excluded.success_value,
       failure_selectors = excluded.failure_selectors`,
    [`${base}/api/demo/account`, JSON.stringify(['[data-login]'])],
  )
}
