import { getBrowserDownloadState } from '~~/server/utils/validator'

/**
 * GET /api/validation/download-browser — Returns live download state and progress.
 */
export default defineEventHandler(() => {
  return {
    ok: true,
    state: getBrowserDownloadState(),
  }
})
