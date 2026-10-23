import { randomUUID } from 'node:crypto'
import { bundleCookies, type RawCookieInput } from '#shared/utils/bundle'
import type { SessionBundle } from '#shared/utils/bundle'
import type { ValidationRunResponse } from '#shared/types/cookies'
import { deriveDomainCap } from '#shared/utils/concurrency'

const MAX_COOKIES = 1_000_000

/**
 * POST /api/validation/run — start a background validation job (ARCHITECTURE.md §14).
 *
 * Bundles the cookies, creates a job, and kicks off processing WITHOUT awaiting it,
 * so the run continues on the server independently of this request (and of the page
 * that started it — a reload can reconnect via GET /api/validation/stream). Returns
 * the job id immediately.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{
    cookies?: RawCookieInput[]
    concurrency?: number
    checkedAt?: number
    proxyUrl?: string
    proxyPool?: string[]
    maxPerDomain?: number
  }>(event)
  const cookies = Array.isArray(body?.cookies) ? body.cookies : []
  const concurrency = typeof body?.concurrency === 'number' ? Math.max(1, Math.min(50, body.concurrency)) : 20
  const checkedAt = typeof body?.checkedAt === 'number' && Number.isFinite(body.checkedAt)
    ? body.checkedAt
    : Date.now()
  const proxyUrl = typeof body?.proxyUrl === 'string' && body.proxyUrl.trim() ? body.proxyUrl.trim() : undefined
  const proxyPool = Array.isArray(body?.proxyPool) ? body.proxyPool : undefined
  const maxPerDomain = typeof body?.maxPerDomain === 'number' ? Math.max(1, Math.min(10, body.maxPerDomain)) : deriveDomainCap(concurrency)

  if (cookies.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Expected { cookies: [...] }' })
  }

  if (cookies.length > MAX_COOKIES) {
    throw createError({
      statusCode: 413,
      statusMessage: `Too many cookies. Import ${MAX_COOKIES.toLocaleString()} or fewer at once.`,
    })
  }

  const bundles: SessionBundle[] = bundleCookies(cookies, checkedAt)
  const jobId = randomUUID()
  const job = createJob(jobId, bundles.length)

  // Fire-and-forget: the job runs in the background; never await it here.
  runValidationJob(job, bundles, { concurrency, proxyUrl, proxyPool, maxPerDomain }).catch((error) => {
    console.error('[validation-job]', (error as Error).message)
    finishJob(job)
  })

  const response: ValidationRunResponse = {
    jobId,
    total: bundles.length,
    bundles: bundles.map(({ cookies: _cookies, ...preview }) => preview),
  }
  return response
})
