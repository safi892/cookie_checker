import { isTauriEnvironment, getApiBaseUrl } from '~/utils/api'

/**
 * Desktop Tauri API client plugin.
 *
 * When executing inside Tauri, routes all relative `/api/...` fetch requests
 * to the local Nitro server at `http://127.0.0.1:3000`.
 */
export default defineNuxtPlugin(() => {
  if (import.meta.client && isTauriEnvironment()) {
    const apiBase = getApiBaseUrl()
    if (apiBase) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ofetchInstance = (globalThis as any).$fetch
      if (ofetchInstance && typeof ofetchInstance.create === 'function') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (globalThis as any).$fetch = ofetchInstance.create({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          onRequest({ request, options }: any) {
            if (typeof request === 'string' && request.startsWith('/api/')) {
              options.baseURL = apiBase
            }
          },
        })
      }
    }
  }
})
