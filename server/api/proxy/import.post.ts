import { parseProxyList, readProxyFile } from '~~/server/utils/proxy-parser'
import type { ProxyItem } from '#shared/types/proxy'

/**
 * POST /api/proxy/import
 *
 * Imports proxies from either raw text or a file path on disk.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ filePath?: string; text?: string }>(event)

  const filePath = typeof body?.filePath === 'string' ? body.filePath.trim() : ''
  const text = typeof body?.text === 'string' ? body.text : ''

  if (!filePath && !text) {
    throw createError({ statusCode: 400, statusMessage: 'Either a filePath or proxy text is required.' })
  }

  let proxies: ProxyItem[] = []

  if (filePath) {
    try {
      proxies = await readProxyFile(filePath)
    } catch (err: any) {
      throw createError({
        statusCode: 400,
        statusMessage: `Failed to read proxy file: ${err.message || 'File not found or unreadable'}`,
      })
    }
  } else if (text) {
    proxies = parseProxyList(text)
  }

  return {
    ok: true,
    total: proxies.length,
    proxies,
  }
})
