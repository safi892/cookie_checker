import { getBrowser, parseProxyUrl } from '~~/server/utils/validator'

/**
 * POST /api/validation/test-proxy
 *
 * Verifies that an outbound HTTP/HTTPS/SOCKS5 proxy is functional and determines
 * the external egress IP address and latency through Chromium.
 */
export default defineEventHandler(async (event) => {
  const body = await readBody<{ proxyUrl?: string }>(event)
  const rawUrl = typeof body?.proxyUrl === 'string' ? body.proxyUrl.trim() : ''

  if (!rawUrl) {
    throw createError({ statusCode: 400, statusMessage: 'A proxy URL is required.' })
  }

  const proxyConfig = parseProxyUrl(rawUrl)
  if (!proxyConfig) {
    return {
      ok: false,
      error: 'Invalid proxy URL format. Examples: http://127.0.0.1:8080 or socks5://user:pass@host:port',
    }
  }

  let browser
  try {
    browser = await getBrowser(proxyConfig)
  } catch (err) {
    return {
      ok: false,
      error: `Failed to initialize browser with proxy: ${(err as Error).message}`,
    }
  }

  const context = await browser.createBrowserContext()
  try {
    const page = await context.newPage()
    if (proxyConfig.auth) {
      await page.authenticate(proxyConfig.auth)
    }

    const start = Date.now()
    const response = await page.goto('https://api.ipify.org?format=json', {
      waitUntil: 'domcontentloaded',
      timeout: 12000,
    })

    const latencyMs = Date.now() - start
    const status = response?.status()

    if (status !== 200) {
      return {
        ok: false,
        error: `Proxy test endpoint returned HTTP ${status}`,
        latencyMs,
      }
    }

    const text = ((await page.evaluate('document.body ? document.body.innerText : ""')) as string) || ''
    let json: { ip?: string } = {}
    try {
      json = JSON.parse(text)
    } catch {
      json = { ip: text.trim().slice(0, 45) }
    }

    return {
      ok: true,
      ip: json.ip,
      latencyMs,
      server: proxyConfig.server,
    }
  } catch (err) {
    return {
      ok: false,
      error: `Proxy connection timed out or refused: ${(err as Error).message}`,
    }
  } finally {
    await context.close().catch(() => {})
  }
})
