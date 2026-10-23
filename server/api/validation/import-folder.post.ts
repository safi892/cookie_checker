import { randomUUID } from 'node:crypto'
import type { ValidationRunResponse } from '#shared/types/cookies'
import { assertReadableFolder, streamFolderBundles, DEFAULT_PLATFORM_DOMAINS } from '~~/server/utils/folder-import'
import { RECIPE_CATALOG } from '~~/server/data/recipe-catalog'
import { deriveDomainCap } from '#shared/utils/concurrency'

function resolveDomainsForPlatforms(platforms: string[]): string[] {
  const domains = new Set<string>()
  const lowerPlats = platforms.map((p) => p.toLowerCase().trim())
  for (const recipe of RECIPE_CATALOG) {
    const rName = recipe.name?.toLowerCase() || ''
    const rHost = recipe.hostname?.toLowerCase() || ''
    if (lowerPlats.some((p) => p === rName || p === rHost || rHost.includes(p) || p.includes(rHost))) {
      domains.add(recipe.hostname)
      for (const a of recipe.aliases || []) domains.add(a)
    }
  }
  return Array.from(domains)
}

/**
 * POST /api/validation/import-folder — desktop-only local import path.
 *
 * The server reads the selected folder incrementally and feeds bundles directly to
 * the validation workers. The client receives no raw file text or cookie values.
 */
export default defineEventHandler(async (event): Promise<ValidationRunResponse> => {
  const body = await readBody<{
    dirPath?: string
    folderName?: string
    concurrency?: number
    checkedAt?: number
    cleanNoise?: boolean
    proxyUrl?: string
    proxyPool?: string[]
    maxPerDomain?: number
    platforms?: string[]
    targetDomains?: string[]
    onlyTestable?: boolean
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
  const maxPerDomain = typeof body?.maxPerDomain === 'number'
    ? Math.max(1, Math.min(25, body.maxPerDomain))
    : deriveDomainCap(concurrency)
  const job = createJob(randomUUID(), 0)

  const resolvedTargetDomains = Array.from(new Set([
    ...(Array.isArray(body?.targetDomains) ? body.targetDomains : []),
    ...(Array.isArray(body?.platforms) ? resolveDomainsForPlatforms(body.platforms) : []),
  ])).filter(Boolean)

  const bundles = streamFolderBundles(
    root,
    checkedAt,
    body?.cleanNoise === true,
    (diagnostic) => emitFrame(job, { kind: 'diagnostic', diagnostic }),
    undefined,
    {
      folderName: typeof body?.folderName === 'string' && body.folderName.trim() ? body.folderName.trim() : undefined,
      targetDomains: resolvedTargetDomains.length > 0 ? resolvedTargetDomains : undefined,
      onlyTestable: body?.onlyTestable !== false,
      cleanNoise: body?.cleanNoise === true,
    },
  )

  runValidationJob(job, bundles, { concurrency, proxyUrl, proxyPool, maxPerDomain }).catch(() => {
    finishJob(job)
  })

  return { jobId: job.id, total: 0, bundles: [] }
})
