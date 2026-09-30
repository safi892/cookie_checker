import { autoDetectSiteRecipe } from '../../utils/auto-profiler'

export default defineEventHandler(async (event) => {
  const body = await readBody<{
    domain?: string
    sampleCookies?: string | any[]
    customValidationUrl?: string
    timeoutMs?: number
  }>(event)

  const domain = body?.domain?.trim()
  if (!domain) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Missing domain parameter',
    })
  }

  try {
    const result = await autoDetectSiteRecipe({
      domain,
      sampleCookies: body.sampleCookies,
      customValidationUrl: body.customValidationUrl,
      timeoutMs: body.timeoutMs,
    })

    return {
      ok: true,
      result,
    }
  } catch (error: any) {
    return {
      ok: false,
      error: error.message || 'Auto-detection failed',
    }
  }
})
