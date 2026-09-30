import { randomUUID } from 'node:crypto'
import type { ValidationRunResponse } from '#shared/types/cookies'
import { assertReadableFolder, streamFolderBundles } from '~~/server/utils/folder-import'

/**
 * POST /api/validation/import-folder — desktop-only local import path.
 *
 * The server reads the selected folder incrementally and feeds bundles directly to
 * the validation workers. The client receives no raw file text or cookie values.
 */
export default defineEventHandler(async (event): Promise<ValidationRunResponse> => {
  const body = await readBody<{
    dirPath?: string
    concurrency?: number
    checkedAt?: number
    cleanNoise?: boolean
    proxyUrl?: string
    proxyPool?: string[]
    maxPerDomain?: number
  }>(event)
  const directory = String(body?.dirPath ?? '').trim()
  if (!directory) throw createError({ statusCode: 400, statusMessage: 'A folder path is required.' })

  let root: string
  try {
    root = await assertReadableFolder(directory)
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'The selected path is not a readable folder.' })
  }

  const checkedAt = typeof body?.checkedAt === 'number' && Number.isFinite(body.checkedAt)
    ? body.checkedAt
    : Date.now()
  const concurrency = typeof body?.concurrency === 'number'
    ? Math.max(1, Math.min(50, body.concurrency))
    : 20
  const proxyUrl = typeof body?.proxyUrl === 'string' && body.proxyUrl.trim() ? body.proxyUrl.trim() : undefined
  const proxyPool = Array.isArray(body?.proxyPool) ? body.proxyPool : undefined
  const maxPerDomain = typeof body?.maxPerDomain === 'number' ? Math.max(1, Math.min(10, body.maxPerDomain)) : 2
  const job = createJob(randomUUID(), 0)

  const bundles = streamFolderBundles(
    root,
    checkedAt,
    body?.cleanNoise === true,
    (diagnostic) => emitFrame(job, { kind: 'diagnostic', diagnostic }),
  )

  runValidationJob(job, bundles, { concurrency, proxyUrl, proxyPool, maxPerDomain }).catch(() => {
    finishJob(job)
  })

  return { jobId: job.id, total: 0, bundles: [] }
})
