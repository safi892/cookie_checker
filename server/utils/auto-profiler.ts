import type { Browser } from 'puppeteer'
import { getBrowser, hardenPage } from './validator'
import { parseCookieHeaderString, parseNetscapeCookies } from '#shared/utils/cookie-parser'
import type { AutoDetectResult, RecipeDefinition, RecipeSuccessType } from '#shared/types/recipe'

export interface ProfilerCookieInput {
  name: string
  value: string
  domain?: string
  path?: string
  httpOnly?: boolean
  secure?: boolean
}

interface ProbeDOMSummary {
  finalUrl: string
  httpStatus?: number
  hasPasswordInput: boolean
  loginSelectors: string[]
  logoutSelectors: string[]
  avatarSelectors: string[]
  accountTextHints: string[]
  title: string
}

const COMMON_LOGIN_SELECTORS = [
  'a[href*="/login"]',
  'a[href*="/signin"]',
  'a[href*="/sign-in"]',
  'a[href*="/auth"]',
  'button[data-testid*="login" i]',
  'button[data-testid*="signin" i]',
  'form[action*="login" i]',
  'input[type="password"]',
]

const COMMON_LOGOUT_SELECTORS = [
  'a[href*="logout" i]',
  'a[href*="signout" i]',
  'a[href*="sign-out" i]',
  'button[data-testid*="logout" i]',
  'button[aria-label*="logout" i]',
  'button[aria-label*="sign out" i]',
  'form[action*="logout" i]',
]

const COMMON_AVATAR_SELECTORS = [
  'img[src*="avatar" i]',
  '[aria-label*="profile" i]',
  '[aria-label*="account" i]',
  '[aria-label*="user menu" i]',
  '[data-testid*="avatar" i]',
  '[data-testid*="profile" i]',
  '[data-testid*="user-menu" i]',
  '[data-testid*="user-profile" i]',
  'button[id*="user-menu" i]',
  '.avatar',
  '#user-avatar',
]

const EVAL_PROBE_SCRIPT = `(() => {
  var doc = document;
  var title = doc.title || '';
  var hasPassword = doc.querySelector('input[type="password"]') !== null;

  var loginSels = ${JSON.stringify(COMMON_LOGIN_SELECTORS)};
  var logoutSels = ${JSON.stringify(COMMON_LOGOUT_SELECTORS)};
  var avatarSels = ${JSON.stringify(COMMON_AVATAR_SELECTORS)};

  var foundLogins = loginSels.filter(function(sel) { return doc.querySelector(sel) !== null; });
  var foundLogouts = logoutSels.filter(function(sel) { return doc.querySelector(sel) !== null; });
  var foundAvatars = avatarSels.filter(function(sel) { return doc.querySelector(sel) !== null; });

  var textHints = [];
  var userElements = doc.querySelectorAll('[data-testid*="username" i], [class*="username" i], [class*="profile-name" i]');
  for (var i = 0; i < userElements.length && i < 3; i++) {
    var el = userElements[i];
    var t = (el && el.textContent) ? el.textContent.trim() : '';
    if (t && t.length > 2 && t.length < 50) textHints.push(t);
  }

  return {
    title: title,
    hasPassword: hasPassword,
    foundLogins: foundLogins,
    foundLogouts: foundLogouts,
    foundAvatars: foundAvatars,
    textHints: textHints,
  };
})()`

/**
 * Evaluates the DOM in the page context and extracts structural authentication markers.
 */
async function inspectPageDOM(page: any): Promise<ProbeDOMSummary> {
  const finalUrl = page.url()
  const summary: ProbeDOMSummary = {
    finalUrl,
    hasPasswordInput: false,
    loginSelectors: [],
    logoutSelectors: [],
    avatarSelectors: [],
    accountTextHints: [],
    title: '',
  }

  try {
    const raw: any = await page.evaluate(EVAL_PROBE_SCRIPT)
    if (raw) {
      summary.title = raw.title || ''
      summary.hasPasswordInput = !!raw.hasPassword
      summary.loginSelectors = Array.isArray(raw.foundLogins) ? raw.foundLogins : []
      summary.logoutSelectors = Array.isArray(raw.foundLogouts) ? raw.foundLogouts : []
      summary.avatarSelectors = Array.isArray(raw.foundAvatars) ? raw.foundAvatars : []
      summary.accountTextHints = Array.isArray(raw.textHints) ? raw.textHints : []
    }
  } catch {
    // Best-effort evaluation
  }

  return summary
}

/**
 * Normalizes input cookies into structured ProfilerCookieInput objects.
 */
function normalizeInputCookies(cookiesInput?: unknown, domain = ''): ProfilerCookieInput[] {
  if (!cookiesInput) return []
  if (Array.isArray(cookiesInput)) {
    return cookiesInput
      .map((c: any) => ({
        name: String(c.name || ''),
        value: typeof c.value === 'object' && c.value !== null ? String(c.value?.value || '') : String(c.value || ''),
        domain: c.domain ? String(c.domain) : domain,
        path: c.path ? String(c.path) : '/',
        httpOnly: !!c.httpOnly,
        secure: !!c.secure,
      }))
      .filter((c) => c.name && c.value)
  }

  const trimmed = typeof cookiesInput === 'string' ? cookiesInput.trim() : ''
  if (!trimmed) return []

  // Netscape format
  if (trimmed.includes('\t')) {
    const res = parseNetscapeCookies(trimmed)
    return res.cookies.map((c) => ({
      name: c.name,
      value: typeof c.value === 'object' && c.value !== null ? String((c.value as any)?.value || '') : String(c.value || ''),
      domain: c.domain || domain,
      path: c.path || '/',
      httpOnly: c.httpOnly,
      secure: c.secure,
    }))
  }

  // Header string format: name=val; name2=val2
  const parsedMap = parseCookieHeaderString(trimmed)
  return Object.entries(parsedMap).map(([name, item]) => ({
    name,
    value: typeof item === 'object' && item !== null ? String((item as any)?.value || '') : String(item || ''),
    domain,
    path: '/',
  }))
}

/**
 * Executes the Twin-Context Differential Heuristic Probe:
 * - Context A: Clean incognito context (zero cookies)
 * - Context B: Target authenticated context (injected with candidate cookies)
 *
 * Compares URL redirects, DOM elements, and network calls to automatically
 * synthesize a deterministic validation recipe.
 */
export async function autoDetectSiteRecipe(options: {
  domain: string
  sampleCookies?: unknown
  customValidationUrl?: string
  timeoutMs?: number
}): Promise<AutoDetectResult> {
  const rawDomain = options.domain || ''
  const cleanDomain = rawDomain
    .toLowerCase()
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?/, '')
    .replace(/\/.*$/, '')
    .replace(/^\./, '')

  if (!cleanDomain || !cleanDomain.includes('.')) {
    throw new Error(`Invalid domain specified: "${rawDomain}"`)
  }

  const timeout = options.timeoutMs || 15000
  const cookies = normalizeInputCookies(options.sampleCookies, cleanDomain)
  const probeUrl = options.customValidationUrl || `https://${cleanDomain}/`

  const browser: Browser = await getBrowser()
  const contextClean = await browser.createBrowserContext()
  const contextAuth = await browser.createBrowserContext()

  const cookieNamesUsed = new Set<string>()

  try {
    const pageClean = await contextClean.newPage()
    const pageAuth = await contextAuth.newPage()

    await hardenPage(pageClean)
    await hardenPage(pageAuth)

    // Inject cookies into Context B
    if (cookies.length > 0) {
      const cookieParams = cookies.map((c) => {
        const d = (c.domain || cleanDomain).toLowerCase().replace(/^\./, '')
        return {
          name: c.name,
          value: c.value,
          domain: `.${d}`,
          path: c.path || '/',
          httpOnly: c.httpOnly ?? false,
          secure: c.secure ?? true,
        }
      })
      await contextAuth.setCookie(...cookieParams)
    }

    // Intercept requests in Context B to discover which cookies are actually transmitted
    await pageAuth.setRequestInterception(true)
    pageAuth.on('request', (req: any) => {
      if (req.isInterceptResolutionHandled?.()) return
      const headers = req.headers() || {}
      const cookieHeader = headers['cookie'] || ''
      if (cookieHeader) {
        for (const c of cookies) {
          if (cookieHeader.includes(`${c.name}=`)) {
            cookieNamesUsed.add(c.name)
          }
        }
      }
      req.continue().catch(() => {})
    })

    // Concurrently navigate both contexts
    const [resCleanSettled, resAuthSettled] = await Promise.allSettled([
      pageClean.goto(probeUrl, { waitUntil: 'domcontentloaded', timeout }),
      pageAuth.goto(probeUrl, { waitUntil: 'domcontentloaded', timeout }),
    ])

    // Brief window for client hydration
    await new Promise((resolve) => setTimeout(resolve, 600))

    const cleanSummary = await inspectPageDOM(pageClean)
    const authSummary = await inspectPageDOM(pageAuth)

    if (resCleanSettled.status === 'fulfilled' && resCleanSettled.value) {
      cleanSummary.httpStatus = resCleanSettled.value.status()
    }
    if (resAuthSettled.status === 'fulfilled' && resAuthSettled.value) {
      authSummary.httpStatus = resAuthSettled.value.status()
    }

    // ── DIFFERENTIAL ANALYSIS ──

    // 1. Redirect Divergence
    const cleanUrl = cleanSummary.finalUrl.toLowerCase()
    const authUrl = authSummary.finalUrl.toLowerCase()
    const redirectDivergence = cleanUrl !== authUrl

    const cleanRedirectedToLogin =
      /(\/login|\/signin|\/sign-in|\/auth\b|\/users\/sign_in|\/account\/login)/.test(cleanUrl)
    const authStayedOrReachedApp =
      !/(\/login|\/signin|\/sign-in|\/auth\b)/.test(authUrl) &&
      (authUrl.endsWith(`/${cleanDomain}/`) ||
        authUrl.includes('/dashboard') ||
        authUrl.includes('/home') ||
        authUrl.includes('/app') ||
        authUrl.includes('/feed') ||
        authUrl.includes('/profile') ||
        authUrl.includes('/account') ||
        authUrl === probeUrl.toLowerCase())

    // 2. DOM Divergence
    const authUniqueSelectors: string[] = []
    const unauthUniqueSelectors: string[] = []

    // Logout and avatar selectors present in Auth but absent in Clean
    for (const sel of [...authSummary.logoutSelectors, ...authSummary.avatarSelectors]) {
      if (!cleanSummary.logoutSelectors.includes(sel) && !cleanSummary.avatarSelectors.includes(sel)) {
        authUniqueSelectors.push(sel)
      }
    }

    // Login and password selectors present in Clean but absent in Auth
    if (cleanSummary.hasPasswordInput && !authSummary.hasPasswordInput) {
      unauthUniqueSelectors.push('input[type="password"]')
    }
    for (const sel of cleanSummary.loginSelectors) {
      if (!authSummary.loginSelectors.includes(sel)) {
        unauthUniqueSelectors.push(sel)
      }
    }

    // 3. Cookie Relevance
    const likelyAuthCookiePatterns = /(session|token|auth|sid|user|jwt|id|key|login|pass)/i
    const detectedAuthCookies: string[] = []

    for (const name of cookieNamesUsed) {
      if (likelyAuthCookiePatterns.test(name)) {
        detectedAuthCookies.push(name)
      }
    }
    if (detectedAuthCookies.length === 0) {
      for (const c of cookies) {
        if (likelyAuthCookiePatterns.test(c.name)) {
          detectedAuthCookies.push(c.name)
        }
      }
    }

    // 4. Synthesize Recipe
    let successType: RecipeSuccessType = 'selector'
    let successValue: string | null = null
    const failureUrls: string[] = []
    const failureSelectors: string[] = []
    let confidence = 0.5

    if (cleanRedirectedToLogin && authStayedOrReachedApp) {
      try {
        const urlObj = new URL(cleanSummary.finalUrl)
        failureUrls.push(urlObj.pathname)
        confidence += 0.3
      } catch {}
    }

    if (authUniqueSelectors.length > 0) {
      successType = 'selector'
      // Pick best selector: avatar > logout > first
      const best =
        authUniqueSelectors.find((s) => s.includes('avatar') || s.includes('profile') || s.includes('user')) ||
        authUniqueSelectors[0]
      successValue = best ?? null
      confidence += 0.35
    } else if (redirectDivergence && authStayedOrReachedApp) {
      successType = 'url'
      try {
        const urlObj = new URL(authSummary.finalUrl)
        successValue = urlObj.pathname !== '/' ? urlObj.pathname : authSummary.finalUrl
        confidence += 0.25
      } catch {
        successValue = authSummary.finalUrl
      }
    } else {
      successType = 'response'
      successValue = null
      confidence = Math.max(0.4, confidence)
    }

    if (unauthUniqueSelectors.length > 0) {
      failureSelectors.push(...unauthUniqueSelectors)
      confidence += 0.1
    } else if (cleanSummary.hasPasswordInput) {
      failureSelectors.push('input[type="password"]')
    }

    confidence = Math.min(0.99, Number(confidence.toFixed(2)))

    const firstSegment = cleanDomain.split('.')[0] ?? cleanDomain
    const platformName = firstSegment.charAt(0).toUpperCase() + firstSegment.slice(1)

    const recipe: RecipeDefinition = {
      hostname: cleanDomain,
      name: platformName,
      category: 'other',
      validationUrl: probeUrl,
      successType,
      successValue,
      failureUrls: Array.from(new Set(failureUrls)),
      failureSelectors: Array.from(new Set(failureSelectors)),
      requiredCookies: Array.from(new Set(detectedAuthCookies)),
      timeoutMs: timeout,
      description: `Auto-detected recipe for ${platformName} via Twin-Context probe`,
      isBuiltin: false,
      confidence,
    }

    return {
      recipe,
      confidence,
      evidence: {
        unauthFinalUrl: cleanSummary.finalUrl,
        authFinalUrl: authSummary.finalUrl,
        unauthHttpStatus: cleanSummary.httpStatus,
        authHttpStatus: authSummary.httpStatus,
        redirectDivergence,
        domDivergence: {
          authUniqueSelectors,
          unauthUniqueSelectors,
        },
        detectedAuthCookies: Array.from(new Set(detectedAuthCookies)),
      },
    }
  } finally {
    await contextClean.close().catch(() => {})
    await contextAuth.close().catch(() => {})
  }
}
