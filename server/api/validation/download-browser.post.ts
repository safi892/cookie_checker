import { downloadChromiumIfNeeded, getBrowserDownloadState } from '~~/server/utils/validator'

/**
 * POST /api/validation/download-browser — Triggers automatic background download
 * of Chromium browser if none is currently present on the system.
 */
export default defineEventHandler(async () => {
  const currentState = getBrowserDownloadState()
  if (currentState.downloading) {
    return { ok: true, state: currentState, message: 'Download already in progress.' }
  }

  // Fire and do not block the HTTP request so client can poll progress
  downloadChromiumIfNeeded().then(() => {
    console.info('[Validator] Background Chromium download completed.')
  }).catch((err) => {
    console.error('[Validator] Background Chromium download failed:', err?.message || err)
  })

  return {
    ok: true,
    state: getBrowserDownloadState(),
    message: 'Chromium download initiated.',
  }
})
