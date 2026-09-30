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

  const doFetch = async (url: string, headers: Record<string, string> = {}) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    try {
      const targetHost = new URL(url).hostname
      const fullHeaders = buildBrowserHeaders(bundle, targetHost, headers)
      const requestOptions: RequestInit & { dispatcher?: ProxyAgent } = {
        method: 'GET',
        headers: fullHeaders,
        signal: controller.signal,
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
  } catch {
    // Network or timeout during fast API check: fall back to browser
    return { handled: false, reason: 'inconclusive' }
  }

  // Unsupported platform for pure fast API or requires browser rendering
  return { handled: false, reason: 'unsupported' }
}
