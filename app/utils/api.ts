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

export interface BackendDiagnosticStatus {
  is_running: boolean
  is_alive: boolean
  port: number
  node_path?: string
  server_script?: string
  app_data_dir: string
  pid?: number
  exit_code?: number
  error_message?: string
  logs: string[]
}

/**
 * Queries native Tauri IPC for backend engine lifecycle status and diagnostic logs.
 */
export async function getBackendStatus(): Promise<BackendDiagnosticStatus | null> {
  if (!isTauriEnvironment()) {
    return {
      is_running: true,
      is_alive: true,
      port: 3000,
      app_data_dir: '',
      logs: [],
    }
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    return await invoke<BackendDiagnosticStatus>('get_backend_status')
  } catch (err) {
    console.warn('Failed to query backend status via Tauri IPC:', err)
    return null
  }
}

/**
 * Waits for the local backend engine to be alive and accepting requests.
 */
export async function waitForBackendReady(maxWaitMs = 15000): Promise<boolean> {
  if (!isTauriEnvironment()) return true

  const start = Date.now()
  const pingUrl = resolveApiUrl('/api/health/ping')

  while (Date.now() - start < maxWaitMs) {
    try {
      const res = await $fetch<{ ok: boolean }>(pingUrl, {
        timeout: 1500,
        headers: {
          'Cache-Control': 'no-cache',
        },
      })
      if (res?.ok) return true
    } catch {
      // Check native status to see if the process already crashed
      const status = await getBackendStatus()
      if (status?.error_message) {
        throw new Error(`Local engine failed: ${status.error_message}`)
      }
    }
    await new Promise((r) => setTimeout(r, 600))
  }

  // Final check
  try {
    const res = await $fetch<{ ok: boolean }>(pingUrl, { timeout: 1500 })
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

/**
 * Universal fetch wrapper ensuring all relative API endpoints route to the local
 * desktop Nitro server at http://127.0.0.1:3000 in Tauri.
 * Includes warm-up connection retries with backoff during desktop backend startup.
 */
// Nitro's typed `$fetch` expands to a route union deep enough that tsc gives up
// ("excessive stack depth") on an unknown URL string. We only ever pass a built
// URL plus options here, so bind the loose signature once.
export async function apiFetch<T = any>(path: string, options?: any): Promise<T> {
  // Bound inside the function so importing this module outside Nuxt (tests) does not
  // evaluate the auto-imported `$fetch` before Nuxt injects it.
  const looseFetch = $fetch as unknown as (url: string, options?: any) => Promise<any>
  const url = resolveApiUrl(path)
  if (!isTauriEnvironment() || !url.startsWith('http')) {
    return looseFetch(url, options) as Promise<T>
  }

  // In Tauri desktop webviews, retry if the local backend server is still binding port 3000
  let lastErr: any = null
  const maxAttempts = 8

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return (await looseFetch(url, options)) as T
    } catch (err: any) {
      lastErr = err
      const msg = String(err?.message || err)
      const isConnectionIssue =
        msg.includes('Failed to fetch') ||
        msg.includes('NetworkError') ||
        msg.includes('ECONNREFUSED') ||
        err?.name === 'TypeError'

      if (isConnectionIssue && attempt < maxAttempts - 1) {
        // Query backend status to detect fast crashes
        const diag = await getBackendStatus()
        if (diag?.error_message) {
          throw new Error(`Local validation engine failed: ${diag.error_message}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)))
        continue
      }
      break
    }
  }

  // Enrich connection failure message with diagnostic info
  const diag = await getBackendStatus()
  if (diag?.error_message) {
    throw new Error(`Engine error: ${diag.error_message}`)
  }
  if (diag && !diag.is_alive) {
    const logLocation = diag.app_data_dir ? ` (${diag.app_data_dir}/backend.log)` : ''
    throw new Error(`Validation engine on port 3000 is still starting up or unavailable${logLocation}. Please try again.`)
  }

  throw lastErr
}
