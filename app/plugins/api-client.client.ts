import { isTauriEnvironment, getApiBaseUrl } from '~/utils/api'

/**
 * Desktop Tauri API client plugin.
 *
 * When executing inside Tauri, routes all relative `/api/...` fetch requests
 * to the local Nitro server at `http://127.0.0.1:3000`.
 */
export default defineNuxtPlugin((nuxtApp) => {
  if (import.meta.client && isTauriEnvironment()) {
    const apiBase = getApiBaseUrl()
    if (apiBase) {
      const onRequest = ({ request, options }: any) => {
        if (typeof request === 'string' && request.startsWith('/api/')) {
          options.baseURL = apiBase
        }
      }

      // Configure nuxtApp.$fetch instance
      const nuxtFetch = (nuxtApp as any).$fetch
      if (nuxtFetch && typeof nuxtFetch.create === 'function') {
        (nuxtApp as any).$fetch = nuxtFetch.create({ onRequest })
      }

      // Configure globalThis.$fetch instance
      const ofetchInstance = (globalThis as any).$fetch
      if (ofetchInstance && typeof ofetchInstance.create === 'function') {
        (globalThis as any).$fetch = ofetchInstance.create({ onRequest })
      }
    }
  }
})
