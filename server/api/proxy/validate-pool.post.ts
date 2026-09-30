import { testProxyPool } from '~~/server/utils/proxy-tester'
import type { ProxyItem } from '#shared/types/proxy'

/**
 * POST /api/proxy/validate-pool
 *
 * Validates a batch of proxies concurrently and returns detailed status, latency, and egress IP.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{
    proxies?: ProxyItem[]
    concurrency?: number
    timeoutMs?: number
  }>(event)

  const proxies = Array.isArray(body?.proxies) ? body.proxies : []
  if (proxies.length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No proxies provided to validate.' })
  }

  const concurrency = typeof body?.concurrency === 'number' ? Math.max(1, Math.min(25, body.concurrency)) : 10
  const timeoutMs = typeof body?.timeoutMs === 'number' ? Math.max(1000, Math.min(15000, body.timeoutMs)) : 6000

  const results = await testProxyPool(proxies, concurrency, timeoutMs)

  const workingCount = results.filter((p) => p.status === 'working').length
  const deadCount = results.filter((p) => p.status === 'dead').length

  return {
    ok: true,
    total: results.length,
    workingCount,
    deadCount,
    results,
  }
})
