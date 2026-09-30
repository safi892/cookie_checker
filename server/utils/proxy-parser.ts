import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { ProxyItem, ProxyProtocol } from '#shared/types/proxy'

/**
 * Parse a single proxy line into a normalized ProxyItem.
 *
 * Supported formats:
 * - `http://user:pass@host:port`
 * - `socks5://user:pass@host:port`
 * - `host:port:user:pass` (common standard from proxy providers)
 * - `user:pass@host:port`
 * - `host:port` (defaults to http)
 * - `socks5://host:port`
 */
export function parseProxyLine(rawLine: string): ProxyItem | null {
  let line = (rawLine || '').trim()
  if (!line) return null

  // Skip comments
  if (line.startsWith('#') || line.startsWith('//')) return null

  // Strip wrapping quotes if present
  if ((line.startsWith('"') && line.endsWith('"')) || (line.startsWith("'") && line.endsWith("'"))) {
    line = line.slice(1, -1).trim()
  }

  let protocol: ProxyProtocol = 'http'
  if (line.toLowerCase().startsWith('socks5://')) {
    protocol = 'socks5'
    line = line.slice(9).trim()
  } else if (line.toLowerCase().startsWith('socks4://')) {
    protocol = 'socks4'
    line = line.slice(9).trim()
  } else if (line.toLowerCase().startsWith('https://')) {
    protocol = 'https'
    line = line.slice(8).trim()
  } else if (line.toLowerCase().startsWith('http://')) {
    protocol = 'http'
    line = line.slice(7).trim()
  } else if (line.includes('://')) {
    return null
  }

  let host = ''
  let port = 0
  let username = ''
  let password = ''

  // 1. Check for standard 4-colon format: host:port:user:pass
  const colonSegments = line.split(':')
  if (colonSegments.length === 4 && !line.includes('@')) {
    const rawHost = colonSegments[0] ?? ''
    const rawPort = colonSegments[1] ?? ''
    const rawUser = colonSegments[2] ?? ''
    const rawPass = colonSegments[3] ?? ''
    const parsedPort = Number.parseInt(rawPort.trim(), 10)
    if (!rawHost.trim() || Number.isNaN(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return null
    }
    host = rawHost.trim()
    port = parsedPort
    username = rawUser.trim()
    password = rawPass.trim()
  } else {
    // 2. Parse using standard URL parsing with protocol prefix
    try {
      const url = new URL(`${protocol}://${line}`)
      host = url.hostname
      const parsedPort = Number.parseInt(url.port || (protocol === 'https' ? '443' : '80'), 10)
      if (!host || Number.isNaN(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        return null
      }
      port = parsedPort
      if (url.username) username = decodeURIComponent(url.username)
      if (url.password) password = decodeURIComponent(url.password)
    } catch {
      return null
    }
  }

  const server = `${protocol}://${host}:${port}`
  const auth = username || password ? { username, password } : undefined
  const authSegment = auth ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@` : ''
  const fullUrl = `${protocol}://${authSegment}${host}:${port}`

  return {
    id: randomUUID(),
    raw: rawLine.trim(),
    protocol,
    host,
    port,
    auth,
    server,
    fullUrl,
    status: 'untested',
  }
}

/**
 * Parse multiline proxy text into an array of deduplicated ProxyItems.
 */
export function parseProxyList(text: string): ProxyItem[] {
  if (!text || typeof text !== 'string') return []

  const lines = text.split(/\r?\n/)
  const results: ProxyItem[] = []
  const seen = new Set<string>()

  for (const line of lines) {
    const parsed = parseProxyLine(line)
    if (!parsed) continue

    const key = parsed.fullUrl.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    results.push(parsed)
  }

  return results
}

/**
 * Read and parse a proxy file from the local file system.
 */
export async function readProxyFile(filePath: string): Promise<ProxyItem[]> {
  const content = await readFile(filePath, 'utf-8')
  return parseProxyList(content)
}
