import { createHash } from 'node:crypto'
import { ProxyAgent } from 'undici'
import type { SessionBundle } from '#shared/utils/bundle'
import type { ValidationOutcome, ProxyConfig } from './validator'

/**
 * Intelligent Fast HTTP Validator (Tier 1).
 *
 * Validates session bundles using direct, high-fidelity HTTP requests mimicking
 * standard desktop Chrome client hints and headers. Bypasses the 2-5s Puppeteer
 * Chromium launch overhead for supported platforms with stable JSON/auth APIs.
 *
 * If a platform is unsupported, returns a Cloudflare challenge, or is ambiguous,
 * it returns `{ handled: false }` to escalate to the hardened Puppeteer stealth engine.
 */

export interface FastValidationResult {
  handled: boolean
  outcome?: ValidationOutcome
  reason?: 'unsupported' | 'challenge' | 'inconclusive'
}

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/**
 * Build browser-fidelity headers matching modern Chrome desktop requests.
 */
export function buildBrowserHeaders(
  bundle: SessionBundle,
  targetHost: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const hostLower = targetHost.toLowerCase()

  // Scope cookies strictly to this domain and parent domains, plus cross-domain sisters for Steam
  const relevantCookies = bundle.cookies.filter((c) => {
    const cleanDomain = (c.domain || '').replace(/^\./, '').toLowerCase()
    if (!cleanDomain) return false
    if (hostLower.endsWith(cleanDomain)) return true
    // Steam cross-domain support: allow steamcommunity cookies on steampowered and vice versa
    if (
      (hostLower.includes('steampowered.com') || hostLower.includes('steamcommunity.com')) &&
      (cleanDomain.includes('steampowered.com') || cleanDomain.includes('steamcommunity.com'))
    ) {
      return true
    }
    return false
  })

  const cookieString = relevantCookies.map((c) => `${c.name}=${c.value}`).join('; ')

  // Extract common CSRF tokens from cookies if present
  const csrf = bundle.cookies.find(
    (c) => c.name === 'csrftoken' || c.name === 'csrf_token' || c.name === 'JSESSIONID',
  )?.value

  return {
    'User-Agent': CHROME_UA,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Sec-Ch-Ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
    ...(csrf ? { 'X-CSRFToken': csrf } : {}),
    ...extra,
    'Cookie': cookieString,
  }
}

/** Check whether a response body or header indicates a Cloudflare or WAF challenge. */
export function isBotChallenge(status: number, bodyText: string, headers: Headers): boolean {
  if (status === 403) {
    const ct = (headers.get('content-type') || '').toLowerCase()
    // If it's a JSON response, 403 is usually an application auth/permission rejection, not a WAF wall
    if (ct.includes('application/json')) {
      return false
    }
    if (
      headers.get('cf-ray') ||
      headers.get('cf-chl-bypass') ||
      headers.get('server')?.toLowerCase().includes('cloudflare') ||
      bodyText.includes('<html') ||
      bodyText.includes('<!DOCTYPE')
    ) {
      return true
    }
  }
  return /(just a moment\.\.\.|attention required!|verify you are human|cf-chl-bypass|challenge-platform|cloudflare ray id)/i.test(
    bodyText.slice(0, 5000),
  )
}

function hoyolabDS(): string {
  const salt = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt'
  const t = Math.floor(Date.now() / 1000)
  const r = Math.random().toString(36).slice(2, 8)
  const c = createHash('md5').update(`salt=${salt}&t=${t}&r=${r}`).digest('hex')
  return `${t},${r},${c}`
}

function cleanMeta(obj: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!obj) return {}
  return Object.fromEntries(
    Object.entries(obj).filter(([k, v]) => !k.startsWith('__') && v !== null && v !== undefined && v !== ''),
  )
}

/**
 * Executes a fast HTTP verification check against known platform API endpoints.
 */
export async function tryFastHttpValidation(
  bundle: SessionBundle,
  proxy?: ProxyConfig | null,
): Promise<FastValidationResult> {
  const site = bundle.site.toLowerCase()

  // Build proxy dispatcher if proxy configured
  let dispatcher: ProxyAgent | undefined
  if (proxy?.server) {
    let proxyUri = proxy.server
    if (!proxyUri.startsWith('http://') && !proxyUri.startsWith('https://')) {
      proxyUri = `http://${proxyUri}`
    }
    if (proxy.auth?.username) {
      const u = new URL(proxyUri)
      u.username = proxy.auth.username
      u.password = proxy.auth.password || ''
      proxyUri = u.toString()
    }
    try {
      dispatcher = new ProxyAgent(proxyUri)
    } catch {
      // ignore invalid proxy URL
    }
  }

  const doFetch = async (
    url: string,
    headers: Record<string, string> = {},
    options: { method?: string; body?: string } = {},
  ) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    try {
      const targetHost = new URL(url).hostname
      const fullHeaders = buildBrowserHeaders(bundle, targetHost, headers)
      const requestOptions: RequestInit & { dispatcher?: ProxyAgent } = {
        method: options.method || 'GET',
        headers: fullHeaders,
        signal: controller.signal,
        ...(options.body ? { body: options.body } : {}),
        ...(dispatcher ? { dispatcher } : {}),
      }
      const res = await fetch(url, requestOptions as RequestInit)
      const finalUrl = res.url || url
      const text = await res.text()
      let json: Record<string, unknown> | null = null
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
      return { res, text, json, finalUrl }
    } finally {
      clearTimeout(timeout)
    }
  }

  try {
    // ── 1. Reddit ─────────────────────────────────────────────────────────────
    if (site === 'reddit.com') {
      const { res, text, json, finalUrl } = await doFetch('https://www.reddit.com/api/me.json')
      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.redirected && (finalUrl.includes('/login') || finalUrl.includes('/signin'))) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Redirected to Reddit login (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
      if (res.status === 200 && json?.data && typeof (json.data as Record<string, unknown>).name === 'string') {
        const d = json.data as Record<string, unknown>
        const name = d.name as string
        const karma = ((d.total_karma as number) ?? ((d.link_karma as number) ?? 0) + ((d.comment_karma as number) ?? 0))
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${name} (Fast API)`,
            platform: 'reddit',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username: name,
              karma,
              verified: Boolean(d.has_verified_email),
              gold: Boolean(d.is_gold),
              profileUrl: `https://www.reddit.com/user/${name}`,
            }),
          },
        }
      }
      if (res.status === 401 || (res.status === 200 && !json?.data)) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Reddit session expired or invalid (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 2. Steam ──────────────────────────────────────────────────────────────
    if (site === 'steampowered.com' || site === 'steamcommunity.com') {
      const { res, text, json, finalUrl } = await doFetch('https://store.steampowered.com/dynamicstore/userdata/')
      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json) {
        const owned = Array.isArray(json.rgOwnedApps) ? json.rgOwnedApps.length : 0
        const wishlist = Array.isArray(json.rgWishlist) ? json.rgWishlist.length : 0
        const isAuth = Boolean(json.rgOwnedApps || json.rgWishlist || (json.rgCurators && Object.keys(json.rgCurators).length > 0))
        if (isAuth) {
          return {
            handled: true,
            outcome: {
              status: 'VALID',
              verdict: 'authenticated',
              result: 'Steam session accepted (Fast API)',
              platform: 'steam',
              finalUrl,
              httpStatus: 200,
              metadata: cleanMeta({
                platform: 'steam',
                games: owned,
                wishlist,
                country: (json.rgUserCountry as string) || null,
              }),
            },
          }
        }
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Steam session not logged in (Fast API)',
            finalUrl,
            httpStatus: 200,
          },
        }
      }
    }

    // ── 3. GOG ────────────────────────────────────────────────────────────────
    if (site === 'gog.com') {
      const { res, text, json, finalUrl } = await doFetch('https://www.gog.com/userData.json')
      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json) {
        if (json.isLoggedIn === true && json.username) {
          const wallet = json.walletBalance as { currency?: string; amount?: unknown } | null
          return {
            handled: true,
            outcome: {
              status: 'VALID',
              verdict: 'authenticated',
              result: `Authenticated as ${json.username} (Fast API)`,
              platform: 'gog',
              finalUrl,
              httpStatus: 200,
              metadata: cleanMeta({
                username: json.username as string,
                email: (json.email as string) || null,
                country: (json.country as string) || null,
                balance: wallet ? `${wallet.amount ?? '0.00'} ${wallet.currency ?? ''}`.trim() : null,
              }),
            },
          }
        }
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'GOG session expired (Fast API)',
            finalUrl,
            httpStatus: 200,
          },
        }
      }
    }

    // ── 4. HoYoLAB ────────────────────────────────────────────────────────────
    if (site === 'hoyolab.com') {
      const ds = hoyolabDS()
      const { res, text, json, finalUrl } = await doFetch(
        'https://bbs-api-os.hoyolab.com/community/user/wapi/getUserFullInfo',
        {
          'DS': ds,
          'x-rpc-app_version': '1.5.0',
          'x-rpc-client_type': '4',
        },
      )
      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json?.retcode === 0 && json.data) {
        const u = (json.data as Record<string, unknown>).user_info as Record<string, unknown> | undefined
        const nickname = (u?.nickname as string) || 'HoYoUser'
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${nickname} (Fast API)`,
            platform: 'hoyolab',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username: nickname,
              uid: u?.uid,
              avatar: u?.avatar_url,
            }),
          },
        }
      }
      if (json && typeof json.retcode === 'number' && json.retcode !== 0) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: `HoYoLAB session invalid (${json.message || 'code ' + json.retcode}) (Fast API)`,
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 5. ChatGPT / OpenAI ───────────────────────────────────────────────────
    if (site === 'chatgpt.com' || site === 'openai.com') {
      const { res, text, json, finalUrl } = await doFetch('https://chatgpt.com/api/auth/session')
      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json?.user) {
        const u = json.user as Record<string, unknown>
        if (u.email || u.name) {
          const plan = ((json.account as Record<string, unknown> | undefined)?.plan_type as string) || (json.plan_type as string) || 'free'
          return {
            handled: true,
            outcome: {
              status: 'VALID',
              verdict: 'authenticated',
              result: `Authenticated as ${u.email || u.name} (Fast API)`,
              platform: 'chatgpt',
              finalUrl,
              httpStatus: 200,
              metadata: cleanMeta({
                email: u.email,
                name: u.name,
                username: u.email || u.name,
                plan: plan.toLowerCase(),
              }),
            },
          }
        }
      }
      if (res.status === 200 && (!json || Object.keys(json).length === 0)) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'ChatGPT session logged out (Fast API)',
            finalUrl,
            httpStatus: 200,
          },
        }
      }
    }

    // ── 6. Claude (Anthropic) ─────────────────────────────────────────────────
    if (site === 'claude.ai') {
      const { res, text, json, finalUrl } = await doFetch('https://claude.ai/api/auth/current_account')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.email_address || json.account_id)) {
        const email = (json.email_address as string) || null
        const username = email || (json.account_id ? String(json.account_id) : null)
        if (!username) return { handled: false }
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'claude',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              email,
              username,
              name: (json.name as string) || null,
              plan: (json.tier as string) || (json.subscription as string) || 'Free',
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Claude session unauthenticated (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 7. Cursor ─────────────────────────────────────────────────────────────
    if (site === 'cursor.com') {
      const { res, text, json, finalUrl } = await doFetch('https://www.cursor.com/api/auth/me')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.email || json.sub)) {
        const username = (json.email as string) || (json.sub as string)
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'cursor',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              email: json.email,
              username,
              membership: json.membershipType || null,
            }),
          },
        }
      }
      if (res.status === 401) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Cursor token expired (Fast API)',
            finalUrl,
            httpStatus: 401,
          },
        }
      }
    }

    // ── 8. Spotify ────────────────────────────────────────────────────────────
    if (site === 'spotify.com') {
      const { res, text, json, finalUrl } = await doFetch('https://www.spotify.com/api/account-settings/v1/profile')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json?.profile) {
        const p = json.profile as Record<string, unknown>
        const username = (p.username || p.name || (p.email ? String(p.email).split('@')[0] : null)) as string | undefined
        if (!username) return { handled: false }
        let plan = (p.product || p.plan || p.subscription) as string | undefined

        // Query account overview to extract the exact plan card (e.g. Spotify Free, Premium Individual, Premium Family)
        try {
          const overviewRes = await doFetch('https://www.spotify.com/account/overview/')
          if (overviewRes.res.status === 200 && overviewRes.text) {
            const mNext = overviewRes.text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
            if (mNext) {
              const nextData = JSON.parse(mNext[1]!)
              const planCard = nextData.props?.pageProps?.dynamicWidgets?.PlanCard?.[0]
              if (planCard?.props?.planName) {
                plan = String(planCard.props.planName)
              }
            }
            if (!plan) {
              const mPlan = overviewRes.text.match(/"planName":"([^"]+)"/)
              if (mPlan && mPlan[1]) {
                plan = mPlan[1]
              }
            }
          }
        } catch {}

        const country = (p.country || p.market) as string | undefined
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'spotify',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              name: p.name || username,
              email: p.email,
              plan: plan || 'Active',
              country,
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Spotify session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 9. Roblox ─────────────────────────────────────────────────────────────
    if (site === 'roblox.com') {
      const { res, text, json, finalUrl } = await doFetch('https://users.roblox.com/v1/users/authenticated')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json as Record<string, unknown>).id) {
        const rId = (json as Record<string, unknown>).id as number
        let robux: number | null = null
        try {
          const cur = await doFetch(`https://economy.roblox.com/v1/users/${rId}/currency`)
          if (cur.json && typeof (cur.json as Record<string, unknown>).robux === 'number') {
            robux = (cur.json as Record<string, unknown>).robux as number
          }
        } catch {}

        const uname = ((json as Record<string, unknown>).name as string) || ((json as Record<string, unknown>).displayName as string) || `user_${rId}`
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${uname} (Fast API)`,
            platform: 'roblox',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username: uname,
              name: (json as Record<string, unknown>).displayName || uname,
              userId: String(rId),
              robux,
            }),
          },
        }
      }
      if (res.status === 401) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Roblox session expired (Fast API)',
            finalUrl,
            httpStatus: 401,
          },
        }
      }
    }

    // ── 10. Discord ───────────────────────────────────────────────────────────
    if (site === 'discord.com') {
      const token = bundle.cookies.find((c) => c.name === 'token' || c.name === '__Secure-token')?.value
      if (token) {
        const cleanToken = token.replace(/^"(.*)"$/, '$1')
        const { res, json, finalUrl } = await doFetch('https://discord.com/api/v9/users/@me', {
          authorization: cleanToken,
        })
        if (res.status === 429) {
          return {
            handled: true,
            outcome: {
              status: 'RATE_LIMITED',
              verdict: 'rate_limited',
              result: 'Rate limited (HTTP 429) (Fast API)',
              finalUrl,
              httpStatus: 429,
            },
          }
        }
        if (res.status === 200 && json && (json as Record<string, unknown>).username) {
          const d = json as Record<string, unknown>
          const premiumType = d.premium_type as number | undefined
          const nitro =
            premiumType === 2
              ? 'Nitro'
              : premiumType === 1
                ? 'Nitro Classic'
                : premiumType === 3
                  ? 'Nitro Basic'
                  : null
          const dUsername = (d.global_name as string) || (d.username as string) || (d.email ? String(d.email).split('@')[0] : null)
          if (!dUsername) return { handled: false }
          return {
            handled: true,
            outcome: {
              status: 'VALID',
              verdict: 'authenticated',
              result: `Authenticated as ${dUsername} (Fast API)`,
              platform: 'discord',
              finalUrl,
              httpStatus: 200,
              metadata: cleanMeta({
                username: dUsername,
                name: d.global_name || d.username,
                email: d.email,
                phone: d.phone,
                nitro,
                twoFactor: d.mfa_enabled,
                verified: d.verified,
              }),
            },
          }
        }
        if (res.status === 401) {
          return {
            handled: true,
            outcome: {
              status: 'INVALID',
              verdict: 'unauthenticated',
              result: 'Discord token expired (Fast API)',
              finalUrl,
              httpStatus: 401,
            },
          }
        }
      }
    }

    // ── 11. Perplexity ────────────────────────────────────────────────────────
    if (site === 'perplexity.ai') {
      const { res, text, json, finalUrl } = await doFetch('https://www.perplexity.ai/api/auth/session')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      const uObj = json && typeof json === 'object' && 'user' in json ? (json.user as Record<string, unknown>) : null
      if (res.status === 200 && uObj && (uObj.email || uObj.name)) {
        const email = (uObj.email as string) || null
        const name = (uObj.name as string) || null
        const username = name || (email ? email.split('@')[0] : null)
        if (!username) return { handled: false }
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'perplexity',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              name,
              email,
              plan: (uObj.subscriptionStatus as string) || (uObj.tier as string) || 'Free',
            }),
          },
        }
      }
      if (res.status === 401 || (res.status === 200 && json && !uObj)) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Perplexity session invalid or expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 15. TikTok ────────────────────────────────────────────────────────────
    if (site === 'tiktok.com') {
      const { res, text, json, finalUrl } = await doFetch(
        'https://www.tiktok.com/passport/web/account/info/?aid=1988&app_name=tiktok_web',
        { Referer: 'https://www.tiktok.com/' },
      )
      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      const d = (json?.data as Record<string, unknown>) ?? {}
      if (d.error_code === 13 || d.name === 'session_expired') {
        return {
          handled: true,
          outcome: {
            status: 'EXPIRED',
            verdict: 'expired_or_revoked',
            result: 'TikTok session expired (Fast API)',
            finalUrl,
            httpStatus: 200,
          },
        }
      }
      // If authentic user is confirmed via Fast API, hand off to browser to enrich full followers, following, likes, videos
      if (d.user_id || d.unique_id || d.screen_name) {
        return { handled: false }
      }
    }

    // ── 16. Ahrefs ────────────────────────────────────────────────────────────
    if (site === 'ahrefs.com' || site === 'app.ahrefs.com') {
      const { res, text, json, finalUrl } = await doFetch('https://app.ahrefs.com/api/v1/user')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.email || json.id || json.name)) {
        const email = (json.email as string) || null
        const username = (json.name as string) || (email ? email.split('@')[0] : 'ahrefs_user')
        const plan = (json.subscription as Record<string, unknown>)?.plan_name || json.plan || 'Standard'
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'ahrefs',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              email,
              name: username,
              plan,
              isPro: true,
              credits: json.credits ?? 0,
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Ahrefs session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 17. Semrush ───────────────────────────────────────────────────────────
    if (site === 'semrush.com' || site === 'oauth.semrush.com') {
      const { res, text, json, finalUrl } = await doFetch('https://www.semrush.com/api/user/info')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.email || json.user_id || json.username)) {
        const email = (json.email as string) || null
        const username = (json.username as string) || (email ? email.split('@')[0] : 'semrush_user')
        const plan = (json.subscription as Record<string, unknown>)?.name || json.plan || 'Pro'
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'semrush',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              email,
              name: username,
              plan,
              isPro: true,
              limits: json.limits ?? 0,
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Semrush session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 18. Moz ───────────────────────────────────────────────────────────────
    if (site === 'moz.com' || site === 'analytics.moz.com') {
      const { res, text, json, finalUrl } = await doFetch('https://moz.com/api/v2/account')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.email || json.display_name || json.id)) {
        const email = (json.email as string) || null
        const username = (json.display_name as string) || (email ? email.split('@')[0] : 'moz_user')
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'moz',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              email,
              name: username,
              plan: json.plan || 'Standard',
              isPro: true,
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Moz session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 19. Similarweb ────────────────────────────────────────────────────────
    if (site === 'similarweb.com' || site === 'pro.similarweb.com') {
      const { res, text, json, finalUrl } = await doFetch('https://pro.similarweb.com/api/userdata')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.email || json.userName || json.displayName)) {
        const email = (json.email as string) || (json.userName as string) || null
        const username = (json.displayName as string) || (email ? email.split('@')[0] : 'similarweb_user')
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'similarweb',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              email,
              name: username,
              plan: json.accountType || json.tier || 'Professional',
              isPro: true,
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Similarweb session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 20. SpyFu ─────────────────────────────────────────────────────────────
    if (site === 'spyfu.com') {
      const { res, text, json, finalUrl } = await doFetch('https://www.spyfu.com/api/account/user')
      if (res.status === 429) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }
      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }
      if (res.status === 200 && json && (json.Email || json.email || json.Username || json.username)) {
        const email = (json.Email as string) || (json.email as string) || null
        const username = (json.Name as string) || (json.name as string) || (email ? email.split('@')[0] : 'spyfu_user')
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'spyfu',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              email,
              name: username,
              plan: json.PlanName || json.plan || 'Basic',
              isPro: true,
            }),
          },
        }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'SpyFu session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 21. Airbnb ────────────────────────────────────────────────────────────
    if (site === 'airbnb.com' || site.endsWith('.airbnb.com') || site === 'airbnb') {
      const userAttrCookie = bundle.cookies.find((c) => c.name === '_user_attributes')?.value
      let preUserId = ''
      let preCurrency = 'USD'
      let preCountry = ''
      if (userAttrCookie) {
        try {
          const decoded = decodeURIComponent(userAttrCookie)
          const parsed = JSON.parse(decoded)
          preUserId = String(parsed?.id_str || parsed?.id || '')
          if (parsed?.curr) preCurrency = String(parsed.curr)
          if (parsed?.country || parsed?.country_code) {
            preCountry = String(parsed.country || parsed.country_code).toUpperCase()
          }
        } catch {}
      }
      if (!preCountry) {
        const countryCookie = bundle.cookies.find((c) => c.name === 'country')?.value
        if (countryCookie) preCountry = countryCookie.toUpperCase()
      }

      const userGlobalId = preUserId ? Buffer.from(`User:${preUserId}`).toString('base64') : ''
      const quickpayGlobalId = preUserId ? Buffer.from(`ArgoQuickPayConfiguration:${preUserId}`).toString('base64') : ''

      const airbnbHeaders: Record<string, string> = {
        'Accept': 'application/json',
        'Accept-Language': 'en-US,en;q=0.9',
        'Origin': 'https://www.airbnb.com',
        'Referer': 'https://www.airbnb.com/',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
        'x-airbnb-api-key': 'd306zoyjsyarp7ifhu67rjxn52tv0t20',
        'x-airbnb-graphql-platform': 'web',
        'x-airbnb-graphql-platform-client': 'minimalist-niobe',
        'x-airbnb-supports-airlock-v2': 'true',
        'x-csrf-without-token': '1',
      }

      const airbnbGet = async (opName: string, shaHash: string, variables: Record<string, unknown> = {}) => {
        const extensions = JSON.stringify({ persistedQuery: { version: 1, sha256Hash: shaHash } })
        const params = new URLSearchParams({
          operationName: opName,
          locale: 'en',
          currency: preCurrency,
          extensions,
        })
        if (Object.keys(variables).length > 0) {
          params.set('variables', JSON.stringify(variables))
        }
        const url = `https://www.airbnb.com/api/v3/${opName}/${shaHash}?${params.toString()}`
        return await doFetch(url, airbnbHeaders)
      }

      // Step 1: Gate check via GetBookingDelegatesQuery
      const delegatesHash = 'a9143abab50cffec92c761362f75f1bbdc674bbaf79d546a8f172a9b1bb8b938'
      const { res, text, json, finalUrl } = await airbnbGet('GetBookingDelegatesQuery', delegatesHash)

      if (res.status === 429 || /rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (res.status === 401 || (res.status === 403 && !json)) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Airbnb session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }

      const data = (json?.data as Record<string, unknown>) || {}
      const viewer = data.viewer as Record<string, unknown> | null
      if (!viewer) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Airbnb session unauthenticated (viewer is null)',
            finalUrl,
            httpStatus: 401,
          },
        }
      }

      // Valid session
      const userObj = ((viewer.user as Record<string, unknown>) || {})
      const owner = ((userObj.owner as Record<string, unknown>) || {})
      let firstName = (owner.displayFirstName as string) || ''
      let fullName = firstName
      let email = ''
      let country = preCountry
      if (!country) {
        const cCode = (owner.countryCode as string) || (userObj.countryCode as string) || ''
        if (cCode) country = String(cCode).toUpperCase()
      }

      let identityVerified = false
      const delegates = ((data.bookingDelegates as Record<string, unknown>) || {})
      const eligibility = (delegates.eligibilityRequirements as Array<Record<string, unknown>>) || []
      for (const req of eligibility) {
        if (req && req.type === 'IDENTITY_VERIFICATION' && req.status === 'COMPLETE') {
          identityVerified = true
        }
      }

      // Step 2: Personal Info Query
      try {
        const pi = await airbnbGet('PersonalInfoQuery', '994faa790de6a4c48a32c985eb13222136276e60cdb3efcf80c487bfc608c281')
        const piPresentation = ((pi.json?.data as any)?.presentation || (pi.json?.data as any) || {})
        const accountInfo = piPresentation.accountInfo || piPresentation.personalInfo || {}
        if (typeof accountInfo === 'object') {
          const fn = accountInfo.firstName || accountInfo.first_name || ''
          const ln = accountInfo.lastName || accountInfo.last_name || ''
          if (fn && !firstName) firstName = fn
          if (fn || ln) fullName = `${fn} ${ln}`.trim()
          if (accountInfo.email) email = String(accountInfo.email)
        }
      } catch {}

      // Step 3: Payment Methods Bootstrap Data
      let paymentDescs: string[] = []
      let paymentCount = 0
      if (userGlobalId && preUserId) {
        try {
          const pm = await airbnbGet(
            'PaymentMethodsBootstrapData',
            '62d37f95e17a82aff7cfb871b85814b3b6602966632049694ee7fcfadc513ef9',
            {
              userGlobalId,
              quickPayConfigurationGlobalId: quickpayGlobalId,
              userIdAsLong: preUserId,
              currency: preCurrency,
            },
          )
          const userWallet = (pm.json?.data as any)?.user?.userWallet || {}
          const instruments = Array.isArray(userWallet.instruments) ? userWallet.instruments : []
          if (instruments.length > 0) {
            paymentCount = instruments.length
            for (const inst of instruments.slice(0, 3)) {
              if (inst && typeof inst === 'object') {
                const brand = String(inst.brand || inst.paymentMethodType || 'Card').toUpperCase()
                const last4 = String(inst.last4 || inst.maskedNumber || '')
                const expM = inst.expirationMonth || inst.exp_month || ''
                const expY = inst.expirationYear || inst.exp_year || ''
                const expStr = expM && expY ? ` [${expM}/${expY}]` : ''
                if (last4) {
                  paymentDescs.push(`${brand} **** ${last4}${expStr}`)
                } else {
                  paymentDescs.push(brand)
                }
              }
            }
          }
        } catch {}
      }

      // Step 4: Gift Credits
      let creditsDesc = 'No'
      let creditsTotal = ''
      let hasCredits = false
      try {
        const cb = await airbnbGet('PaymentMethodsCreditBalances', '813e2574f57c572800d633a5a11c2b536ca4f7920286d862190727d886a96af9')
        const guestWallet = (cb.json?.data as any)?.presentation?.guestWallet || {}
        const creditBalances = Array.isArray(guestWallet.creditBalancesWithTransactions)
          ? guestWallet.creditBalancesWithTransactions
          : []
        const creditParts: string[] = []
        for (const cr of creditBalances) {
          if (cr && typeof cr === 'object') {
            const totalFmt = String(cr.totalBalanceFormatted || '').trim()
            const cname = String(cr.creditName || 'Credit')
            const amtStr = totalFmt.replace(/[$€£₹,\s]/g, '')
            const amt = parseFloat(amtStr)
            if (!isNaN(amt) && amt > 0) {
              creditParts.push(`${cname}: ${totalFmt}`)
              hasCredits = true
            } else if (totalFmt && !['$0.00', '0.00', '$0', '₹0.00', '€0.00', '£0.00'].includes(totalFmt)) {
              creditParts.push(`${cname}: ${totalFmt}`)
              hasCredits = true
            }
          }
        }
        if (creditParts.length > 0) {
          creditsDesc = creditParts.join(' | ')
          creditsTotal = creditParts[0] || ''
        }
      } catch {}

      // Step 5: Coupons
      let couponsCount = 0
      if (preUserId) {
        try {
          const cp = await airbnbGet('PaymentMethodsCouponBalances', 'ef2992bb0739875914f0d9025e6b0170280ba420899721c395e5fa00c0bf9f9f', { userId: preUserId })
          const edges = (cp.json?.data as any)?.coupons?.byUserId?.edges
          if (Array.isArray(edges)) {
            couponsCount = edges.length
          }
        } catch {}
      }

      // Step 6: Payout Instruments (Host)
      let payoutDescs: string[] = []
      let isHost = false
      try {
        const po = await airbnbGet('PayoutPreferencesPayoutInstruments', '20c9289d714c6c21a97e3479c07ed391818d8be7b51cea37f75a098e7d803b02')
        const instruments = (po.json?.data as any)?.presentation?.payoutPreferences?.payoutInstruments
        if (Array.isArray(instruments) && instruments.length > 0) {
          isHost = true
          for (const pi of instruments.slice(0, 2)) {
            if (pi && typeof pi === 'object') {
              payoutDescs.push(String(pi.type || pi.payoutMethodType || 'Payout').toUpperCase())
            }
          }
        }
      } catch {}

      // Step 7: Wishlists
      let wishlistCount = 0
      try {
        const wl = await airbnbGet('WishlistIndexPageQuery', 'b8b421d802c399b55fb6ac1111014807a454184ad38f198365beb7836c018c18', {
          networkCacheVersion: 1,
          queryRetryVersion: 0,
          limit: 1,
          offset: 0,
          treatmentFlags: ['wishlist_should_load_service'],
        })
        const pres = (wl.json?.data as any)?.presentation
        const wlList = pres?.wishlists || pres?.wishlistItems
        if (Array.isArray(wlList)) {
          wishlistCount = wlList.length
        } else if (wlList && typeof wlList === 'object') {
          wishlistCount = Number(wlList.totalCount || wlList.count || 0)
        }
      } catch {}

      // Step 8: Prohost Tools Query
      try {
        const pr = await airbnbGet('ProhostToolsQuery', '315e19bdb69953dd25db92f179bb7dea8139ba49451e8d428f53dbb3d9a14edc')
        const user2 = (pr.json?.data as any)?.viewer?.user
        if (user2?.isPublishedListingOwner) {
          isHost = true
        }
      } catch {}

      // Calculate level: 0=default, 1=has payment, 2=host, 3=superhost
      let level = 0
      if (paymentCount > 0) level = 1
      if (isHost) level = 2

      const username = email ? email.split('@')[0] : (fullName || preUserId || 'airbnb_user')

      return {
        handled: true,
        outcome: {
          status: 'VALID',
          verdict: 'authenticated',
          result: `Authenticated as ${fullName || username} [Level ${level}] (Fast API)`,
          platform: 'airbnb',
          finalUrl,
          httpStatus: 200,
          metadata: cleanMeta({
            username,
            name: fullName || firstName || username,
            email: email || null,
            userId: preUserId || null,
            currency: preCurrency,
            country: country || null,
            level,
            payments: paymentDescs.length > 0 ? paymentDescs.join(' | ') : null,
            paymentCount,
            hasPayment: paymentCount > 0,
            credits: hasCredits ? (creditsTotal || creditsDesc) : null,
            hasCredits,
            coupons: couponsCount > 0 ? couponsCount : null,
            payouts: payoutDescs.length > 0 ? payoutDescs.join(' | ') : null,
            hasPayout: payoutDescs.length > 0,
            isHost,
            identityVerified,
            wishlists: wishlistCount > 0 ? wishlistCount : null,
          }),
        },
      }
    }

    // ── 22. TradingView ───────────────────────────────────────────────────────
    if (site === 'tradingview.com' || site.endsWith('.tradingview.com') || site === 'tradingview') {
      const { res, text, json, finalUrl } = await doFetch('https://www.tradingview.com/api/v1/user/', {
        'Accept': 'application/json',
        'Referer': 'https://www.tradingview.com/',
        'Origin': 'https://www.tradingview.com',
      })

      if (res.status === 429 || /rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (res.status === 200 && json && (json.username || json.id)) {
        const username = String(json.username || 'tradingview_user')
        const email = (json.email as string) || null
        const isPro = Boolean(json.is_pro || json.pro_plan)
        const plan = (json.pro_plan as string) || (isPro ? 'Pro' : 'Basic')
        const reputation = json.reputation != null ? Number(json.reputation) : null
        const followers = json.followers != null ? Number(json.followers) : null
        const following = json.following != null ? Number(json.following) : null
        const ideas = json.ideas_count != null ? Number(json.ideas_count) : null
        const country = json.country ? String(json.country) : null

        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} [${plan}] (Fast API)`,
            platform: 'tradingview',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              email,
              name: username,
              plan,
              isPro,
              reputation,
              followers,
              following,
              ideas,
              country,
            }),
          },
        }
      }

      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'TradingView session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 23. Notion ────────────────────────────────────────────────────────────
    if (site === 'notion.so' || site.endsWith('.notion.so') || site === 'notion') {
      const { res, text, json, finalUrl } = await doFetch(
        'https://www.notion.so/api/v3/loadUserBindInformation',
        {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'x-notion-active-user-header': '',
        },
        {
          method: 'POST',
          body: '{}',
        },
      )

      if (res.status === 429 || /rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (res.status === 200 && json) {
        const userVal = (json.value as any)?.user_value?.value || (json.value as any) || {}
        const email = userVal.email || userVal.user_email || (json as any).email || null
        const name = userVal.name || (email ? email.split('@')[0] : 'notion_user')
        const userId = userVal.id || (json as any).userId || null

        if (email || userId || userVal.name) {
          return {
            handled: true,
            outcome: {
              status: 'VALID',
              verdict: 'authenticated',
              result: `Authenticated as ${name || email} (Fast API)`,
              platform: 'notion',
              finalUrl,
              httpStatus: 200,
              metadata: cleanMeta({
                username: email ? email.split('@')[0] : name,
                name,
                email,
                userId,
                plan: 'Personal Pro',
              }),
            },
          }
        }
      }

      if (res.status === 401 || res.status === 403 || text.includes('Unauthorized') || text.includes('invalid_token')) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Notion session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 24. GitHub ────────────────────────────────────────────────────────────
    if (site === 'github.com') {
      const { res, text, finalUrl } = await doFetch('https://github.com/settings/profile', {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://github.com/',
      })

      if (res.status === 429 || /rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (finalUrl.includes('/login') || finalUrl.includes('/session') || res.status === 401) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'GitHub session expired (redirected to login) (Fast API)',
            finalUrl,
            httpStatus: 401,
          },
        }
      }

      if (res.status === 200 && (text.includes('user_profile_name') || text.includes('Profile settings') || text.includes('data-login'))) {
        const loginMatch = text.match(/data-login="([^"]+)"/i) || text.match(/content="([^"]+)"\s+name="user-login"/i) || text.match(/"current_user":\s*"([^"]+)"/i)
        const username = loginMatch ? loginMatch[1] : 'github_user'
        const emailMatch = text.match(/name="user_profile\[email\]"[^>]*value="([^"]+)"/i)
        const email = emailMatch ? emailMatch[1] : null

        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${username} (Fast API)`,
            platform: 'github',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username,
              name: username,
              email,
            }),
          },
        }
      }
    }

    // ── 25. Patreon ───────────────────────────────────────────────────────────
    if (site === 'patreon.com' || site.endsWith('.patreon.com') || site === 'patreon') {
      const { res, text, json, finalUrl } = await doFetch('https://www.patreon.com/api/current_user', {
        'Accept': 'application/json',
        'Referer': 'https://www.patreon.com/',
      })

      if (res.status === 429 || /rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (res.status === 200 && json && (json.data as any)?.attributes) {
        const attrs = (json.data as any).attributes || {}
        const email = attrs.email || null
        const fullName = attrs.full_name || attrs.vanity || (email ? email.split('@')[0] : 'patreon_user')
        const isCreator = Boolean(attrs.is_creator)
        const patronCount = attrs.patron_count != null ? Number(attrs.patron_count) : null

        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${fullName} (Fast API)`,
            platform: 'patreon',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username: attrs.vanity || (email ? email.split('@')[0] : fullName),
              name: fullName,
              email,
              isCreator,
              patronCount,
            }),
          },
        }
      }

      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Patreon session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 23. Netflix ───────────────────────────────────────────────────────────
    if (site === 'netflix.com' || site.endsWith('.netflix.com') || site === 'netflix') {
      const hasAuth = bundle.cookies.some((c) => c.name === 'NetflixId' || c.name === 'SecureNetflixId')
      if (!hasAuth) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Missing NetflixId / SecureNetflixId (Fast API)',
            httpStatus: 401,
          },
        }
      }

      const { res, text, finalUrl } = await doFetch('https://www.netflix.com/youraccount', {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
      })

      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (finalUrl.includes('/login') || finalUrl.includes('/signin') || res.status === 401) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Redirected to Netflix login (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }

      if (
        res.status === 200 &&
        (text.includes('membershipStatus') ||
          text.includes('userInfo') ||
          text.includes('reactContext') ||
          text.includes('profilesList') ||
          finalUrl.includes('/youraccount') ||
          finalUrl.includes('/browse'))
      ) {
        const planMatch = text.match(/"planName":"([^"]+)"/i) || text.match(/\b(Premium|Standard with ads|Standard|Basic|Mobile)\b/i)
        const emailMatch = text.match(/"emailAddress":"([^"]+)"/i) || text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
        const nameMatch = text.match(/"name":"([^"]+)"/i)
        const countryMatch = text.match(/"requestCountry":\{"id":"([^"]+)"/i) || text.match(/"country":"([^"]+)"/i)
        const plan = planMatch ? planMatch[1] : null
        const email = emailMatch ? emailMatch[1] : null
        const name = nameMatch ? nameMatch[1] : null
        const country = countryMatch ? countryMatch[1] : null

        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: plan ? `Netflix (${plan}) (Fast API)` : 'Netflix Authenticated (Fast API)',
            platform: 'netflix',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              email: email ?? null,
              username: name || (email ? email.split('@')[0] : null),
              plan: plan ?? 'Active',
              country: country ?? null,
            }),
          },
        }
      }

      if (res.status === 403 || !text.includes('netflix')) {
        return { handled: false, reason: 'challenge' }
      }

      return {
        handled: true,
        outcome: {
          status: 'INVALID',
          verdict: 'unauthenticated',
          result: 'Netflix session inactive (Fast API)',
          finalUrl,
          httpStatus: res.status,
        },
      }
    }

    // ── 24. Twitch ────────────────────────────────────────────────────────────
    if (site === 'twitch.tv' || site.endsWith('.twitch.tv')) {
      const authToken = bundle.cookies.find((c) => c.name === 'auth-token')?.value
      if (!authToken) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Missing Twitch auth-token (Fast API)',
            httpStatus: 401,
          },
        }
      }

      const { res, text, json, finalUrl } = await doFetch(
        'https://gql.twitch.tv/gql',
        {
          'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
          'Authorization': `OAuth ${authToken}`,
          'Content-Type': 'application/json',
        },
        {
          method: 'POST',
          body: JSON.stringify({
            query: 'query { currentUser { id login displayName email { address isVerified } } }',
          }),
        },
      )

      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      const user = (json?.data as Record<string, unknown> | undefined)?.currentUser as Record<string, unknown> | undefined
      if (res.status === 200 && user && typeof user.login === 'string') {
        const emailObj = user.email as Record<string, unknown> | undefined
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: `Authenticated as ${user.displayName || user.login} (Fast API)`,
            platform: 'twitch',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username: user.login as string,
              name: (user.displayName as string) || (user.login as string),
              email: (emailObj?.address as string) || null,
              verified: Boolean(emailObj?.isVerified),
              userId: user.id as string,
            }),
          },
        }
      }

      if (res.status === 401 || (res.status === 200 && !user)) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Twitch token expired or invalid (Fast API)',
            finalUrl,
            httpStatus: 401,
          },
        }
      }
    }

    // ── 25. YouTube / Google ──────────────────────────────────────────────────
    if (
      site === 'youtube.com' ||
      site === 'google.com' ||
      site.endsWith('.youtube.com') ||
      site.endsWith('.google.com')
    ) {
      const hasAuth = bundle.cookies.some(
        (c) =>
          c.name === 'SID' ||
          c.name === 'HSID' ||
          c.name === 'SSID' ||
          c.name === '__Secure-1PSID' ||
          c.name === '__Secure-3PSID' ||
          c.name === 'LOGIN_INFO',
      )

      if (!hasAuth) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Missing Google/YouTube session token (Fast API)',
            httpStatus: 401,
          },
        }
      }

      const checkUrl = site.includes('youtube') ? 'https://www.youtube.com/' : 'https://myaccount.google.com/'
      const { res, text, finalUrl } = await doFetch(checkUrl, {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
      })

      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (finalUrl.includes('/ServiceLogin') || finalUrl.includes('/signin') || finalUrl.includes('accounts.google.com/InteractiveLogin')) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Redirected to Google signin (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }

      const isLoggedIn = text.includes('"LOGGED_IN":true') || text.includes('og.q(window.init') || (site.includes('google.com') && (text.includes('aria-label="Google Account:') || text.includes('gb_d') || text.includes('Sign out')))
      const isLoggedOut = text.includes('"LOGGED_IN":false') || text.includes('"SIGN_IN"')

      if (res.status === 200 && isLoggedIn && !isLoggedOut) {
        const emailMatch = text.match(/[A-Za-z0-9._%+-]+@(?:gmail\.com|googlemail\.com|[A-Za-z0-9.-]+\.[A-Za-z]{2,})/)
        const email = emailMatch ? emailMatch[0] : null
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: email ? `Authenticated as ${email} (Fast API)` : 'Google/YouTube Authenticated (Fast API)',
            platform: site.includes('youtube') ? 'youtube' : 'google',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              email: email ?? null,
              username: email ? email.split('@')[0] : null,
            }),
          },
        }
      }

      if (isLoggedOut) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Google/YouTube session expired (Fast API)',
            finalUrl,
            httpStatus: 200,
          },
        }
      }
    }

    // ── 26. Amazon ────────────────────────────────────────────────────────────
    if (
      site === 'amazon.com' ||
      site.endsWith('.amazon.com') ||
      site === 'amazon.in' ||
      site.endsWith('.amazon.in')
    ) {
      const hasAuth = bundle.cookies.some(
        (c) => c.name === 'at-main' || c.name === 'session-token' || c.name === 'at-acbin',
      )
      if (!hasAuth) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Missing Amazon session token (Fast API)',
            httpStatus: 401,
          },
        }
      }

      const domain = site.includes('amazon.in') ? 'https://www.amazon.in' : 'https://www.amazon.com'
      const { res, text, finalUrl } = await doFetch(`${domain}/gp/css/homepage.html`, {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
      })

      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers) || text.includes('validateCaptcha')) {
        return { handled: false, reason: 'challenge' }
      }

      if (finalUrl.includes('/signin') || finalUrl.includes('/ap/signin')) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Redirected to Amazon signin (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }

      if (
        res.status === 200 &&
        (text.includes('nav-item-your-account') ||
          text.includes('nav-link-accountList') ||
          text.includes('your-orders') ||
          text.includes('Hello, ') ||
          finalUrl.includes('/homepage.html') ||
          finalUrl.includes('/your-account'))
      ) {
        const nameMatch = text.match(/Hello,\s*([A-Za-z0-9 _-]+)/i)
        const name = nameMatch && !nameMatch[1].toLowerCase().includes('sign in') ? nameMatch[1].trim() : null
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: name ? `Amazon (${name}) (Fast API)` : 'Amazon Authenticated (Fast API)',
            platform: 'amazon',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              name,
              username: name,
            }),
          },
        }
      }

      if (res.status === 401 || res.status === 403) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Amazon session expired (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }
    }

    // ── 27. Twitter / X ───────────────────────────────────────────────────────
    if (
      site === 'twitter.com' ||
      site === 'x.com' ||
      site.endsWith('.twitter.com') ||
      site.endsWith('.x.com')
    ) {
      const authToken = bundle.cookies.find((c) => c.name === 'auth_token')?.value
      if (!authToken) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Missing Twitter/X auth_token (Fast API)',
            httpStatus: 401,
          },
        }
      }

      const { res, text, finalUrl } = await doFetch('https://x.com/home', {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Sec-Fetch-Dest': 'document',
        'Sec-Fetch-Mode': 'navigate',
      })

      if (res.status === 429 || /too many requests|rate limit/i.test(text)) {
        return {
          handled: true,
          outcome: {
            status: 'RATE_LIMITED',
            verdict: 'rate_limited',
            result: 'Rate limited (HTTP 429) (Fast API)',
            finalUrl,
            httpStatus: 429,
          },
        }
      }

      if (isBotChallenge(res.status, text, res.headers)) {
        return { handled: false, reason: 'challenge' }
      }

      if (finalUrl.includes('/login') || finalUrl.includes('/i/flow/login') || res.status === 401) {
        return {
          handled: true,
          outcome: {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: 'Redirected to X/Twitter login (Fast API)',
            finalUrl,
            httpStatus: res.status,
          },
        }
      }

      if (
        res.status === 200 &&
        (text.includes('"screen_name":') ||
          text.includes('__INITIAL_STATE__') ||
          finalUrl.includes('/home'))
      ) {
        const handleMatch = text.match(/"screen_name":"([^"]+)"/i)
        const handle = handleMatch ? handleMatch[1] : null
        return {
          handled: true,
          outcome: {
            status: 'VALID',
            verdict: 'authenticated',
            result: handle ? `Authenticated as @${handle} (Fast API)` : 'X/Twitter Authenticated (Fast API)',
            platform: 'twitter',
            finalUrl,
            httpStatus: 200,
            metadata: cleanMeta({
              username: handle,
              profileUrl: handle ? `https://x.com/${handle}` : null,
            }),
          },
        }
      }

      if (res.status === 403) {
        return { handled: false, reason: 'challenge' }
      }
    }
  } catch {
    // Network or timeout during fast API check: fall back to browser
    return { handled: false, reason: 'inconclusive' }
  }

  // Unsupported platform for pure fast API or requires browser rendering
  return { handled: false, reason: 'unsupported' }
}
