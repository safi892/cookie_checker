/**
 * Utilities for API routing and desktop environment detection.
 */

/**
 * Detects whether the Nuxt frontend is executing inside a Tauri desktop webview.
 */
export function isTauriEnvironment(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as {
    __TAURI_INTERNALS__?: unknown
    __TAURI__?: unknown
    location: Location
  }
  return Boolean(
    w.__TAURI_INTERNALS__ ||
    w.__TAURI__ ||
    w.location.protocol === 'tauri:' ||
    w.location.hostname === 'tauri.localhost',
  )
}

/**
 * Returns the local backend API server origin.
 * In a desktop Tauri webview, relative `/api/...` calls resolve against
 * `tauri.localhost` which has no HTTP backend. Routing to `http://127.0.0.1:3000`
 * connects directly to the local Nitro server.
 */
export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    // If the frontend is loaded over HTTP/HTTPS (browser or Tauri dev mode at localhost:3000),
    // always use relative paths (empty base) so all requests are 100% same-origin without CORS issues.
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      return ''
    }
  }
  if (isTauriEnvironment()) {
    return 'http://127.0.0.1:3000'
  }
  return ''
}

/**
 * Resolves a full URL for endpoints that require absolute pathing (e.g. SSE stream).
 */
export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl()
  if (!base) return path
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${base}${normalized}`
}
