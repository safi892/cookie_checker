import type { ParseIssue, SourcedCookie } from '#shared/types/cookies'

export interface ParseResult {
  cookies: SourcedCookie[]
  issues: ParseIssue[]
}

export interface ParsedLineResult {
  cookie?: SourcedCookie
  cookies?: SourcedCookie[]
  issue?: ParseIssue
}

/** Marker some tools prepend to httpOnly cookies instead of a plain domain. */
const HTTPONLY_PREFIX = '#HttpOnly_'

/** Keep diagnostics useful without ever echoing a cookie line or value. */
function snippet(): string {
  return '[cookie line hidden]'
}

/** Sanitize cookie tokens by stripping CRLF, null bytes, and Unicode BOM to prevent injection. */
export function sanitizeCookieToken(str: string): string {
  return str.replace(/[\r\n\0\uFEFF\uFFFE]/g, '').trim()
}

/** Sanitize cookie values by stripping control newlines and un-quoting if wrapped. */
export function sanitizeCookieValue(str: string): string {
  let val = str.replace(/[\r\n\0\uFEFF\uFFFE]/g, '')
  if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
    val = val.slice(1, -1)
  }
  return val
}

/**
 * Normalizes a domain and enforces host-only vs subdomain semantics.
 * - When includeSubdomains is false: strips leading dots so it matches only the exact host.
 * - When includeSubdomains is true: ensures leading dot for subdomain matching.
 */
export function normalizeCookieDomain(domain: string, includeSubdomains: boolean): string {
  let d = sanitizeCookieToken(domain).toLowerCase()
  // Remove port if present
  d = d.replace(/:\d+$/, '')
  if (!includeSubdomains) {
    // Host-only cookie: must not start with a dot
    return d.replace(/^\.+/, '')
  }
  // Subdomain-inclusive cookie: must start with a single dot
  return d.startsWith('.') ? d : `.${d}`
}

/** RFC 6265 compliant cookie path normalizer: defaults to '/', ensures leading '/'. */
export function normalizeCookiePath(path: string): string {
  const p = sanitizeCookieToken(path)
  if (!p || p === '/') return '/'
  return p.startsWith('/') ? p : `/${p}`
}

/** Checks whether a string conforms to a valid hostname, domain, or IP. */
export function isValidDomain(domain: string): boolean {
  let clean = domain.trim().toLowerCase()
  if (!clean) return false
  if (clean.startsWith('.')) clean = clean.slice(1)
  clean = clean.replace(/:\d+$/, '') // strip port

  if (clean === 'localhost') return true
  // IPv4 check
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(clean)) return true

  // Standard domain check (must contain at least one dot, valid DNS chars)
  return /^[a-z0-9](?:[a-z0-9-_]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-_]{0,61}[a-z0-9])?)+$/i.test(clean)
}

/** Checks whether a string represents a boolean flag in cookie exports. */
export function isBooleanFlag(val: string): boolean {
  return /^(?:true|false|1|0|yes|no|t|f)$/i.test(val.trim())
}

/** Parses a boolean flag value into a boolean. */
export function parseBooleanFlag(val: string): boolean {
  return /^(?:true|1|yes|t)$/i.test(val.trim())
}

/**
 * Identifies non-cookie metadata, checker bot headers, and table border noise.
 */
export function isNonCookieNoiseLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed) return true

  // Box drawing characters and ASCII table borders
  const firstChar = trimmed[0]
  if (
    firstChar === '┌' ||
    firstChar === '└' ||
    firstChar === '├' ||
    firstChar === '│' ||
    firstChar === '─' ||
    firstChar === '┼' ||
    firstChar === '═' ||
    firstChar === '║' ||
    firstChar === '╒' ||
    firstChar === '╘'
  ) {
    return true
  }

  if (
    trimmed.startsWith('+---') ||
    trimmed.startsWith('|---') ||
    trimmed.startsWith('+===') ||
    trimmed.startsWith('|===') ||
    trimmed.startsWith('---')
  ) {
    return true
  }

  // Section headers like [Socials], [Steam], [Honkai: Star Rail]
  if (/^\[[^\]\t]+\]$/.test(trimmed)) {
    return true
  }

  // Bullet / list prefixes
  if (
    trimmed.startsWith('–') ||
    trimmed.startsWith('—') ||
    trimmed.startsWith('•') ||
    trimmed.startsWith('* ')
  ) {
    return true
  }

  // Web URLs
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return true
  }

  // Known checker banners
  if (
    trimmed === 'Simple Checker' ||
    trimmed.startsWith('Simple Checker ') ||
    trimmed.toLowerCase().includes('t.me/')
  ) {
    return true
  }

  // Common stealer / checker key-value metadata prefixes
  if (
    /^(?:email|password|username|country|currency|payments|cookies|account id|hwid|ip|user-agent|log date|total coins)\s*:/i.test(
      trimmed,
    )
  ) {
    return true
  }

  // Numbered list items like "1. 2026-06-05 16:01:41 | ..."
  if (/^\d+\.\s+\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return true
  }

  return false
}

/**
 * Safely parse a JSON string containing cookies in any standard representation:
 * 1. Array of cookie objects (Cookie-Editor, EditThisCookie, J2TEAM, Puppeteer)
 * 2. Playwright / Puppeteer storage state: { cookies: [ ... ] }
 * 3. Single cookie object: { name, value, domain, ... }
 */
export function parseJsonCookies(text: string, file = ''): SourcedCookie[] | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) {
    return null
  }

  let data: unknown
  try {
    data = JSON.parse(trimmed)
  } catch {
    return null
  }

  let cookieArray: any[] = []
  if (Array.isArray(data)) {
    cookieArray = data
  } else if (data && typeof data === 'object') {
    const obj = data as Record<string, any>
    if (Array.isArray(obj.cookies)) {
      cookieArray = obj.cookies
    } else if (obj.name && (obj.value !== undefined || obj.domain !== undefined)) {
      cookieArray = [obj]
    } else {
      return null
    }
  } else {
    return null
  }

  const results: SourcedCookie[] = []
  for (let i = 0; i < cookieArray.length; i++) {
    const raw = cookieArray[i]
    if (!raw || typeof raw !== 'object') continue

    const name = sanitizeCookieToken(String(raw.name ?? ''))
    if (!name) continue

    const rawDomain = sanitizeCookieToken(String(raw.domain ?? raw.host ?? ''))
    if (!rawDomain) continue

    const value = sanitizeCookieValue(String(raw.value ?? ''))
    const path = normalizeCookiePath(String(raw.path ?? '/'))
    const secure = Boolean(raw.secure)
    const httpOnly = Boolean(raw.httpOnly)

    let includeSubdomains: boolean
    if (raw.hostOnly !== undefined) {
      includeSubdomains = !raw.hostOnly
    } else if (raw.includeSubdomains !== undefined) {
      includeSubdomains = Boolean(raw.includeSubdomains)
    } else {
      includeSubdomains = rawDomain.startsWith('.')
    }

    let expiresRaw = '0'
    if (!raw.session) {
      const expVal = raw.expirationDate ?? raw.expires ?? raw.expiry
      if (expVal !== undefined && expVal !== null) {
        expiresRaw = String(expVal)
      }
    }

    results.push({
      domain: normalizeCookieDomain(rawDomain, includeSubdomains),
      includeSubdomains,
      path,
      secure,
      httpOnly,
      expiresRaw,
      name,
      value,
      sourceFile: file,
      lineNumber: i + 1,
    })
  }

  return results.length > 0 ? results : null
}

/**
 * Parse an RFC 6265 HTTP `Set-Cookie:` response header.
 * Example:
 * Set-Cookie: session=xyz; Domain=.kick.com; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Secure; HttpOnly; SameSite=Lax
 */
export function parseSetCookieHeader(
  header: string,
  defaultDomain = 'localhost',
  file = '',
  lineNumber = 1,
): SourcedCookie | null {
  let text = header.trim()
  if (text.toLowerCase().startsWith('set-cookie:')) {
    text = text.slice(11).trim()
  }

  const parts = text.split(';')
  const firstPart = parts[0]?.trim() ?? ''
  const eqIdx = firstPart.indexOf('=')
  if (eqIdx === -1) return null

  const rawName = firstPart.slice(0, eqIdx)
  const rawValue = firstPart.slice(eqIdx + 1)
  const name = sanitizeCookieToken(rawName)
  const value = sanitizeCookieValue(rawValue)
  if (!name) return null

  let domain = defaultDomain
  let path = '/'
  let secure = false
  let httpOnly = false
  let expiresRaw = '0'
  let includeSubdomains = false

  for (let i = 1; i < parts.length; i++) {
    const part = parts[i]?.trim() ?? ''
    if (!part) continue

    const pEq = part.indexOf('=')
    const key = (pEq === -1 ? part : part.slice(0, pEq)).trim().toLowerCase()
    const val = pEq === -1 ? '' : part.slice(pEq + 1).trim()

    if (key === 'domain' && val) {
      domain = val
      includeSubdomains = val.startsWith('.')
    } else if (key === 'path' && val) {
      path = val
    } else if (key === 'secure') {
      secure = true
    } else if (key === 'httponly') {
      httpOnly = true
    } else if (key === 'expires' && val) {
      expiresRaw = val
    } else if (key === 'max-age' && val && expiresRaw === '0') {
      const maxAgeSec = parseInt(val, 10)
      if (!isNaN(maxAgeSec)) {
        expiresRaw = String(Math.floor(Date.now() / 1000) + maxAgeSec)
      }
    }
  }

  return {
    domain: normalizeCookieDomain(domain, includeSubdomains),
    includeSubdomains,
    path: normalizeCookiePath(path),
    secure,
    httpOnly,
    expiresRaw,
    name,
    value,
    sourceFile: file,
    lineNumber,
  }
}

/**
 * Parse standard HTTP `Cookie: name=value; name2=value2` strings.
 */
export function parseCookieHeaderString(
  header: string,
  defaultDomain = 'localhost',
  defaultPath = '/',
  file = '',
  lineNumber = 1,
): SourcedCookie[] {
  let text = header.trim()
  if (text.toLowerCase().startsWith('cookie:')) {
    text = text.slice(7).trim()
  }

  const pairs = text.split(';')
  const cookies: SourcedCookie[] = []

  for (const pair of pairs) {
    const trimmed = pair.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx === -1) continue

    const rawName = trimmed.slice(0, eqIdx)
    const rawValue = trimmed.slice(eqIdx + 1)
    const name = sanitizeCookieToken(rawName)
    const value = sanitizeCookieValue(rawValue)

    if (!name) continue

    cookies.push({
      domain: normalizeCookieDomain(defaultDomain, false),
      includeSubdomains: false,
      path: normalizeCookiePath(defaultPath),
      secure: false,
      httpOnly: false,
      expiresRaw: '0',
      name,
      value,
      sourceFile: file,
      lineNumber,
    })
  }

  return cookies
}

/**
 * Parse a Netscape/`cookies.txt` export, JSON cookie export, or standard cookie string line.
 */
export function parseNetscapeCookies(text: string, file = ''): ParseResult {
  if (!text || !text.trim()) return { cookies: [], issues: [] }

  // Strip leading UTF-8 BOM
  let content = text
  if (content.charCodeAt(0) === 0xFEFF || content.charCodeAt(0) === 0xFFFE) {
    content = content.slice(1)
  }

  // 1. Check if entire file is a JSON cookie export (Cookie-Editor, EditThisCookie, Playwright)
  const trimmed = content.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const jsonCookies = parseJsonCookies(trimmed, file)
    if (jsonCookies && jsonCookies.length > 0) {
      return { cookies: jsonCookies, issues: [] }
    }
  }

  // 2. Fall back to line-by-line parsing
  const cookies: SourcedCookie[] = []
  const issues: ParseIssue[] = []

  const lines = content.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (line === undefined) continue
    const result = parseNetscapeLine(line, file, index + 1)
    if (result.cookie) cookies.push(result.cookie)
    if (result.cookies) cookies.push(...result.cookies)
    if (result.issue) issues.push(result.issue)
  }

  return { cookies, issues }
}

/** Parse one line so folder imports can stream without materializing whole files. */
export function parseNetscapeLine(line: string, file = '', lineNumber = 1): ParsedLineResult {
  if (line.trim() === '') return {}

  let working = line
  // Strip BOM from line if present
  if (working.charCodeAt(0) === 0xFEFF || working.charCodeAt(0) === 0xFFFE) {
    working = working.slice(1)
  }
  if (working.trim() === '') return {}

  // 1. Check if line is a single JSON cookie object (e.g. NDJSON or JSON line)
  const trimmedWorking = working.trim()
  if (trimmedWorking.startsWith('{') && trimmedWorking.endsWith('}')) {
    const jsonCookie = parseJsonCookies(trimmedWorking, file)
    if (jsonCookie && jsonCookie.length > 0) {
      return { cookie: jsonCookie[0] }
    }
  }

  let httpOnly = false

  // 2. Check comments & HttpOnly prefixes
  if (working.startsWith('#')) {
    const lower = working.toLowerCase()
    if (lower.startsWith(HTTPONLY_PREFIX.toLowerCase())) {
      httpOnly = true
      working = working.slice(HTTPONLY_PREFIX.length)
    } else if (lower.startsWith('#httponly\t')) {
      httpOnly = true
      working = working.slice(10)
    } else if (lower.startsWith('#httponly.')) {
      httpOnly = true
      working = working.slice(9)
    } else {
      return {}
    }
  }

  // 3. Check RFC 6265 HTTP Set-Cookie header
  if (working.toLowerCase().startsWith('set-cookie:')) {
    const setCookie = parseSetCookieHeader(working, 'localhost', file, lineNumber)
    if (setCookie) return { cookie: setCookie }
  }

  const hasTab = working.includes('\t')

  // 4. Check standard HTTP Cookie: name=value; string
  if (!hasTab && (working.toLowerCase().startsWith('cookie:') || (working.includes(';') && working.includes('=')))) {
    const trimmed = working.trim()
    if (
      trimmed.toLowerCase().startsWith('cookie:') ||
      /^(?:[^;\s=]+=[^;]*(?:;\s*[^;\s=]+=[^;]*)*)$/.test(trimmed)
    ) {
      const parsedCookies = parseCookieHeaderString(working, 'localhost', '/', file, lineNumber)
      if (parsedCookies.length > 0) {
        return { cookies: parsedCookies }
      }
    }
  }

  // 5. Fast discard of obvious checker/stealer noise and table lines
  if (isNonCookieNoiseLine(working)) {
    return {}
  }

  // 6. Netscape Tab-Separated line
  if (hasTab) {
    const parts = working.split('\t')
    if (parts.length < 6) {
      return {
        issue: {
          file,
          lineNumber,
          snippet: snippet(),
          code: 'PARSE_INVALID_FIELD_COUNT',
          reason: `Expected 7 fields, found ${parts.length}`,
          recoverable: true,
        },
      }
    }

    const [rawDomain, includeSub, rawPath, secure, expires, rawName, ...rest] = parts
    const rawValue = rest.join('\t')

    const domain = sanitizeCookieToken(rawDomain ?? '')
    const name = sanitizeCookieToken(rawName ?? '')
    const value = sanitizeCookieValue(rawValue)

    if (!domain || !name) {
      return {
        issue: {
          file,
          lineNumber,
          snippet: snippet(),
          code: 'PARSE_MISSING_IDENTITY',
          reason: 'Missing domain or cookie name',
          recoverable: true,
        },
      }
    }

    const includeSubdomains = parseBooleanFlag(includeSub ?? '')
    const secureFlag = parseBooleanFlag(secure ?? '')

    return {
      cookie: {
        domain: normalizeCookieDomain(domain, includeSubdomains),
        includeSubdomains,
        path: normalizeCookiePath(rawPath ?? '/'),
        secure: secureFlag,
        httpOnly,
        expiresRaw: (expires ?? '').trim(),
        name,
        value,
        sourceFile: file,
        lineNumber,
      },
    }
  }

  // 7. Netscape Space-Separated line (with strict signature validation)
  const parts = working.trim().split(/\s+/)
  const isSpaceNetscape =
    parts.length >= 6 &&
    isValidDomain(parts[0] ?? '') &&
    isBooleanFlag(parts[1] ?? '') &&
    (parts[2] ?? '').startsWith('/') &&
    isBooleanFlag(parts[3] ?? '') &&
    /^-?\d+(?:\.\d+)?$/.test((parts[4] ?? '').trim())

  if (isSpaceNetscape) {
    const [rawDomain, includeSub, rawPath, secure, expires, rawName, ...rest] = parts
    const rawValue = rest.join(' ')

    const domain = sanitizeCookieToken(rawDomain ?? '')
    const name = sanitizeCookieToken(rawName ?? '')
    const value = sanitizeCookieValue(rawValue)

    const includeSubdomains = parseBooleanFlag(includeSub ?? '')
    const secureFlag = parseBooleanFlag(secure ?? '')

    return {
      cookie: {
        domain: normalizeCookieDomain(domain, includeSubdomains),
        includeSubdomains,
        path: normalizeCookiePath(rawPath ?? '/'),
        secure: secureFlag,
        httpOnly,
        expiresRaw: (expires ?? '').trim(),
        name,
        value,
        sourceFile: file,
        lineNumber,
      },
    }
  }

  // Non-matching lines that are not noise: report invalid field count
  return {
    issue: {
      file,
      lineNumber,
      snippet: snippet(),
      code: 'PARSE_INVALID_FIELD_COUNT',
      reason: `Expected 7 fields, found ${parts.length}`,
      recoverable: true,
    },
  }
}
