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
  if (isTauriEnvironment()) {
    // If running in Tauri dev mode directly at localhost:3000, keep relative
    if (
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
      window.location.port === '3000'
    ) {
      return ''
    }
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

/**
 * Universal fetch wrapper ensuring all relative API endpoints route to the local
 * desktop Nitro server at http://127.0.0.1:3000 in Tauri.
 */
export function apiFetch<T = any>(path: string, options?: any): Promise<T> {
  return $fetch(resolveApiUrl(path), options) as Promise<T>
}

