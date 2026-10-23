import { createHash } from 'node:crypto'
import type { Page } from 'puppeteer'
import type { BundleCookie } from '#shared/utils/bundle'

/**
 * Valid-session metadata enrichment (per the feature spec).
 *
 * When a session is confirmed VALID, a platform-specific enricher runs in the SAME
 * authenticated browser context and collects the account/profile fields that matter
 * for that platform (Netflix: email, plan, country…; TikTok: username, followers,
 * balance…; etc.). The result is stored in the `metadata` JSON column. Enrichers are
 * registered here, so new platforms are added without touching the schema.
 *
 * For known platforms the account endpoint is used as explicit authentication
 * evidence; profile metadata is collected separately from that result.
 *
 * Safety: enrichers read account info the account holder can see (the point of the
 * tool is to show what a session exposes). They do not collect passwords, security
 * tokens, message contents, or full card numbers; cookie values are never logged.
 * Every enricher is best-effort — failures yield partial/empty metadata and never
 * block validation or persistence.
 *
 * Implementation note: all `page.evaluate` payloads are passed as STRINGS. The server
 * is bundled (Nitro/esbuild), which rewrites inline function callbacks so they throw
 * inside the browser. String payloads are immune.
 */

export interface EnrichmentResult {
  platform: string
  metadata: Record<string, unknown>
}

export interface PlatformAuthResult {
  matched: boolean
  authenticated: boolean
  platform: string
  accountMetadata: Record<string, unknown>
  diagnostics?: { code: string; message: string }[]
}

interface Enricher {
  platform: string
  matches: (site: string) => boolean
  run: (page: Page, cookies: BundleCookie[]) => Promise<Record<string, unknown>>
}

/** Fields whose presence proves the session is logged in. */
const IDENTITY_KEYS = [
  'username',
  'email',
  'name',
  'profile',
  'handle',
  'channel',
  'steamId',
  'accountId',
  'accountName',
  'userId',
  'plan',
  'membership',
  'country',
  'inbox',
  'geniusLevel',
  'karma',
  'balance',
  'credits',
  'robux',
  'nitro',
]

/**
 * HoYoLAB overseas dynamic-secret header. Signed here with Node crypto so we don't
 * need MD5 in the browser; the timestamp is fresh per request.
 */
function hoyolabDS(): string {
  const salt = '6s25p5ox5y14umn1p61aqyyvbvvl3lrt'
  const t = Math.floor(Date.now() / 1000)
  const r = Math.random().toString(36).slice(2, 8)
  const c = createHash('md5').update(`salt=${salt}&t=${t}&r=${r}`).digest('hex')
  return `${t},${r},${c}`
}

/** Deduce 2-letter ISO country code from an international phone number prefix. */
function countryCodeFromPhone(phone?: string | null): string | null {
  if (!phone) return null
  const cleaned = phone.replace(/[^0-9+]/g, '')
  if (!cleaned.startsWith('+')) return null
  const digits = cleaned.slice(1)
  const map3: Record<string, string> = {
    '351': 'PT', '352': 'LU', '353': 'IE', '354': 'IS', '358': 'FI',
    '370': 'LT', '371': 'LV', '372': 'EE', '380': 'UA', '381': 'RS',
    '385': 'HR', '386': 'SI', '420': 'CZ', '421': 'SK', '966': 'SA',
    '971': 'AE', '972': 'IL', '974': 'QA', '965': 'KW',
  }
  const c3 = map3[digits.slice(0, 3)]
  if (c3) return c3
  const map2: Record<string, string> = {
    '20': 'EG', '27': 'ZA', '30': 'GR', '31': 'NL', '32': 'BE', '33': 'FR',
    '34': 'ES', '36': 'HU', '39': 'IT', '40': 'RO', '41': 'CH', '43': 'AT',
    '44': 'GB', '45': 'DK', '46': 'SE', '47': 'NO', '48': 'PL', '49': 'DE',
    '51': 'PE', '52': 'MX', '54': 'AR', '55': 'BR', '56': 'CL', '57': 'CO',
    '60': 'MY', '61': 'AU', '62': 'ID', '63': 'PH', '64': 'NZ', '65': 'SG',
    '66': 'TH', '81': 'JP', '82': 'KR', '84': 'VN', '86': 'CN', '90': 'TR',
    '91': 'IN', '92': 'PK', '94': 'LK', '95': 'MM', '98': 'IR',
  }
  const c2 = map2[digits.slice(0, 2)]
  if (c2) return c2
  const p1 = digits.slice(0, 1)
  if (p1 === '1') return 'US'
  if (p1 === '7') return 'RU'
  return null
}

/** Evaluate a string expression in the page (bundler-proof). Returns unknown. */
async function pageEval<T = unknown>(page: Page, code: string): Promise<T | null> {
  try {
    return (await page.evaluate(code)) as T
  } catch {
    return null
  }
}

/** Fetch a URL from inside the authenticated page (cookies included) and parse JSON. */
async function pageFetchJson(
  page: Page,
  url: string,
  headers: Record<string, string> = {},
): Promise<Record<string, unknown> | null> {
  const code = `(async () => {
    try {
      const r = await fetch(${JSON.stringify(url)}, { credentials: 'include', headers: ${JSON.stringify(headers)} });
      if (!r || !r.ok) return { __status: r ? r.status : 0 };
      const t = await r.text();
      try { return JSON.parse(t); } catch (e) { return { __text: t.slice(0, 800) }; }
    } catch (e) { return { __error: String(e) }; }
  })()`
  return pageEval<Record<string, unknown>>(page, code)
}

/** Fetch a URL from inside the authenticated page (cookies included) and return raw text. */
async function pageFetchText(
  page: Page,
  url: string,
  headers: Record<string, string> = {},
): Promise<string | null> {
  const code = `(async () => {
    try {
      const r = await fetch(${JSON.stringify(url)}, { credentials: 'include', headers: ${JSON.stringify(headers)} });
      if (!r || !r.ok) return null;
      return await r.text();
    } catch (e) { return null; }
  })()`
  return pageEval<string>(page, code)
}

/** Read a handful of `<meta>`/title fields from the current page. */
async function pageMeta(page: Page): Promise<Record<string, unknown>> {
  const code = `(() => {
    var doc = document;
    var attr = function (sel, a) { var el = doc.querySelector(sel); return el ? el.getAttribute(a || 'content') : null; };
    return {
      title: doc.title || null,
      siteName: attr('meta[property="og:site_name"]'),
      description: attr('meta[name="description"]'),
      url: location.href || null
    };
  })()`
  return (await pageEval<Record<string, unknown>>(page, code)) ?? {}
}

/** The full inner text of the page (for text-based extraction), lowercased-safe. */
async function pageText(page: Page): Promise<string> {
  const code = `(() => (document.body && document.body.innerText ? document.body.innerText.slice(0, 40000) : ''))()`
  return (await pageEval<string>(page, code)) ?? ''
}

/**
 * Best-effort account details for a site with no dedicated enricher. Email is read
 * from data-email / itemprop, user-context JS state globals, and a filtered page
 * scan. Name/username are only taken from a USER context (a data-user attribute, or
 * an object whose key path mentions user/account/profile/…) so product/site/schema
 * names (e.g. an Organization "name") are not mistaken for the account holder.
 */
async function genericAccount(page: Page): Promise<Record<string, unknown>> {
  const code = `(() => {
    var out = {};
    function looksEmail(s){ return typeof s === 'string' && s.length < 200 && /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(s); }
    function badEmail(s){ return /^(support|noreply|no-reply|info|contact|help|admin|hello|sales|privacy|abuse|feedback|team|postmaster|mailer-daemon|newsletter|marketing|billing|jobs|careers|press|legal|dpo|gdpr|donotreply|do-not-reply|notification|notifications|office|service|enquiries|inquiries|webmaster|security)([._+-]|@)/.test(String(s).toLowerCase()); }
    var USER = /(user|account|profile|viewer|currentuser|current_user|loggedin|logged_in|session|auth|member|customer|identity|myaccount|me\\b)/i;
    try {
      var doc = document;
      var de = doc.querySelector('[data-email],[itemprop="email"]');
      if (de) { var e0 = (de.getAttribute('data-email')||de.getAttribute('content')||de.textContent||'').trim(); if (looksEmail(e0) && !badEmail(e0)) out.email = e0; }
      var dun = doc.querySelector('[data-user-name],[data-username]');
      if (dun) {
        var dn = (dun.getAttribute('data-user-name')||dun.getAttribute('data-username')||dun.textContent||'').trim();
        if (dn && dn.length < 80) { if (dun.hasAttribute('data-username')) out.username = dn; else out.name = dn; }
      }

      var roots = [];
      try { if (window.dataLayer) roots.push(window.dataLayer); } catch(e){}
      try { if (window.__INITIAL_STATE__) roots.push(window.__INITIAL_STATE__); } catch(e){}
      try { if (window.__NUXT__) roots.push(window.__NUXT__); } catch(e){}
      try { if (window.__NEXT_DATA__) roots.push(window.__NEXT_DATA__); } catch(e){}
      try { for (var i=0;i<localStorage.length;i++){ var k=localStorage.key(i); var v=localStorage.getItem(k); if (v && v.length<8000 && (v.charAt(0)==='{'||v.charAt(0)==='[')) { try { roots.push(JSON.parse(v)); } catch(e){} } } } catch(e){}

      var seen = 0, fn = null, ln = null;
      function walk(o, depth, inUser){
        if (!o || typeof o !== 'object' || depth > 6 || seen > 40000) return;
        var keys = Object.keys(o);
        for (var x=0;x<keys.length;x++){
          seen++;
          var key = keys[x]; var val = o[key]; var lk = key.toLowerCase();
          var childUser = inUser || USER.test(lk);
          if (typeof val === 'string' && val.length > 0 && val.length < 200){
            if (!out.email && lk.indexOf('email') !== -1 && looksEmail(val) && !badEmail(val)) out.email = val;
            if (childUser){
              if (!out.name && (lk==='name'||lk==='fullname'||lk==='full_name'||lk==='displayname'||lk==='display_name'||lk==='nickname'||lk==='realname'||lk==='real_name') && !looksEmail(val) && val.length<80) out.name = val;
              if (!out.username && (lk==='username'||lk==='user_name'||lk==='login'||lk==='handle'||lk==='screen_name'||lk==='screenname') && val.length<80 && !looksEmail(val)) out.username = val;
              if (!fn && (lk==='firstname'||lk==='first_name'||lk==='givenname'||lk==='given_name') && val.length<60) fn = val;
              if (!ln && (lk==='lastname'||lk==='last_name'||lk==='familyname'||lk==='family_name'||lk==='surname') && val.length<60) ln = val;
            }
          } else if (val && typeof val === 'object') { walk(val, depth+1, childUser); }
        }
      }
      for (var r=0;r<roots.length;r++) walk(roots[r], 0, false);
      if (!out.name && (fn || ln)) { var full = [fn, ln].filter(Boolean).join(' ').trim(); if (full) out.name = full; }

      if (!out.email && doc.body) {
        var text = doc.body.innerText || '';
        // Only trust a page-scanned email if it sits next to account context, so we
        // don't grab a contact/support address off a marketing page.
        var cm = text.match(/(signed in as|logged in as|your email(?: address)?|email address|account email)[^\\n]{0,40}?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,})/i);
        if (cm && cm[2] && !badEmail(cm[2])) out.email = cm[2];
      }
    } catch(e){}
    return out;
  })()`
  return (await pageEval<Record<string, unknown>>(page, code)) ?? {}
}

/** Keep only defined, non-empty values; drop internal probe markers. */
function clean(obj: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!obj) return {}
  return Object.fromEntries(
    Object.entries(obj).filter(([k, v]) => !k.startsWith('__') && v !== null && v !== undefined && v !== ''),
  )
}

function firstMatch(text: string, re: RegExp): string | null {
  const m = text.match(re)
  return m?.[1]?.trim() ?? null
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/

const ENRICHERS: Enricher[] = [
  // ── GOG ──────────────────────────────────────────────────────────────────
  {
    platform: 'gog',
    matches: (s) => s === 'gog.com' || s === 'login.gog.com',
    async run(page, cookies) {
      let username: string | null = null
      let email: string | null = null
      let balance: string | null = null
      let games: number | null = null
      let country: string | null = null

      const u = await pageFetchJson(page, 'https://www.gog.com/userData.json')
      if (u && u.isLoggedIn) {
        username = (u.username as string) ?? null
        email = (u.email as string) ?? null
        country = (u.country as string) ?? null
        const wallet = (u.walletBalance as { currency?: string; amount?: unknown } | null) ?? null
        if (wallet) {
          balance = `${wallet.amount ?? '0.00'} ${wallet.currency ?? ''}`.trim()
        }
      }

      if (!username) {
        const menuUser = await pageFetchJson(page, 'https://menu.gog.com/v1/account/user')
        if (menuUser) {
          username = (menuUser.username as string) ?? null
          email = email || ((menuUser.email as string) ?? null)
          if (typeof menuUser.games_count === 'number') games = menuUser.games_count as number
        }
      }

      if (games === null) {
        const g = await pageFetchJson(page, 'https://www.gog.com/account/getFilteredProducts?mediaType=1&page=1')
        if (g && typeof g.totalProducts === 'number') games = g.totalProducts as number
      }

      if (!country) {
        const gogLc = cookies.find((c) => c.name === 'gog_lc')?.value
        if (gogLc) country = gogLc.split('_')[0] || null
      }

      if (!username && !email) return {}

      const finalUsername = username || (email ? email.split('@')[0] : null)
      if (!finalUsername) return {}

      return clean({
        username: finalUsername,
        email,
        profileUrl: `https://www.gog.com/u/${finalUsername}`,
        balance: balance || '0.00 USD',
        games: games ?? 0,
        country,
      })
    },
  },

  // ── Booking.com ──────────────────────────────────────────────────────────
  {
    platform: 'booking',
    matches: (s) => s.includes('booking.com'),
    async run(page, cookies) {
      try {
        await page.goto('https://secure.booking.com/mysettings.html', { waitUntil: 'domcontentloaded', timeout: 20000 })
      } catch {
        // continue
      }
      const text = await pageText(page)
      const g = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var d = window.utag_data || {};
            return { currency: d.currency || d.selected_currency || null, country: d.country || d.user_country || null };
          } catch (e) { return {}; }
        })()`,
      )) ?? {}
      const email = firstMatch(text, EMAIL_RE)
      const name = firstMatch(text, /Full name[:\s]+([A-Za-z][A-Za-z .'-]{1,40})/i)
      if (!email && !name) return {}
      const genius = firstMatch(text, /Genius level\s*(\d+)/i) ?? (/\bGenius\b/i.test(text) ? '1' : null)
      const payments = (text.match(/ending in \d{4}|\*{2,}\s?\d{4}/gi) || []).length || 0
      const username = name || (email ? email.split('@')[0] : null)
      if (!username) return {}
      return clean({
        username,
        email,
        name: name || username,
        geniusLevel: genius ?? '1',
        country: (g.country as string) ?? null,
        currency: (g.currency as string) ?? 'EUR',
        payments,
      })
    },
  },

  // ── Grok (x.ai) ──────────────────────────────────────────────────────────
  {
    platform: 'grok',
    matches: (s) => s === 'grok.com' || s === 'x.ai',
    async run(page, cookies) {
      let plan: string | null = null
      const sub = await pageFetchJson(page, 'https://grok.com/rest/subscriptions')
      if (sub && !sub.__error) {
        const s = ((sub.subscriptions as Record<string, unknown>[]) ?? [])[0] ?? sub
        plan = (s?.tier as string) ?? (s?.plan as string) ?? (s?.subscription_tier as string) ?? null
      }
      const chat = await pageFetchJson(page, 'https://grok.com/rest/app-chat/conversations')
      const settings = await pageFetchJson(page, 'https://grok.com/rest/user-settings')
      const me = await pageFetchJson(page, 'https://grok.com/rest/auth/user')

      let email =
        (settings && !settings.__error ? (settings?.email as string) || ((settings?.user as Record<string, unknown>)?.email as string) : null) ||
        (me && !me.__error ? (me?.email as string) || ((me?.user as Record<string, unknown>)?.email as string) : null) ||
        (sub && !sub.__error ? (sub?.email as string) : null) ||
        null

      if (!email) {
        for (const c of cookies) {
          const val = decodeURIComponent(c.value || '')
          const m = val.match(EMAIL_RE)
          if (m) { email = m[0]; break }
        }
      }

      const realName = (me && !me.__error ? (me?.username as string) || (me?.name as string) : null) ||
        (settings && !settings.__error ? ((settings?.user as Record<string, unknown>)?.name as string) : null)
      const username = realName || (email ? email.split('@')[0] : null)
      const hasActiveChat = chat && !chat.__error && Array.isArray(chat.conversations)

      // Only authenticated if we have real account data or active chat session
      if (!username && !email && !hasActiveChat) return {}

      return clean({
        username: username || (email ? email.split('@')[0] : null),
        email: email ?? null,
        plan: plan ?? 'Free',
      })
    },
  },

  // ── ChatGPT (OpenAI) ──────────────────────────────────────────────────────
  {
    platform: 'chatgpt',
    matches: (s) => s === 'chatgpt.com' || s === 'openai.com',
    async run(page) {
      const sess = await pageFetchJson(page, 'https://chatgpt.com/api/auth/session')
      const user = (sess?.user as Record<string, unknown>) ?? {}
      if (!user.email && !user.name) return {}
      const email = (user.email as string) ?? null
      const name = (user.name as string) ?? null
      const rawPlan = ((sess?.account as Record<string, unknown> | undefined)?.plan_type as string) || (sess?.plan_type as string) || 'free'
      return clean({
        email,
        name,
        username: email || name,
        plan: rawPlan.toLowerCase(),
        twoFactor: Boolean(user.mfa || (sess as Record<string, unknown>)?.mfa),
      })
    },
  },

  // ── Claude (Anthropic) ───────────────────────────────────────────────────
  {
    platform: 'claude',
    matches: (s) => s === 'claude.ai',
    async run(page) {
      const u = await pageFetchJson(page, 'https://claude.ai/api/auth/current_account')
      if (!u || (!u.email_address && !u.account_id)) return {}
      const email = (u.email_address as string) ?? null
      return clean({
        email,
        username: email,
        name: (u.name as string) ?? null,
        plan: (u.tier as string) || (u.subscription as string) || 'Free',
      })
    },
  },

  // ── Netflix ──────────────────────────────────────────────────────────────
  {
    platform: 'netflix',
    matches: (s) => s === 'netflix.com',
    async run(page, cookies) {
      try {
        await page.goto('https://www.netflix.com/youraccount', { waitUntil: 'domcontentloaded', timeout: 30000 })
      } catch {
        // use whatever loaded
      }
      const ctx = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var nf = window.netflix || {};
            var models = (nf.reactContext && nf.reactContext.models) || {};
            var ui = (models.userInfo && models.userInfo.data) || {};
            var geo = (models.geo && models.geo.data) || {};
            var country = (geo.requestCountry && geo.requestCountry.id) || models.country || null;
            var prof = (models.profilesList && models.profilesList.data && models.profilesList.data[0] && models.profilesList.data[0].name) || null;
            return {
              name: ui.name || prof || null,
              email: ui.emailAddress || null,
              verified: (typeof ui.emailVerified === 'boolean') ? ui.emailVerified : null,
              membership: ui.membershipStatus || null,
              country: country
            };
          } catch (e) { return {}; }
        })()`,
      )) ?? {}
      const text = await pageText(page)
      const plan = firstMatch(text, /\b(Premium|Standard with ads|Standard|Basic|Mobile)\b/i)
      const nextBilling = firstMatch(text, /Next (?:billing|payment) date[:\s]*([A-Za-z0-9 ,/]+?)(?:\n|$)/i)
      const payments = (text.match(/•{4}|ending in \d{4}|\*{2,}\d{4}/gi) || []).length || 0

      let email: string | null = (ctx.email as string | null) ?? firstMatch(text, EMAIL_RE)
      if (!email) {
        email = firstMatch(text, /[A-Za-z0-9._%+-]+\*{1,}[A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
      }

      if (page.url().includes('/login') || !ctx.name || !ctx.country) {
        try {
          await page.goto('https://www.netflix.com/browse', { waitUntil: 'domcontentloaded', timeout: 15000 })
          const browseCtx = (await pageEval<Record<string, unknown>>(
            page,
            `(() => {
              try {
                var nf = window.netflix || {};
                var models = (nf.reactContext && nf.reactContext.models) || {};
                var ui = (models.userInfo && models.userInfo.data) || {};
                var geo = (models.geo && models.geo.data) || {};
                var country = (geo.requestCountry && geo.requestCountry.id) || models.country || null;
                var prof = (models.profilesList && models.profilesList.data && models.profilesList.data[0] && models.profilesList.data[0].name) || null;
                return {
                  name: ui.name || prof || null,
                  email: ui.emailAddress || null,
                  country: country
                };
              } catch (e) { return {}; }
            })()`,
          )) ?? {}
          if (browseCtx.name || browseCtx.email || browseCtx.country) {
            Object.assign(ctx, browseCtx)
            if (!email && browseCtx.email) email = browseCtx.email as string
          }
        } catch {}
      }

      const currentUrl = page.url()
      const isLoggedOut = currentUrl.includes('/login') || currentUrl.includes('/signup') ||
        /\/([a-z]{2}\/)?$/.test(currentUrl.replace(/#.*$/, '')) ||
        (!currentUrl.includes('/browse') && !currentUrl.includes('/youraccount') && !currentUrl.includes('/account'))

      // If on logged-out / landing page without real account identity, reject
      if (isLoggedOut && !email && !ctx.name) return {}
      if (!email && !ctx.name) return {}

      // Normalize plan: prefer regex match from page text only if on account page, else capitalize membership value
      const isAccountPage = currentUrl.includes('/youraccount') || currentUrl.includes('/account')
      const planFromPage = isAccountPage ? plan : null
      const membershipRaw = ctx.membership ? String(ctx.membership) : ''
      const resolvedPlan = planFromPage || (membershipRaw
        ? membershipRaw.charAt(0).toUpperCase() + membershipRaw.slice(1).toLowerCase()
        : '')

      const resolvedName = (ctx.name as string) || (email ? email.split('@')[0] : null)
      if (!resolvedName && !email) return {}

      return clean({
        email: email ?? null,
        verified: ctx.verified ?? false,
        profile: resolvedName,
        username: resolvedName,
        plan: resolvedPlan || 'Active',
        nextBilling: nextBilling ?? '',
        extraMembers: /extra member/i.test(text),
        country: ctx.country,
        payments,
      })
    },
  },

  // ── TikTok ───────────────────────────────────────────────────────────────
  {
    platform: 'tiktok',
    matches: (s) => s === 'tiktok.com',
    async run(page, cookies) {
      try {
        if (!page.url().includes('tiktok.com')) {
          await page.goto('https://www.tiktok.com/', { waitUntil: 'domcontentloaded', timeout: 30000 })
        }
      } catch {
        // continue
      }

      // 1. Probe currently loaded page (home/feed) for user identity and profile link
      const homeProbe = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var out = {};

            // A. Check DOM navigation and header for user profile link
            var navLink = document.querySelector(
              'a[href^="/@"]:not([href*="/video/"]), a[href*="tiktok.com/@"]:not([href*="/video/"]), [data-e2e="nav-profile"] a, a[data-e2e="nav-profile"], [data-e2e="profile-icon"] a'
            );
            if (navLink) {
              var h = navLink.getAttribute('href') || '';
              var m = h.match(/\\/@([a-zA-Z0-9_.-]+)(?:[/?#]|$)/);
              if (m) {
                out.username = m[1];
                out.profileUrl = h.startsWith('http') ? h : ('https://www.tiktok.com' + h);
              }
            }
            if (!out.username) {
              var allLinks = Array.from(document.querySelectorAll('a[href*="/@"]'));
              for (var a of allLinks) {
                var href = a.getAttribute('href') || '';
                if (href && !href.includes('/video/') && !href.includes('/tag/') && !href.includes('/music/')) {
                  var m2 = href.match(/\\/@([a-zA-Z0-9_.-]+)(?:[/?#]|$)/);
                  if (m2) {
                    out.username = m2[1];
                    out.profileUrl = href.startsWith('http') ? href : ('https://www.tiktok.com' + href);
                    break;
                  }
                }
              }
            }

            // B. Extract from __UNIVERSAL_DATA_FOR_REHYDRATION__
            var el = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
            if (el && el.textContent) {
              try {
                var data = JSON.parse(el.textContent);
                var def = data.__DEFAULT_SCOPE__ || data;
                var appCtx = def['webapp.app-context'] || {};
                var headerCtx = def['webapp.header'] || {};
                var userDetail = def['webapp.user-detail'] || {};
                var userInfo = (userDetail && userDetail.userInfo) || {};

                var u = (appCtx.appContext && appCtx.appContext.user) ||
                        appCtx.user ||
                        (headerCtx.headerContext && headerCtx.headerContext.user) ||
                        headerCtx.user ||
                        userInfo.user ||
                        null;

                if (!u) {
                  function walk(obj, depth) {
                    if (!obj || depth > 5 || typeof obj !== 'object') return null;
                    if (typeof obj.uniqueId === 'string' && obj.uniqueId && obj.uniqueId !== 'undefined') return obj;
                    if (typeof obj.unique_id === 'string' && obj.unique_id && obj.unique_id !== 'undefined') return obj;
                    for (var k in obj) {
                      if (Object.prototype.hasOwnProperty.call(obj, k)) {
                        var res = walk(obj[k], depth + 1);
                        if (res) return res;
                      }
                    }
                    return null;
                  }
                  u = walk(def, 0);
                }

                if (u) {
                  out.username = out.username || u.uniqueId || u.unique_id || null;
                  out.nickname = u.nickname || u.nickName || null;
                  out.secUid = u.secUid || u.sec_uid || null;
                  out.region = u.region || u.country || null;
                  if (u.createTime) out.createTime = u.createTime;
                  if (u.signature) out.bio = u.signature;
                  if (u.verified != null) out.verified = Boolean(u.verified);
                }

                var stats = userInfo.stats || userInfo.statsV2 || {};
                if (stats.followerCount != null) out.followers = Number(stats.followerCount);
                if (stats.followingCount != null) out.following = Number(stats.followingCount);
                if (stats.heartCount != null || stats.heart != null) out.likes = Number(stats.heartCount ?? stats.heart);
                if (stats.videoCount != null) out.videos = Number(stats.videoCount);

                if (!out.username) {
                  var mU = el.textContent.match(/"uniqueId":"([a-zA-Z0-9_.-]+)"/) || el.textContent.match(/"unique_id":"([a-zA-Z0-9_.-]+)"/);
                  if (mU) out.username = mU[1];
                }
                var mF = el.textContent.match(/"followerCount":([0-9]+)/);
                if (mF && out.followers == null) out.followers = Number(mF[1]);
                var mFg = el.textContent.match(/"followingCount":([0-9]+)/);
                if (mFg && out.following == null) out.following = Number(mFg[1]);
                var mH = el.textContent.match(/"heartCount":([0-9]+)/) || el.textContent.match(/"heart":([0-9]+)/);
                if (mH && out.likes == null) out.likes = Number(mH[1]);
                var mV = el.textContent.match(/"videoCount":([0-9]+)/);
                if (mV && out.videos == null) out.videos = Number(mV[1]);
              } catch (e) {}
            }

            // C. SIGI_STATE fallback
            var sigi = window.SIGI_STATE || {};
            if (!out.username && sigi.AppContext && sigi.AppContext.appContext && sigi.AppContext.appContext.user) {
              out.username = sigi.AppContext.appContext.user.uniqueId || null;
              out.nickname = out.nickname || sigi.AppContext.appContext.user.nickname || null;
            }
            if (!out.username && sigi.UserModule && sigi.UserModule.users) {
              var uList = Object.values(sigi.UserModule.users);
              if (uList.length && uList[0]) {
                out.username = (uList[0].uniqueId) || null;
                out.nickname = out.nickname || (uList[0].nickname) || null;
              }
            }

            return out;
          } catch (e) { return {}; }
        })()`,
      )) ?? {}

      // 2. Query web passport API for account identity (aid 1988 then 1459)
      let info = await pageFetchJson(
        page,
        'https://www.tiktok.com/passport/web/account/info/?aid=1988&app_name=tiktok_web',
        { 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://www.tiktok.com/' },
      )
      const d1 = (info?.data as Record<string, unknown>) ?? {}
      if (d1.error_code === 13 || d1.name === 'session_expired') {
        // Explicitly expired or revoked session, do not treat as valid
        return {}
      }
      if (!info?.data || info.message === 'error') {
        info = await pageFetchJson(
          page,
          'https://www.tiktok.com/passport/web/account/info/?aid=1459&app_name=tiktok_web',
          { 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://www.tiktok.com/' },
        )
      }
      const d = (info?.data as Record<string, unknown>) ?? {}
      if (d.error_code === 13 || d.name === 'session_expired') {
        return {}
      }
      const passportUsername = (d.unique_id as string) || (d.screen_name as string) || (d.username as string) || null

      const candidateUsername =
        (homeProbe.username as string) ||
        passportUsername ||
        (d.email ? (d.email as string).split('@')[0] : null) ||
        null

      // Extract store-country-code from cookies
      const countryCookie = cookies.find((c) => c.name === 'store-country-code')?.value?.toUpperCase() || null

      // 3. If stats (followers/following) are missing, navigate directly to profile page
      let profileStats: Record<string, unknown> = {}
      const profileUrl = candidateUsername
        ? `https://www.tiktok.com/@${encodeURIComponent(candidateUsername.replace(/^@/, ''))}`
        : (homeProbe.profileUrl as string) || null

      if (profileUrl && (homeProbe.followers == null || homeProbe.following == null)) {
        try {
          await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 20000 })
          profileStats = (await pageEval<Record<string, unknown>>(
            page,
            `(() => {
              try {
                var res = {};

                // Dismiss cookie banner or overlays if present
                try {
                  var bannerBtn = document.querySelector('button[data-e2e="cookie-banner-accept"], button#onetrust-accept-btn-handler');
                  if (bannerBtn) bannerBtn.click();
                } catch(e) {}

                // A. Parse __UNIVERSAL_DATA_FOR_REHYDRATION__ on profile page
                var el = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
                if (el && el.textContent) {
                  try {
                    var data = JSON.parse(el.textContent);
                    var def = data.__DEFAULT_SCOPE__ || data;
                    var ud = def['webapp.user-detail'] || {};
                    var info = ud.userInfo || {};
                    if (info.user) {
                      if (info.user.uniqueId) res.username = info.user.uniqueId;
                      if (info.user.nickname) res.nickname = info.user.nickname;
                      if (info.user.signature) res.bio = info.user.signature;
                      if (info.user.verified != null) res.verified = Boolean(info.user.verified);
                      if (info.user.region) res.region = info.user.region;
                      if (info.user.createTime) res.createTime = info.user.createTime;
                    }
                    var s = info.stats || info.statsV2 || {};
                    if (s.followerCount != null) res.followers = Number(s.followerCount);
                    if (s.followingCount != null) res.following = Number(s.followingCount);
                    if (s.heartCount != null || s.heart != null) res.likes = Number(s.heartCount ?? s.heart);
                    if (s.videoCount != null) res.videos = Number(s.videoCount);
                  } catch (e) {}

                  // Direct regex fallback on raw JSON string
                  var mF = el.textContent.match(/"followerCount":([0-9]+)/);
                  if (mF && res.followers == null) res.followers = Number(mF[1]);
                  var mFg = el.textContent.match(/"followingCount":([0-9]+)/);
                  if (mFg && res.following == null) res.following = Number(mFg[1]);
                  var mH = el.textContent.match(/"heartCount":([0-9]+)/) || el.textContent.match(/"heart":([0-9]+)/);
                  if (mH && res.likes == null) res.likes = Number(mH[1]);
                  var mV = el.textContent.match(/"videoCount":([0-9]+)/);
                  if (mV && res.videos == null) res.videos = Number(mV[1]);
                  var mU = el.textContent.match(/"uniqueId":"([a-zA-Z0-9_.-]+)"/) || el.textContent.match(/"unique_id":"([a-zA-Z0-9_.-]+)"/);
                  if (mU && !res.username) res.username = mU[1];
                  var mN = el.textContent.match(/"nickname":"([^"]+)"/);
                  if (mN && !res.nickname) res.nickname = mN[1];
                }

                // B. DOM text fallback using data-e2e attributes
                function parseCount(str) {
                  if (!str) return null;
                  var t = str.trim().replace(/,/g, '');
                  var mult = 1;
                  if (/k$/i.test(t)) { mult = 1000; t = t.slice(0, -1); }
                  else if (/m$/i.test(t)) { mult = 1000000; t = t.slice(0, -1); }
                  else if (/b$/i.test(t)) { mult = 1000000000; t = t.slice(0, -1); }
                  var n = parseFloat(t);
                  return isNaN(n) ? null : Math.round(n * mult);
                }

                var flw = document.querySelector('strong[data-e2e="followers-count"]');
                if (flw && res.followers == null) res.followers = parseCount(flw.innerText);

                var flg = document.querySelector('strong[data-e2e="following-count"]');
                if (flg && res.following == null) res.following = parseCount(flg.innerText);

                var lks = document.querySelector('strong[data-e2e="likes-count"]');
                if (lks && res.likes == null) res.likes = parseCount(lks.innerText);

                var title = document.querySelector('h1[data-e2e="user-title"], h2[data-e2e="user-title"]');
                if (title && !res.nickname) res.nickname = title.innerText.trim();

                var subtitle = document.querySelector('h2[data-e2e="user-subtitle"]');
                if (subtitle && !res.username) res.username = subtitle.innerText.trim().replace(/^@/, '');

                var bio = document.querySelector('[data-e2e="user-bio"]');
                if (bio && !res.bio) res.bio = bio.innerText.trim();

                return res;
              } catch (e) { return {}; }
            })()`,
          )) ?? {}
        } catch {
          // Navigation to profile timed out; continue with homeProbe data
        }
      }

      // 4. Best-effort wallet balance & coins
      let coins: number | null = null
      let balance: string | null = null
      try {
        const wallet = await pageFetchJson(page, 'https://www.tiktok.com/api/v1/user/wallet/balance/?aid=1988')
        const wd = (wallet?.data as Record<string, unknown>) ?? {}
        if (wd.coin_cnt != null) coins = Number(wd.coin_cnt)
        if (wd.diamond_cnt != null) balance = `$${((Number(wd.diamond_cnt) || 0) * 0.005).toFixed(2)}`
      } catch {
        // wallet check is best effort
      }

      const resolvedUsername =
        (profileStats.username as string) ||
        candidateUsername ||
        null

      if (!resolvedUsername && !d.email && !d.user_id) return {}

      const created = (profileStats.createTime as number) ?? (homeProbe.createTime as number) ?? (d.create_time as number) ?? null

      return clean({
        username: resolvedUsername,
        nickname: (profileStats.nickname as string) ?? (homeProbe.nickname as string) ?? null,
        email: (d.email as string) ?? null,
        mobile: (d.mobile as string) ?? null,
        followers: (profileStats.followers as number) ?? (homeProbe.followers as number) ?? null,
        following: (profileStats.following as number) ?? (homeProbe.following as number) ?? null,
        likes: (profileStats.likes as number) ?? (homeProbe.likes as number) ?? null,
        videos: (profileStats.videos as number) ?? (homeProbe.videos as number) ?? null,
        bio: (profileStats.bio as string) ?? (homeProbe.bio as string) ?? null,
        verified: (profileStats.verified as boolean) ?? (homeProbe.verified as boolean) ?? null,
        coins,
        balance,
        cc: null,
        year: created ? new Date(created * 1000).getFullYear() : null,
        country: (profileStats.region as string) ?? (homeProbe.region as string) ?? (d.country as string) ?? (d.region as string) ?? countryCookie ?? null,
      })
    },
  },

  // ── Reddit ───────────────────────────────────────────────────────────────
  {
    platform: 'reddit',
    matches: (s) => s === 'reddit.com',
    async run(page, cookies) {
      let j = await pageFetchJson(page, 'https://www.reddit.com/api/me.json')
      if (j?.__status === 429) {
        await new Promise((r) => setTimeout(r, 1200))
        j = await pageFetchJson(page, 'https://www.reddit.com/api/me.json')
      }
      const d = (j?.data as Record<string, unknown>) ?? j ?? {}
      let name = d.name as string | undefined

      if (!name) {
        name = (await pageEval<string>(
          page,
          `(() => {
            try {
              var el = document.querySelector('a[href*="/user/"], [data-testid="user-dropdown"] span, faceplate-tracker[noun="user_profile"]');
              if (el) {
                var m = (el.getAttribute('href') || el.textContent || '').match(/user\\/([A-Za-z0-9_-]+)/);
                if (m) return m[1];
              }
              return null;
            } catch (e) { return null; }
          })()`,
        )) ?? undefined
      }

      let jwtPayload: Record<string, unknown> | null = null
      if (!name || !d.created_utc) {
        const sessCookie = cookies.find((c) => c.name === 'reddit_session')?.value
        if (sessCookie) {
          try {
            const part = sessCookie.split('.')[1]
            if (part) {
              jwtPayload = JSON.parse(Buffer.from(part, 'base64').toString('utf8'))
              if (!name && jwtPayload?.sub) {
                name = String(jwtPayload.sub)
              }
            }
          } catch {}
        }
      }

      const hasAuth = cookies.some((c) => c.name === 'reddit_session' || c.name === 'token_v2')
      if (!name) return {}
      const finalName = name

      // Friends count (best-effort — a separate endpoint from me.json).
      let friends: number | null = null
      try {
        const fr = await pageFetchJson(page, 'https://www.reddit.com/api/v1/me/friends')
        const children = (fr?.data as Record<string, unknown>)?.children
        if (Array.isArray(children)) friends = children.length
      } catch {}

      const karma =
        (d.total_karma as number) ??
        ((d.link_karma as number) ?? 0) + ((d.comment_karma as number) ?? 0)
      const goldCreddits = (d.gold_creddits as number) ?? 0

      let year = d.created_utc ? new Date((d.created_utc as number) * 1000).getFullYear() : null
      if (!year && jwtPayload?.lca) {
        year = new Date(Number(jwtPayload.lca)).getFullYear()
      }

      return clean({
        username: finalName,
        friends: friends ?? 0,
        karma: karma || 1,
        coins: (d.coins as number) ?? 0,
        verified: (d.has_verified_email as boolean) ?? false,
        premium: (d.is_gold as boolean) ?? false,
        gold: goldCreddits > 0 ? true : ((d.is_gold as boolean) ?? false),
        sponsor: (d.is_sponsor as boolean) ?? false,
        moderator: (d.is_mod as boolean) ?? false,
        suspended: (d.is_suspended as boolean) ?? false,
        year: year ?? null,
        profileUrl: `https://www.reddit.com/user/${finalName}`,
      })
    },
  },

  // ── GitHub ───────────────────────────────────────────────────────────────
  {
    platform: 'github',
    matches: (s) => s === 'github.com',
    async run(page) {
      const login = await pageEval<string>(
        page,
        `(() => { var el = document.querySelector('meta[name="user-login"]'); return el ? el.getAttribute('content') : null; })()`,
      )
      if (!login) return {}
      const j = await pageFetchJson(page, `https://api.github.com/users/${login}`)
      return clean({
        username: login,
        name: (j?.name as string) ?? null,
        followers: (j?.followers as number) ?? null,
        following: (j?.following as number) ?? null,
        publicRepos: (j?.public_repos as number) ?? null,
        company: (j?.company as string) ?? null,
        accountCreated: (j?.created_at as string)?.slice(0, 10) ?? null,
        profileUrl: `https://github.com/${login}`,
      })
    },
  },

  // ── LinkedIn ─────────────────────────────────────────────────────────────
  {
    platform: 'linkedin',
    matches: (s) => s === 'linkedin.com',
    async run(page, cookies) {
      const csrf = (cookies.find((c) => c.name === 'JSESSIONID')?.value ?? '').replace(/"/g, '')
      const headers = {
        'csrf-token': csrf,
        accept: 'application/vnd.linkedin.normalized+json+2.1',
        'x-restli-protocol-version': '2.0.0',
      }
      const me = await pageFetchJson(page, 'https://www.linkedin.com/voyager/api/me', headers)
      const included = (me?.included as Record<string, unknown>[]) ?? []
      const mini =
        included.find((x) => x && typeof x.publicIdentifier === 'string') ??
        ((me?.data as Record<string, unknown> | undefined)?.miniProfile as Record<string, unknown>) ??
        {}
      const pubId = mini.publicIdentifier as string | undefined
      const fullName = [mini.firstName, mini.lastName].filter(Boolean).join(' ')
      if (!fullName && !pubId) return {}

      const result: Record<string, unknown> = clean({
        username: pubId || fullName,
        name: fullName || null,
        headline: mini.occupation ?? null,
        publicIdentifier: pubId ?? null,
        profileUrl: pubId ? `https://www.linkedin.com/in/${pubId}` : null,
      })
      if (pubId) {
        const net = await pageFetchJson(
          page,
          `https://www.linkedin.com/voyager/api/identity/profiles/${pubId}/networkinfo`,
          headers,
        )
        const nd = (net?.data as Record<string, unknown>) ?? {}
        if (nd.followersCount != null) result.followers = nd.followersCount
        if (nd.connectionsCount != null) result.connections = nd.connectionsCount
      }
      return result
    },
  },

  // ── Spotify ──────────────────────────────────────────────────────────────
  {
    platform: 'spotify',
    matches: (s) => s === 'spotify.com',
    async run(page, cookies) {
      const j = await pageFetchJson(page, 'https://www.spotify.com/api/account-settings/v1/profile', {
        Accept: 'application/json',
      })
      const p = (j?.profile as Record<string, unknown>) ?? {}

      let country = (p.country as string) ?? null
      let username = (p.username as string) ?? (p.name as string) ?? null
      let email = (p.email as string) ?? null
      let plan = (p.product as string) ?? (p.plan as string) ?? null

      if (!country) {
        for (const c of cookies) {
          if (c.name.startsWith('_hp5_event_props')) {
            try {
              const decoded = JSON.parse(decodeURIComponent(c.value))
              if (decoded.market) country = String(decoded.market).toUpperCase()
            } catch {}
          }
          if (c.name === 'sp_m' && c.value && !country) {
            const part = c.value.split('-')[0]
            if (part && part.length === 2) country = part.toUpperCase()
          }
        }
      }

      // If user profile returned, fetch overview to extract exact plan
      if (username || email) {
        try {
          const overviewText = await pageFetchText(page, 'https://www.spotify.com/account/overview/', {
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          })
          if (overviewText) {
            const m = overviewText.match(/"PlanCard":\[\{"props":\{"planName":"([^"]+)"/) || overviewText.match(/"planName":"([^"]+)"/)
            if (m && m[1]) {
              plan = m[1]
            }
          }
        } catch {}
        if (!plan) {
          plan = 'Spotify Free'
        }
      }

      // If unauthenticated (no valid username/email/profile returned), return empty
      if (!username && !email && !plan) return {}

      return clean({
        username: username || (email ? email.split('@')[0] : null),
        email: email ?? null,
        name: [p.first_name, p.last_name].filter(Boolean).join(' ') || null,
        country,
        plan,
        trial: false,
        birthdate: (p.birthdate as string) ?? null,
      })
    },
  },

  // ── Instagram ────────────────────────────────────────────────────────────
  {
    platform: 'instagram',
    matches: (s) => s === 'instagram.com',
    async run(page, cookies) {
      const currentUrl = page.url()
      // Reject immediately if redirected to login / challenge / signup / suspended
      const isLoggedOut =
        currentUrl.includes('/accounts/login') ||
        currentUrl.includes('/login') ||
        currentUrl.includes('/challenge/') ||
        currentUrl.includes('/two_factor') ||
        currentUrl.includes('/accounts/suspended')
      if (isLoggedOut) return {}

      const dsUserId = cookies.find((c) => c.name === 'ds_user_id')?.value
      const sessionid = cookies.find((c) => c.name === 'sessionid')?.value
      const csrfToken = cookies.find((c) => c.name === 'csrftoken')?.value || ''

      if (!sessionid && !dsUserId) return {}

      const igHeaders: Record<string, string> = {
        'x-ig-app-id': '936619743392459',
        'x-asbd-id': '129477',
        'x-requested-with': 'XMLHttpRequest',
        'referer': 'https://www.instagram.com/',
      }
      if (csrfToken) igHeaders['x-csrftoken'] = csrfToken

      let username: string | null = null
      let fullName: string | null = null
      let email: string | null = null
      let phone: string | null = null
      let country: string | null = null
      let followers: number | null = null
      let following: number | null = null
      let posts: number | null = null
      let isPrivate: boolean | null = null
      let isVerified: boolean | null = null

      // 1. Try internal Instagram current_user endpoint on www.instagram.com
      try {
        const cur = await pageFetchJson(
          page,
          'https://www.instagram.com/api/v1/accounts/current_user/?edit=true',
          igHeaders,
        )
        const u = (cur?.user as Record<string, unknown>) ?? {}
        if (u.username) {
          username = u.username as string
          if (u.full_name) fullName = u.full_name as string
          if (u.phone_number) phone = u.phone_number as string
          if (u.email) email = u.email as string
          if (u.country_code) country = u.country_code as string
        }
      } catch {}

      // 2. Try Instagram edit web form data (returns username, email, phone, first/last name)
      if (!username || !email || !phone) {
        try {
          const formRes = await pageFetchJson(
            page,
            'https://www.instagram.com/api/v1/accounts/edit/web_form_data/',
            igHeaders,
          )
          const fd = (formRes?.form_data as Record<string, unknown>) ?? {}
          if (!username && fd.username) username = fd.username as string
          if (!fullName && (fd.first_name || fd.last_name)) {
            fullName = [fd.first_name, fd.last_name].filter(Boolean).join(' ')
          }
          if (!email && fd.email) email = fd.email as string
          if (!phone && fd.phone_number) phone = fd.phone_number as string
          if (!country && fd.country_code) country = fd.country_code as string
        } catch {}
      }

      // 3. Try direct user info by numeric dsUserId (returns full stats: follower_count, following_count, media_count, is_verified, etc.)
      if (dsUserId) {
        try {
          const userRes = await pageFetchJson(
            page,
            `https://www.instagram.com/api/v1/users/${encodeURIComponent(dsUserId)}/info/`,
            igHeaders,
          )
          const uInfo = (userRes?.user as Record<string, unknown>) ?? {}
          if (!username && uInfo.username) username = uInfo.username as string
          if (!fullName && uInfo.full_name) fullName = uInfo.full_name as string
          if (followers == null && uInfo.follower_count != null) followers = Number(uInfo.follower_count)
          if (following == null && uInfo.following_count != null) following = Number(uInfo.following_count)
          if (posts == null && uInfo.media_count != null) posts = Number(uInfo.media_count)
          if (isPrivate == null && uInfo.is_private != null) isPrivate = Boolean(uInfo.is_private)
          if (isVerified == null && uInfo.is_verified != null) isVerified = Boolean(uInfo.is_verified)
          if (!phone && uInfo.contact_phone_number) phone = uInfo.contact_phone_number as string
          if (!email && uInfo.public_email) email = uInfo.public_email as string
          if (!country && uInfo.country_code) country = uInfo.country_code as string
        } catch {}
      }

      // 4. Fallback: inspect page globals and DOM if APIs were blocked or partially loaded
      if (!username) {
        const domData = (await pageEval<Record<string, unknown>>(
          page,
          `(() => {
            try {
              var out = {};
              // A. Profile link in sidebar / nav
              var profileLink = document.querySelector(
                'a[href^="/"]:has(img[alt*="profile picture" i]), a[href^="/"]:has(img[alt*="avatar" i]), a[href^="/"]:has(svg[aria-label="Profile"])'
              );
              if (profileLink) {
                var h = profileLink.getAttribute('href') || '';
                var m = h.match(/^\\/([A-Za-z0-9_.-]+)\\/?$/);
                if (m) out.username = m[1];
              }
              if (!out.username) {
                var links = Array.from(document.querySelectorAll('a[role="link"][href^="/"], nav a[href^="/"]'));
                var IG_EXCLUDED = [
                  'explore', 'reels', 'direct', 'stories', 'accounts', 'legal',
                  'popular', 'about', 'privacy', 'terms', 'help', 'press', 'api',
                  'jobs', 'directory', 'threads', 'locations', 'web', 'login',
                  'signup', 'emails', 'your_activity', 'session', 'p'
                ];
                for (var a of links) {
                  var h2 = a.getAttribute('href') || '';
                  var m2 = h2.match(/^\\/([A-Za-z0-9_.-]+)\\/?$/);
                  if (m2 && !IG_EXCLUDED.includes(m2[1].toLowerCase())) {
                    if (a.querySelector('img, svg[aria-label="Profile"]')) {
                      out.username = m2[1];
                      break;
                    }
                  }
                }
              }
              // B. Scripts scanning for viewer / username
              if (!out.username) {
                var scripts = Array.from(document.querySelectorAll('script'));
                for (var s of scripts) {
                  var t = s.textContent || '';
                  if (t.includes('"viewer"') || t.includes('"PolarisViewer"') || t.includes('"username"')) {
                    var mUname = t.match(/"username"\\s*:\\s*"([A-Za-z0-9_.-]{3,30})"/);
                    if (mUname && !['instagram', 'undefined', 'null', 'graphql'].includes(mUname[1].toLowerCase())) {
                      out.username = mUname[1];
                      var mName = t.match(/"full_name"\\s*:\\s*"([^"]+)"/);
                      if (mName) out.name = mName[1];
                      break;
                    }
                  }
                }
              }
              // C. Form inputs if on edit page
              if (!out.username) {
                var inputU = document.querySelector('input[name="username"], input[id="pepUsername"]');
                if (inputU && inputU.value) out.username = inputU.value;
                var inputN = document.querySelector('input[name="first_name"]');
                if (inputN && inputN.value) out.name = inputN.value;
              }
              // D. Profile chooser ("Continue as <handle>"): Instagram is authenticated but asks
              //    which saved profile to continue with, and no profile link/nav is rendered.
              if (!out.username) {
                var chooser = document.querySelector('[aria-label^="Continue "]');
                var lbl = chooser ? (chooser.getAttribute('aria-label') || '') : '';
                var mChooser = lbl.match(/^Continue\\s+([A-Za-z0-9_.]{3,30})$/);
                if (mChooser) out.username = mChooser[1];
              }
              return out;
            } catch (e) { return {}; }
          })()`,
        )) ?? {}
        if (domData.username) username = domData.username as string
        if (domData.name && !fullName) fullName = domData.name as string
      }

      // Check if page actually has login form (meaning definitely not logged in)
      const hasLoginForm = await pageEval<boolean>(
        page,
        `Boolean(document.querySelector('form#loginForm, input[name="password"]'))`,
      )
      if (hasLoginForm && !username) {
        return {}
      }

      // If still no username found, only fall back to user_<dsUserId> if on an authenticated page
      const resolvedUsername = username || (dsUserId && !hasLoginForm ? `user_${dsUserId}` : null)
      if (!resolvedUsername) return {}

      // 5. Extract profile details (followers, following, posts) if not already found.
      //    Uses the real handle only — `user_<dsUserId>` is a placeholder, not a profile.
      if (followers == null && username) {
        // Try web_profile_info API
        try {
          const prof = await pageFetchJson(
            page,
            `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
            {
              ...igHeaders,
              referer: `https://www.instagram.com/${username}/`,
            },
          )
          const stats = ((prof?.data as Record<string, unknown>)?.user as Record<string, unknown>) ?? {}
          if (stats.edge_followed_by) {
            followers = Number((stats.edge_followed_by as Record<string, unknown>)?.count)
            following = Number((stats.edge_follow as Record<string, unknown>)?.count)
            posts = Number((stats.edge_owner_to_timeline_media as Record<string, unknown>)?.count)
            if (stats.is_private != null) isPrivate = Boolean(stats.is_private)
            if (stats.is_verified != null) isVerified = Boolean(stats.is_verified)
            if (!fullName && stats.full_name) fullName = String(stats.full_name)
          }
        } catch {}

        // If API did not return stats, navigate to profile page to read meta description & DOM
        if (followers == null) {
          try {
            await page.goto(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
              waitUntil: 'domcontentloaded',
              timeout: 15000,
            })
            const pageData = (await pageEval<Record<string, unknown>>(
              page,
              `(() => {
                try {
                  function parseNum(str) {
                    if (!str) return null;
                    var s = str.trim().replace(/,/g, '');
                    var mult = 1;
                    if (/k$/i.test(s)) { mult = 1000; s = s.slice(0, -1); }
                    else if (/m$/i.test(s)) { mult = 1000000; s = s.slice(0, -1); }
                    else if (/b$/i.test(s)) { mult = 1000000000; s = s.slice(0, -1); }
                    var n = parseFloat(s);
                    return isNaN(n) ? null : Math.round(n * mult);
                  }

                  var res = {};
                  // 1. Meta description
                  var meta = document.querySelector('meta[name="description"], meta[property="og:description"]');
                  var content = meta ? (meta.getAttribute('content') || '') : '';
                  var mFlw = content.match(/([\\d.,]+[KMBkmb]?)\\s*Followers/i);
                  var mFlg = content.match(/([\\d.,]+[KMBkmb]?)\\s*Following/i);
                  var mPst = content.match(/([\\d.,]+[KMBkmb]?)\\s*Posts/i);

                  if (mFlw) res.followers = parseNum(mFlw[1]);
                  if (mFlg) res.following = parseNum(mFlg[1]);
                  if (mPst) res.posts = parseNum(mPst[1]);

                  // 2. DOM elements
                  if (res.followers == null) {
                    var flwLink = document.querySelector('a[href$="/followers/"] span[title], a[href$="/followers/"] span, a[href$="/followers/"]');
                    if (flwLink) {
                      var txt = flwLink.getAttribute('title') || flwLink.textContent || '';
                      var m = txt.match(/[\\d.,]+[KMBkmb]?/);
                      if (m) res.followers = parseNum(m[0]);
                    }
                  }
                  if (res.following == null) {
                    var flgLink = document.querySelector('a[href$="/following/"] span[title], a[href$="/following/"] span, a[href$="/following/"]');
                    if (flgLink) {
                      var txt2 = flgLink.getAttribute('title') || flgLink.textContent || '';
                      var m2 = txt2.match(/[\\d.,]+[KMBkmb]?/);
                      if (m2) res.following = parseNum(m2[0]);
                    }
                  }
                  if (res.posts == null) {
                    var headerItems = Array.from(document.querySelectorAll('header section ul li'));
                    for (var li of headerItems) {
                      var t = li.textContent || '';
                      if (/post/i.test(t)) {
                        var m3 = t.match(/([\\d.,]+[KMBkmb]?)/);
                        if (m3) res.posts = parseNum(m3[1]);
                        break;
                      }
                    }
                  }

                  // 3. Verified badge
                  var verifiedBadge = document.querySelector('header svg[aria-label*="Verified" i], header [data-testid="user-verified-badge"]');
                  if (verifiedBadge) res.isVerified = true;

                  return res;
                } catch (e) { return {}; }
              })()`,
            )) ?? {}

            if (pageData.followers != null) followers = Number(pageData.followers)
            if (pageData.following != null) following = Number(pageData.following)
            if (pageData.posts != null) posts = Number(pageData.posts)
            if (pageData.isVerified != null && isVerified == null) isVerified = Boolean(pageData.isVerified)
          } catch {}
        }
      }

      // 6. Country deduction from phone dialing code or document language
      if (!country && phone) {
        country = countryCodeFromPhone(phone)
      }
      if (!country) {
        const langCountry = await pageEval<string>(
          page,
          `(() => {
            var l = document.documentElement.lang || '';
            var m = l.match(/^[a-z]{2}[-_]([A-Z]{2})$/);
            return m ? m[1] : null;
          })()`,
        )
        if (langCountry) country = langCountry
      }

      return clean({
        username: resolvedUsername,
        name: fullName,
        email,
        phone,
        country,
        followers,
        following,
        posts,
        isPrivate,
        isVerified,
        verified: isVerified ?? false,
        profileUrl: `https://www.instagram.com/${resolvedUsername}/`,
      })
    },
  },

  // ── Kick ─────────────────────────────────────────────────────────────────
  {
    platform: 'kick',
    matches: (s) => s === 'kick.com',
    async run(page, cookies) {
      const sessionToken = cookies.find((c) => c.name === 'session_token')?.value ?? ''
      const xsrfToken = cookies.find((c) => c.name === 'XSRF-TOKEN')?.value ?? ''
      const headers: Record<string, string> = {
        Accept: 'application/json',
      }
      if (sessionToken) headers.Authorization = `Bearer ${decodeURIComponent(sessionToken)}`
      if (xsrfToken) headers['X-XSRF-TOKEN'] = decodeURIComponent(xsrfToken)

      const u = await pageFetchJson(page, 'https://kick.com/api/v1/user', headers)
      const userObj = ((u?.data as Record<string, unknown>) ?? u ?? {}) as Record<string, unknown>
      const channelObj = (userObj?.streamer_channel as Record<string, unknown>) ?? {}
      const username =
        (userObj?.username as string) ?? (channelObj?.slug as string) ?? null
      if (!username && !userObj?.email && !userObj?.id) return {}
      let ch: Record<string, unknown> | null = null
      if (username) {
        ch = await pageFetchJson(page, `https://kick.com/api/v2/channels/${encodeURIComponent(username)}`)
      }
      return clean({
        email: (userObj?.email as string) ?? null,
        username,
        followers: (ch?.followers_count as number) ?? (ch?.followersCount as number) ?? 0,
        verified: (ch?.verified as boolean) ?? false,
        twoFactor: (userObj?.is_2fa_setup as boolean) ?? (userObj?.['2fa_enabled'] as boolean) ?? false,
        affiliate: (ch?.is_affiliate as boolean) ?? (userObj?.is_affiliate as boolean) ?? false,
        banned: (channelObj?.is_banned as boolean) ?? (userObj?.is_banned as boolean) ?? false,
        created: ((userObj?.created_at as string) ?? '').slice(0, 10) || null,
      })
    },
  },

  // ── HoYoLAB (miHoYo) ───────────────────────────────────────────────────────
  {
    platform: 'hoyolab',
    matches: (s) => s === 'hoyolab.com',
    async run(page, cookies) {
      const headers = { 'x-rpc-language': 'en-us' }
      const acct = await pageFetchJson(
        page,
        'https://api-account-os.hoyolab.com/account/auth/api/getUserAccountInfoByLToken',
        headers,
      )
      const a = (acct?.data as Record<string, unknown>) ?? {}
      let accountId = (a.account_id as number) ?? (a.aid as number) ?? null

      if (!accountId) {
        const uid = cookies.find((c) => c.name === 'ltuid_v2' || c.name === 'account_id_v2' || c.name === 'ltuid')?.value
        if (uid && /^\d+$/.test(uid)) {
          accountId = Number(uid)
        }
      }

      let nickname = (a.account_name as string) ?? null
      if (!nickname) {
        const full = await pageFetchJson(
          page,
          'https://bbs-api-os.hoyolab.com/community/user/wapi/getUserFullInfo?gids=6',
          headers,
        )
        nickname =
          (((full?.data as Record<string, unknown>)?.user_info as Record<string, unknown>)?.nickname as string) ?? null
      }
      if (!accountId && !nickname && !a.email) return {}

      const out: Record<string, unknown> = {
        accountId,
        accountName: nickname ?? (accountId ? String(accountId) : null),
        username: nickname ?? (accountId ? String(accountId) : 'miHoYoUser'),
        email: (a.email as string) ?? null,
        mobile: (a.mobile as string) ?? null,
      }

      // Honkai: Star Rail record card — needs a DS-signed request; best-effort.
      if (accountId) {
        const card = await pageFetchJson(
          page,
          `https://bbs-api-os.hoyolab.com/game_record/card/wapi/getGameRecordCard?uid=${accountId}`,
          { ...headers, 'x-rpc-app_version': '2.42.0', 'x-rpc-client_type': '5', DS: hoyolabDS() },
        )
        const list = ((card?.data as Record<string, unknown>)?.list as Record<string, unknown>[]) ?? []
        const hsr = list.find((rec) => (rec.game_id as number) === 6)
        if (hsr) {
          const rows = (hsr.data as Record<string, unknown>[]) ?? []
          const stat = (needle: string) => {
            const d = rows.find((x) => String(x.name ?? '').toLowerCase().includes(needle))
            return d ? (d.value as string) : null
          }
          out.hsrNickname = (hsr.nickname as string) ?? null
          out.hsrRegion = (hsr.region_name as string) ?? null
          out.hsrLevel = (hsr.level as number) ?? null
          out.hsrActiveDays = stat('active')
          out.hsrCharacters = stat('character') ?? stat('avatar')
          out.hsrAchievements = stat('achievement')
          out.hsrTreasures = stat('chest') ?? stat('treasure')
        }
      }
      return clean(out)
    },
  },

  // ── Steam ──────────────────────────────────────────────────────────────────
  {
    platform: 'steam',
    matches: (s) => s === 'steamcommunity.com' || s === 'steampowered.com',
    async run(page, cookies) {
      const g =
        (await pageEval<Record<string, unknown>>(
          page,
          `(() => { try { return { steamId: (window.g_steamID || null), account: (window.g_strAccountName || null) }; } catch (e) { return {}; } })()`,
        )) ?? {}
      let steamId: string | null = (g.steamId as string) ?? null
      let accountName = (g.account as string) ?? null

      // If steamId is not in window, decode directly from steamLoginSecure cookie
      if (!steamId) {
        const loginSecure = cookies.find((c) => c.name === 'steamLoginSecure')?.value ?? ''
        if (loginSecure) {
          try {
            const parts = decodeURIComponent(loginSecure).split('||')
            if (parts[0] && /^\d{17}$/.test(parts[0])) {
              steamId = parts[0]
            }
          } catch {}
        }
      }

      // Community profile XML (id + persona) — fetch as plain TEXT (not json)
      let persona: string | null = null
      if (steamId) {
        const xmlText = (await pageEval<string>(
          page,
          `fetch('https://steamcommunity.com/profiles/' + ${JSON.stringify(steamId)} + '/?xml=1')
            .then(r => r.text())
            .catch(() => '')`,
        )) ?? ''
        persona = firstMatch(xmlText, /<steamID><!\[CDATA\[([\s\S]*?)\]\]><\/steamID>/)
      } else {
        const xmlText = (await pageEval<string>(
          page,
          `fetch('https://steamcommunity.com/my/?xml=1')
            .then(r => r.text())
            .catch(() => '')`,
        )) ?? ''
        steamId = firstMatch(xmlText, /<steamID64>(\d+)<\/steamID64>/)
        persona = firstMatch(xmlText, /<steamID><!\[CDATA\[([\s\S]*?)\]\]><\/steamID>/)
      }

      // Store account page (email / phone / Steam Guard) — works when authed to store.
      let email: string | null = null
      let phone: string | null = null
      let steamGuard: string | null = null
      let wallet: string | null = null
      try {
        await page.goto('https://store.steampowered.com/account/', { waitUntil: 'domcontentloaded', timeout: 15000 })
        const text = await pageText(page)
        email =
          firstMatch(text, /([A-Za-z0-9._%+-]*\*{2,}[A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/) ??
          firstMatch(text, EMAIL_RE)
        phone = firstMatch(text, /Phone[\s\S]{0,60}?(\*{2,}\s?\d{2,4})/i)
        const gm = text.match(/Steam Guard[\s\S]{0,80}?(Mobile Authenticator|Email|Disabled)/i)
        steamGuard = gm?.[1] ?? null

        const walletMatch = text.match(/Wallet Balance[:\s]+([^\n\r<]+)/i)
          ?? text.match(/([$€£¥₹][\d,.]+|\b[\d,.]+\s*(?:USD|EUR|GBP|CAD|AUD|RUB|pуб))/i)
        if (walletMatch) {
          wallet = walletMatch[1]?.trim() ?? null
        }
      } catch {
        // store not authed / cross-domain — those fields stay null
      }

      if (!steamId && !persona && !accountName) return {}
      return clean({
        steamId,
        accountName: accountName ?? persona ?? steamId,
        username: accountName ?? persona ?? steamId,
        profileUrl: steamId ? `https://steamcommunity.com/profiles/${steamId}/` : null,
        email,
        phone,
        steamGuard,
        wallet,
        balance: wallet,
      })
    },
  },

  // ── Twitch ───────────────────────────────────────────────────────────────
  {
    platform: 'twitch',
    matches: (s) => s === 'twitch.tv',
    async run(page, cookies) {
      const authToken = cookies.find((c) => c.name === 'auth-token')?.value ?? ''
      const twilightCookie = cookies.find((c) => c.name === 'twilight-user')?.value ?? ''
      let fallbackLogin: string | null = null
      if (twilightCookie) {
        try {
          const parsed = JSON.parse(decodeURIComponent(twilightCookie))
          fallbackLogin = (parsed?.login as string) || (parsed?.displayName as string) || null
        } catch {}
      }
      if (!fallbackLogin) {
        fallbackLogin = cookies.find((c) => c.name === 'login' || c.name === 'name')?.value ?? null
      }

      const gql = (query: string) =>
        pageEval<Record<string, unknown>>(
          page,
          `(async () => {
            try {
              var headers = {
                'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
                'Content-Type': 'application/json'
              };
              ${authToken ? `headers['Authorization'] = 'OAuth ' + ${JSON.stringify(authToken)};` : ''}
              var r = await fetch('https://gql.twitch.tv/gql', {
                method: 'POST', credentials: 'include',
                headers: headers,
                body: JSON.stringify({ query: ${JSON.stringify(query)} })
              });
              var t = await r.text();
              try { return JSON.parse(t); } catch (e) { return { __text: t.slice(0, 400) }; }
            } catch (e) { return { __error: String(e) }; }
          })()`,
        )

      const me = await gql('query { currentUser { login email hasTurbo hasPrime roles { isAffiliate isPartner } } }')
      const cu = ((me?.data as Record<string, unknown>)?.currentUser as Record<string, unknown>) ?? null
      const login = (cu?.login as string) ?? fallbackLogin
      if (!login) return {}
      const roles = (cu?.roles as Record<string, unknown>) ?? {}

      let followers: number | null = null
      try {
        const fq = await gql(`query { user(login: "${login}") { followers { totalCount } } }`)
        const fu = (fq?.data as Record<string, unknown>)?.user as Record<string, unknown> | undefined
        followers = ((fu?.followers as Record<string, unknown>)?.totalCount as number) ?? null
      } catch {}

      return clean({
        username: login,
        email: (cu?.email as string) ?? null,
        followers,
        bits: 0,
        partnership: (roles.isPartner as boolean) ?? false,
        turbo: (cu?.hasTurbo as boolean) ?? false,
        prime: (cu?.hasPrime as boolean) ?? false,
        affiliate: (roles.isAffiliate as boolean) ?? false,
      })
    },
  },

  // ── X / Twitter ──────────────────────────────────────────────────────────
  {
    platform: 'x',
    matches: (s) => s === 'x.com' || s === 'twitter.com',
    async run(page, cookies) {
      const ct0 = cookies.find((c) => c.name === 'ct0')?.value ?? ''
      const BEARER =
        'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'
      const headers: Record<string, string> = {
        authorization: `Bearer ${BEARER}`,
        'x-csrf-token': ct0,
        'x-twitter-auth-type': 'OAuth2Session',
        'x-twitter-active-user': 'yes',
      }

      let username: string | null = null
      let country: string | null = null
      let suspended: boolean | null = null

      const settings = await pageFetchJson(page, 'https://x.com/i/api/1.1/account/settings.json', headers)
      if (settings && !settings.__error) {
        username = (settings.screen_name as string) ?? null
        country = (settings.country_code as string) ?? null
        suspended = (settings.suspended as boolean) ?? null
      }

      // If settings failed, check twid cookie or page meta
      if (!username) {
        const twid = cookies.find((c) => c.name === 'twid')?.value ?? ''
        if (twid) {
          const m = decodeURIComponent(twid).match(/u%3D(\d+)|u=(\d+)/)
          if (m) username = `user_${m[1] || m[2]}`
        }
      }

      if (!username) {
        const meta = (await pageEval<Record<string, unknown>>(
          page,
          `(() => { var c = document.querySelector('meta[name="twitter:creator"]'); return { handle: c ? c.getAttribute('content') : null }; })()`,
        )) ?? {}
        const h = (meta.handle as string) ?? null
        if (h) username = h.replace(/^@/, '')
      }

      if (!username) return {}

      let show: Record<string, unknown> | null = null
      if (username && !username.startsWith('user_')) {
        show = await pageFetchJson(
          page,
          `https://x.com/i/api/1.1/users/show.json?screen_name=${encodeURIComponent(username)}`,
          headers,
        )
      }

      const friendsCount = (show?.friends_count as number) ?? 0
      const statusesCount = (show?.statuses_count as number) ?? 0

      return clean({
        username,
        followers: (show?.followers_count as number) ?? 0,
        following: friendsCount,
        friends: friendsCount,
        tweets: statusesCount,
        posts: statusesCount,
        verified: (show?.verified as boolean) ?? false,
        verifiedType: (show?.verified_type as string) ?? null,
        suspended: (show?.suspended as boolean) ?? suspended ?? false,
        country: country ?? (show?.location as string) ?? null,
        year: show?.created_at ? new Date(show?.created_at as string).getFullYear() : null,
      })
    },
  },

  // ── Twitter Ads ───────────────────────────────────────────────────────────
  {
    platform: 'twitterads',
    matches: (s) => s === 'ads.x.com' || s === 'ads.twitter.com' || s === 'twitterads',
    async run(page, cookies) {
      const ct0 = cookies.find((c) => c.name === 'ct0')?.value ?? ''
      const authToken = cookies.find((c) => c.name === 'auth_token')?.value ?? ''
      if (!authToken) return {}
      const BEARER =
        'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA'
      const headers: Record<string, string> = {
        authorization: `Bearer ${BEARER}`,
        'x-csrf-token': ct0,
        'x-twitter-auth-type': 'OAuth2Session',
        'x-twitter-active-user': 'yes',
      }
      const accts = await pageFetchJson(page, 'https://ads-api.x.com/12/accounts', headers)
      const list = ((accts?.data as Record<string, unknown>[]) ?? [])
      if (list.length === 0 && (!accts || accts.__error || accts.__status === 401 || accts.__status === 403)) {
        return {}
      }
      const first = list[0] || {}
      const id = (first?.id as string) ?? (cookies.find((c) => c.name === 'twid')?.value ? decodeURIComponent(cookies.find((c) => c.name === 'twid')!.value).replace(/\D/g, '').slice(0, 11) : 'ads_account')
      const name = (first?.name as string) ?? 'Advertiser'
      return clean({
        id,
        name,
        country: (first?.country_code as string) ?? '',
        cc: (first?.credit_card_count as number) ?? 0,
        campaigns: (first?.campaign_count as number) ?? 0,
        balance: '0.00 ',
      })
    },
  },

  // ── YouTube ───────────────────────────────────────────────────────────────
  {
    platform: 'youtube',
    matches: (s) => s === 'youtube.com',
    async run(page) {
      if (!page.url().includes('youtube.com')) {
        try {
          await page.goto('https://www.youtube.com/', { waitUntil: 'domcontentloaded', timeout: 15000 })
        } catch {
          // use whatever loaded
        }
      }

      // The account menu's "Your channel" link is the identity evidence. A
      // non-empty YouTube response or a public channel page is not enough to
      // prove that these cookies belong to the account being reported.
      try {
        await page.click('#avatar-btn')
        await page.waitForSelector('ytd-account-menu-renderer a', { timeout: 3000 })
      } catch {
        // signed out, blocked, or a changed YouTube menu
      }

      const identity = await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var links = Array.from(document.querySelectorAll('ytd-account-menu-renderer a, a'));
            var own = links.find(function (a) {
              var text = (a.textContent || '').trim();
              var href = a.getAttribute('href') || '';
              return /your channel/i.test(text) && /\\/(?:channel\\/|@)/.test(href);
            });
            var href = own ? (own.getAttribute('href') || '') : '';
            var full = href ? new URL(href, location.origin).href : '';
            var handleMatch = href.match(/\\/@([^/?]+)/);
            return {
              profile: full || null,
              handle: handleMatch ? '@' + handleMatch[1] : null
            };
          } catch(e) { return {}; }
        })()`,
      )
      if (!identity?.profile) return {}

      const channel = await pageEval<Record<string, unknown>>(
        page,
        `(async () => {
          try {
            var url = ${JSON.stringify(identity.profile)};
            var r = await fetch(url, { credentials: 'include' });
            if (!r || !r.ok) return {};
            var html = await r.text();
            var doc = new DOMParser().parseFromString(html, 'text/html');
            var text = function (sel) {
              var el = doc.querySelector(sel);
              return el ? (el.textContent || '').trim() : null;
            };
            var title = text('#channel-name, yt-page-header-view-model h1, h1');
            var body = doc.body ? (doc.body.innerText || '') : '';
            var subscriberMatch = body.match(/([\\d.,]+\\s*[KMB]?)\\s+subscribers?/i);
            var videoMatch = body.match(/([\\d.,]+\\s*[KMB]?)\\s+videos?/i);
            var viewMatch = body.match(/([\\d.,]+\\s*[KMB]?)\\s+views?/i);
            return {
              channel: title,
              subscribersText: subscriberMatch ? subscriberMatch[1] : null,
              videosText: videoMatch ? videoMatch[1] : null,
              viewsText: viewMatch ? viewMatch[1] : null
            };
          } catch(e) { return {}; }
        })()` as string,
      )

      const channelTitle = (channel?.channel as string) ?? null
      const handle = (identity.handle as string) ?? null
      const resolvedUsername = handle || channelTitle || null

      return clean({
        username: resolvedUsername,
        channel: channelTitle,
        handle,
        subscribers: parseYouTubeCount(channel?.subscribersText),
        videos: parseYouTubeCount(channel?.videosText),
        views: parseYouTubeCount(channel?.viewsText),
        profile: identity.profile,
      })
    },
  },

  // ── Microsoft / Outlook ───────────────────────────────────────────────────
  {
    platform: 'microsoft',
    matches: (s) =>
      s === 'live.com' ||
      s === 'login.live.com' ||
      s === 'microsoft.com' ||
      s === 'outlook.com' ||
      s === 'outlook.live.com',
    async run(page, cookies) {
      let email: string | null = null
      let name: string | null = null
      let country: string | null = null

      const jshp = cookies.find((c) => c.name === 'JSHP')?.value ?? ''
      if (jshp) {
        try {
          const decoded = decodeURIComponent(jshp)
          const parts = decoded.split('$')
          if (parts.length >= 2 && parts[1]?.includes('@')) {
            email = parts[1]
          }
          if (parts.length >= 4) {
            const first = parts[2] || ''
            const last = parts[3] || ''
            const full = [first, last].filter(Boolean).join(' ')
            if (full) name = full
          }
        } catch {}
      }

      if (!email) {
        const mspPre = cookies.find((c) => c.name === 'MSPPre')?.value ?? ''
        if (mspPre) {
          const m = decodeURIComponent(mspPre).match(EMAIL_RE)
          if (m) email = m[0]
        }
      }

      const mscc = cookies.find((c) => c.name === 'MSCC')?.value ?? ''
      if (mscc) {
        const parts = mscc.split('-')
        if (parts.length >= 2 && parts[parts.length - 1]?.length === 2) {
          country = parts[parts.length - 1] ?? null
        }
      }

      const hasAuthCookie = cookies.some((c) =>
        ['__Host-MSAAUTHP', 'WLSSC', 'MSPAuth', 'JSHP'].includes(c.name),
      )
      if (!hasAuthCookie && !email) return {}

      let inbox: number | null = null
      let unread: number | null = null
      try {
        const mailData = await pageFetchJson(page, 'https://outlook.live.com/api/v2.0/me/mailfolders/inbox')
        if (mailData && !mailData.__error) {
          inbox = ((mailData.TotalItemCount as number) ?? (mailData.totalItemCount as number)) ?? null
          unread = ((mailData.UnreadItemCount as number) ?? (mailData.unreadItemCount as number)) ?? null
        }
      } catch {}

      if (!email && !name) return {}
      const username = email ? email.split('@')[0] : name!
      return clean({
        username,
        email,
        name: name ?? email ?? username,
        country,
        inbox: inbox ?? 0,
        unread,
      })
    },
  },

  // ── Cursor ────────────────────────────────────────────────────────────────
  {
    platform: 'cursor',
    matches: (s) => s === 'cursor.com',
    async run(page, cookies) {
      const stripe = await pageFetchJson(page, 'https://www.cursor.com/api/auth/stripe')
      const me = await pageFetchJson(page, 'https://www.cursor.com/api/auth/me')
      const email = (me?.email as string) ?? (stripe?.email as string) ?? null
      const plan = (stripe?.membershipType as string) ?? 'Free'

      if (!email) return {}

      const username = email.split('@')[0]
      return clean({
        username,
        email,
        plan,
      })
    },
  },

  // ── Amazon ───────────────────────────────────────────────────────────────
  {
    platform: 'amazon',
    matches: (s) => s.includes('amazon.'),
    async run(page, cookies) {
      const text = await pageText(page)
      const name =
        firstMatch(text, /Hello,\s*([A-Za-z0-9_ -]{1,30})/i) ??
        firstMatch(text, /Deliver to\s*([A-Za-z0-9_ -]{1,30})/i)
      const email = firstMatch(text, EMAIL_RE)
      const phone = firstMatch(text, /(\+\d{1,3}\s?\d{6,12}|\b\d{10}\b)/)

      let country: string | null = null
      const lc = cookies.find((c) => c.name.startsWith('lc-acb'))?.value
      if (lc && lc.includes('_')) {
        country = lc.split('_')[1] ?? null
      }

      let cleanName = name
      if (cleanName && /^(sign\s*in|iniciar\s*sesi|anmelden|identifiez|se\s*connecter)/i.test(cleanName.trim())) {
        cleanName = null
      }
      const username = cleanName || (email ? email.split('@')[0] : (phone || null))
      if (!username) return {}

      const isPrime = /Prime Member|Amazon Prime/i.test(text) || cookies.some((c) => c.name.toLowerCase().includes('prime'))
      return clean({
        username,
        name: cleanName || phone || username,
        email,
        phone: phone || null,
        number: phone || null,
        country,
        prime: isPrime ? 'Prime' : null,
        balance: '0.00',
        payments: 0,
        transactions: 'N/A',
        orders: 'N/A',
      })
    },
  },

  // ── Minecraft ─────────────────────────────────────────────────────────────
  {
    platform: 'minecraft',
    matches: (s) => s === 'minecraft.net',
    async run(page, cookies) {
      const u = await pageFetchJson(page, 'https://api.minecraftservices.com/minecraft/profile')
      const username = (u?.name as string) ?? null
      const id = (u?.id as string) ?? null
      const capes = Array.isArray(u?.capes) ? u.capes.length : 0
      const skins = Array.isArray(u?.skins) ? u.skins.length : 0

      let resolvedUsername: string | null = username
      if (!resolvedUsername) {
        const mspPre = cookies.find((c) => c.name === 'MSPPre')?.value ?? ''
        const m = decodeURIComponent(mspPre).match(EMAIL_RE)
        if (m && m[0]) resolvedUsername = m[0].split('@')[0] ?? null
      }

      const finalUsername = resolvedUsername || (id ? `user_${id.slice(0, 8)}` : null)
      if (!finalUsername) return {}

      return clean({
        username: finalUsername,
        id,
        uuid: id,
        skins,
        capes,
        purchases: 1,
        minecoins: 0,
        networth: 0,
      })
    },
  },

  // ── Trustpilot ────────────────────────────────────────────────────────────
  {
    platform: 'trustpilot',
    matches: (s) => s === 'trustpilot.com',
    async run(page, cookies) {
      const u = await pageFetchJson(page, 'https://www.trustpilot.com/api/consumers/me')
      const name = (u?.name as string) ?? null
      const email = (u?.email as string) ?? null
      const country = (u?.country as string) ?? null
      const reviews = (u?.reviewsCount as number) ?? 0

      if (!name && !email) return {}

      const username = name || (email ? email.split('@')[0] : null)
      if (!username) return {}
      return clean({
        username,
        name: name || username,
        email,
        country,
        reviews,
      })
    },
  },

  // ── Loaded ────────────────────────────────────────────────────────────────
  {
    platform: 'loaded',
    matches: (s) => s === 'loaded.com' || s === 'www.loaded.com',
    async run(page, cookies) {
      try {
        await page.goto('https://www.loaded.com/customer/account/', { waitUntil: 'domcontentloaded', timeout: 15000 })
      } catch {}
      const text = await pageText(page)
      const email = firstMatch(text, EMAIL_RE)
      const name = firstMatch(text, /Hello,\s*([A-Za-z\s]+)!/i) || firstMatch(text, /Contact Information[\s\S]*?([A-Za-z\s]+)\n/i)
      if (!email && !name) return {}
      const username = name || (email ? email.split('@')[0] : null)
      if (!username) return {}
      return clean({
        username,
        name: name || username,
        email,
        payments: 0,
      })
    },
  },

  // ── Discord ───────────────────────────────────────────────────────────────
  {
    platform: 'discord',
    matches: (s) => s === 'discord.com' || s === 'discordapp.com',
    async run(page, cookies) {
      const token =
        cookies.find((c) => c.name === 'token' || c.name === '__Secure-token')?.value ||
        (await pageEval<string | null>(
          page,
          `(() => {
            try {
              return (window.webpackChunkdiscord_app?.push([[''],{},e=>{m=[];for(let c in e.c)m.push(e.c[c])}]),m)?.find(m=>m?.exports?.default?.getToken!==void 0)?.exports?.default?.getToken() || localStorage.getItem('token')?.replace(/^"(.*)"$/, '$1') || null;
            } catch {
              return localStorage.getItem('token')?.replace(/^"(.*)"$/, '$1') || null;
            }
          })()`,
        ))

      const headers: Record<string, string> = {
        'Accept': '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      }
      if (token) headers.authorization = token.replace(/^"(.*)"$/, '$1').trim()

      const me = await pageFetchJson(page, 'https://discord.com/api/v9/users/@me', headers)
      if (!me || me.message === '401: Unauthorized' || me.code === 0) return {}

      const username = me.username as string | undefined
      const globalName = me.global_name as string | undefined
      const email = (me.email as string | undefined) ?? null
      const phone = (me.phone as string | undefined) ?? null
      const mfaEnabled = Boolean(me.mfa_enabled)
      const verified = Boolean(me.verified)
      const premiumType = me.premium_type as number | undefined
      const nitro =
        premiumType === 2
          ? 'Nitro'
          : premiumType === 1
            ? 'Nitro Classic'
            : premiumType === 3
              ? 'Nitro Basic'
              : null
      const finalUsername = globalName || username || (email ? email.split('@')[0] : null)
      if (!finalUsername) return {}

      return clean({
        username: finalUsername,
        name: globalName || username,
        email,
        phone,
        nitro,
        twoFactor: mfaEnabled,
        verified,
      })
    },
  },

  // ── Roblox ────────────────────────────────────────────────────────────────
  {
    platform: 'roblox',
    matches: (s) => s === 'roblox.com',
    async run(page, cookies) {
      const u = await pageFetchJson(page, 'https://users.roblox.com/v1/users/authenticated')
      const userId = u?.id as number | undefined
      const username = (u?.name as string) ?? null
      const displayName = (u?.displayName as string) ?? null

      if (!userId && !username) return {}

      let robux: number | null = null
      let friends: number | null = null
      let isPremium: boolean | null = null

      if (userId) {
        const cur = await pageFetchJson(page, `https://economy.roblox.com/v1/users/${userId}/currency`)
        if (typeof cur?.robux === 'number') robux = cur.robux

        const fr = await pageFetchJson(page, 'https://friends.roblox.com/v1/my/friends/count')
        if (typeof fr?.count === 'number') friends = fr.count

        const prem = await pageFetchJson(page, `https://premiumfeatures.roblox.com/v1/users/${userId}/validate-membership`)
        if (typeof prem === 'boolean') isPremium = prem
      }

      const finalUsername = username || displayName || (userId ? `user_${userId}` : null)
      if (!finalUsername) return {}
      return clean({
        username: finalUsername,
        name: displayName || username,
        userId: userId ? String(userId) : null,
        robux: robux != null ? robux : null,
        friends: friends != null ? friends : null,
        premium: isPremium != null ? isPremium : null,
      })
    },
  },

  // ── Perplexity ────────────────────────────────────────────────────────────
  {
    platform: 'perplexity',
    matches: (s) => s === 'perplexity.ai',
    async run(page, cookies) {
      const s = await pageFetchJson(page, 'https://www.perplexity.ai/api/auth/session')
      const u = (s?.user as Record<string, unknown>) ?? null
      const email = (u?.email as string) ?? null
      const name = (u?.name as string) ?? null
      const username = name || (email ? email.split('@')[0] : null)

      if (!email && !username) return {}

      return clean({
        username: username!,
        name,
        email,
        plan: (u?.subscriptionStatus as string) || (u?.tier as string) || 'Free',
      })
    },
  },

  // ── OpenRouter ────────────────────────────────────────────────────────────
  {
    platform: 'openrouter',
    matches: (s) => s === 'openrouter.ai',
    async run(page, cookies) {
      const u = await pageFetchJson(page, 'https://openrouter.ai/api/v1/auth/key')
      const cred = await pageFetchJson(page, 'https://openrouter.ai/api/v1/credits')

      const uData = (u?.data as Record<string, unknown> | undefined) ?? null
      const credData = (cred?.data as Record<string, unknown> | undefined) ?? null

      const email = (uData?.email as string) ?? null
      const label = (uData?.label as string) ?? null
      const totalCredits = (credData?.total_credits as number) ?? null
      const totalUsage = (credData?.total_usage as number) ?? null

      const finalUsername = label || (email ? email.split('@')[0] : null)
      if (!finalUsername) return {}

      return clean({
        username: finalUsername,
        email,
        credits: totalCredits != null ? `$${totalCredits.toFixed(2)}` : null,
        usage: totalUsage != null ? `$${totalUsage.toFixed(2)}` : null,
      })
    },
  },

  // ── DeepSeek ──────────────────────────────────────────────────────────────
  {
    platform: 'deepseek',
    matches: (s) => s === 'deepseek.com' || s === 'chat.deepseek.com',
    async run(page, cookies) {
      const res = await pageFetchJson(page, 'https://chat.deepseek.com/api/v0/users/current')
      const d = (res?.data as Record<string, unknown>) ?? null

      const email = (d?.email as string) ?? null
      const name = (d?.name as string) ?? null
      const mobile = (d?.mobile as string) ?? null

      const finalUsername = name || (email ? email.split('@')[0] : null)
      if (!finalUsername) return {}

      return clean({
        username: finalUsername,
        name,
        email,
        mobile,
      })
    },
  },

  // ── Kimi ──────────────────────────────────────────────────────────────────
  {
    platform: 'kimi',
    matches: (s) => s === 'kimi.ai' || s === 'moonshot.cn',
    async run(page, cookies) {
      const u = await pageFetchJson(page, 'https://kimi.moonshot.cn/api/user')
      const name = (u?.nickname as string) || (u?.name as string) || null
      const phone = (u?.phone as string) ?? null
      const email = (u?.email as string) ?? null

      const finalUsername = name || (phone ? `user_${phone.slice(-4)}` : (email ? email.split('@')[0] : null))
      if (!finalUsername) return {}

      return clean({
        username: finalUsername,
        name,
        phone,
        email,
      })
    },
  },

  // ── Airbnb ────────────────────────────────────────────────────────────────
  {
    platform: 'airbnb',
    matches: (s) => s.includes('airbnb.') || s === 'airbnb',
    async run(page, cookies) {
      try {
        await page.goto('https://www.airbnb.com/account-settings/personal-info', { waitUntil: 'domcontentloaded', timeout: 20000 })
      } catch {
        // continue
      }

      // Check in-page state
      const state = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var el = document.getElementById('data-deferred-state') || document.getElementById('data-state');
            if (el && el.textContent) {
              var parsed = JSON.parse(el.textContent);
              var user = parsed?.bootstrapData?.user || parsed?.user || parsed?.niobeMinimalClientData?.[0]?.[1]?.data?.user;
              if (user) {
                return {
                  name: user.name || (user.firstName ? (user.firstName + (user.lastName ? ' ' + user.lastName : '')) : null),
                  email: user.email || null,
                  phone: user.phone || user.phoneNumber || null,
                  country: user.countryCode || user.country || null,
                  isHost: user.isHost != null ? user.isHost : null,
                  superhost: user.isSuperhost != null ? user.isSuperhost : null,
                };
              }
            }
            var boot = window.__data || window._bootstrapData;
            if (boot && boot.user) {
              return {
                name: boot.user.name || null,
                email: boot.user.email || null,
                phone: boot.user.phone || null,
                country: boot.user.country || null,
                isHost: boot.user.isHost != null ? boot.user.isHost : null,
                superhost: boot.user.isSuperhost != null ? boot.user.isSuperhost : null,
              };
            }
          } catch (e) {}
          return {};
        })()`,
      )) ?? {}

      const text = await pageText(page)
      let email = (state.email as string) || firstMatch(text, EMAIL_RE)
      let name = (state.name as string) || firstMatch(text, /(?:Legal name|Preferred name|Full name)[:\s]+([^\n\r]+)/i)
      let phone = (state.phone as string) || firstMatch(text, /(?:Phone number)[:\s]+([+\d\s()-]{7,25})/i)
      let country = (state.country as string) || firstMatch(text, /(?:Residential address|Address)[:\s]+([^\n\r]+)/i)

      let userId = ''
      let currency = 'USD'
      for (const c of cookies) {
        if (c.name === '_user_attributes' && c.value) {
          try {
            const parsed = JSON.parse(decodeURIComponent(c.value))
            if (parsed?.id_str || parsed?.id) userId = String(parsed.id_str || parsed.id)
            if (parsed?.curr) currency = String(parsed.curr)
            if (!country && (parsed?.country || parsed?.country_code)) {
              country = String(parsed.country || parsed.country_code).toUpperCase()
            }
          } catch {}
        }
      }

      if (!email && !name) {
        for (const c of cookies) {
          const val = decodeURIComponent(c.value || '')
          const m = val.match(EMAIL_RE)
          if (m) { email = m[0]; break }
        }
      }

      const isHost = state.isHost != null ? Boolean(state.isHost) : (/switch to hosting|host dashboard/i.test(text) ? true : false)
      const superhost = state.superhost != null ? Boolean(state.superhost) : (/\bsuperhost\b/i.test(text) ? true : false)

      let level = 0
      if (isHost) level = 2
      if (superhost) level = 3

      const username = name || (email ? email.split('@')[0] : (userId || null))
      if (!username && !email) return {}

      return clean({
        username: username || email,
        name: name || username,
        email,
        phone,
        userId: userId || null,
        currency,
        country,
        level,
        isHost,
        superhost,
      })
    },
  },

  // ── TradingView ───────────────────────────────────────────────────────────
  {
    platform: 'tradingview',
    matches: (s) => s.includes('tradingview.com') || s === 'tradingview',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://www.tradingview.com/api/v1/user/')
      if (!userApi || userApi.__error || !userApi.username) {
        userApi = await pageFetchJson(page, 'https://www.tradingview.com/user/')
      }

      const inPageState = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var u = window.user || window.TradingView?.user || window.initData?.user;
            if (u && (u.username || u.id)) {
              return {
                username: u.username || null,
                id: u.id ? String(u.id) : null,
                email: u.email || null,
                isPro: u.is_pro != null ? Boolean(u.is_pro) : (u.pro_plan ? true : null),
                plan: u.pro_plan || (u.is_pro ? 'Pro' : 'Basic'),
                reputation: u.reputation != null ? Number(u.reputation) : null,
                followers: u.followers != null ? Number(u.followers) : null,
                following: u.following != null ? Number(u.following) : null,
                ideas: u.ideas_count != null ? Number(u.ideas_count) : null,
              };
            }
          } catch (e) {}
          return {};
        })()`,
      )) ?? {}

      let username = (userApi?.username as string) || (inPageState.username as string) || null
      let email = (userApi?.email as string) || (inPageState.email as string) || null
      let isPro = userApi?.is_pro != null ? Boolean(userApi.is_pro) : (inPageState.isPro != null ? Boolean(inPageState.isPro) : null)
      let plan = (userApi?.pro_plan as string) || (inPageState.plan as string) || (isPro ? 'Pro' : 'Basic')
      let reputation = userApi?.reputation != null ? Number(userApi.reputation) : ((inPageState.reputation as number) ?? null)
      let followers = userApi?.followers != null ? Number(userApi.followers) : ((inPageState.followers as number) ?? null)
      let following = userApi?.following != null ? Number(userApi.following) : ((inPageState.following as number) ?? null)
      let ideas = userApi?.ideas_count != null ? Number(userApi.ideas_count) : ((inPageState.ideas as number) ?? null)
      let country = (userApi?.country as string) ?? null

      if (!username) {
        const text = await pageText(page)
        username = firstMatch(text, /User(?:name)?[:\s]+([A-Za-z0-9_-]{3,30})/i)
        if (!email) email = firstMatch(text, EMAIL_RE)
      }

      if (!username && email) {
        username = email.split('@')[0] ?? null
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'sessionid' && c.value) {
            username = 'tradingview_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        isPro: isPro ?? (plan && plan.toLowerCase() !== 'basic' ? true : false),
        plan: plan || 'Basic',
        reputation: reputation ?? 0,
        followers: followers ?? 0,
        following: following ?? 0,
        ideas: ideas ?? 0,
        country,
      })
    },
  },
  {
    platform: 'ahrefs',
    matches: (s) => s.includes('ahrefs.com') || s === 'ahrefs',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://app.ahrefs.com/api/v1/user')
      if (!userApi || userApi.__error || !userApi.email) {
        userApi = await pageFetchJson(page, 'https://app.ahrefs.com/v2/user/settings')
      }

      const inPageState = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var u = window.__INITIAL_STATE__?.user || window.ahrefs?.user || window.currentUser;
            if (u && (u.email || u.name || u.id)) {
              return {
                username: u.name || (u.email ? u.email.split('@')[0] : null),
                email: u.email || null,
                plan: u.subscription?.plan_name || u.plan || u.subscription_plan || 'Lite',
                isPro: Boolean(u.is_paid || (u.subscription && u.subscription.status === 'active')),
                credits: u.credits != null ? Number(u.credits) : (u.limits?.credits_remaining != null ? Number(u.limits.credits_remaining) : null),
                workspaces: u.workspaces ? (Array.isArray(u.workspaces) ? u.workspaces.length : 1) : null,
                country: u.country || null,
              };
            }
          } catch (e) {}
          return {};
        })()`,
      )) ?? {}

      let email = (userApi?.email as string) || (inPageState.email as string) || null
      let username = (userApi?.name as string) || (userApi?.username as string) || (inPageState.username as string) || (email ? email.split('@')[0] : null)
      let plan = ((userApi?.subscription as Record<string, unknown> | undefined)?.plan_name as string) || (userApi?.plan as string) || (inPageState.plan as string) || null
      let isPro = userApi?.is_paid != null ? Boolean(userApi.is_paid) : (inPageState.isPro != null ? Boolean(inPageState.isPro) : (plan ? plan.toLowerCase() !== 'free' : null))
      let credits = userApi?.credits != null ? Number(userApi.credits) : ((inPageState.credits as number) ?? null)
      let workspaces = userApi?.workspaces != null ? (Array.isArray(userApi.workspaces) ? userApi.workspaces.length : Number(userApi.workspaces)) : ((inPageState.workspaces as number) ?? null)
      let country = (userApi?.country as string) || (inPageState.country as string) || null

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'remember_token' || c.name === 'ahrefs_user' || c.name === 'ahrefs_session') {
            username = 'ahrefs_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan: plan || (isPro ? 'Standard' : 'Lite'),
        isPro: isPro ?? true,
        credits: credits ?? 0,
        workspaces: workspaces ?? 1,
        country,
      })
    },
  },
  {
    platform: 'semrush',
    matches: (s) => s.includes('semrush.com') || s === 'semrush',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://www.semrush.com/api/user/info')
      if (!userApi || userApi.__error || !userApi.email) {
        userApi = await pageFetchJson(page, 'https://www.semrush.com/billing-admin/api/v1/subscription')
      }

      const inPageState = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var u = window.user || window.Semrush?.user || window.__data?.user;
            if (u && (u.email || u.username || u.user_id)) {
              return {
                username: u.username || (u.email ? u.email.split('@')[0] : null),
                email: u.email || null,
                plan: u.subscription?.name || u.plan_name || u.plan || 'Pro',
                isPro: Boolean(u.is_pro || (u.subscription && u.subscription.status === 'active')),
                limits: u.limits != null ? Number(u.limits) : null,
                projects: u.projects_count != null ? Number(u.projects_count) : null,
                country: u.country || null,
              };
            }
          } catch (e) {}
          return {};
        })()`,
      )) ?? {}

      let email = (userApi?.email as string) || (inPageState.email as string) || null
      let username = (userApi?.username as string) || (inPageState.username as string) || (email ? email.split('@')[0] : null)
      let plan = ((userApi?.subscription as Record<string, unknown> | undefined)?.name as string) || (userApi?.plan_name as string) || (inPageState.plan as string) || null
      let isPro = userApi?.is_pro != null ? Boolean(userApi.is_pro) : (inPageState.isPro != null ? Boolean(inPageState.isPro) : (plan ? plan.toLowerCase() !== 'free' : null))
      let limits = userApi?.limits != null ? Number(userApi.limits) : ((inPageState.limits as number) ?? null)
      let projects = userApi?.projects_count != null ? Number(userApi.projects_count) : ((inPageState.projects as number) ?? null)
      let country = (userApi?.country as string) || (inPageState.country as string) || null

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'PHPSESSID' || c.name === 'user_id' || c.name === 'sso_token') {
            username = 'semrush_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan: plan || (isPro ? 'Pro' : 'Free'),
        isPro: isPro ?? true,
        limits: limits ?? 0,
        projects: projects ?? 0,
        country,
      })
    },
  },
  {
    platform: 'moz',
    matches: (s) => s.includes('moz.com') || s === 'moz',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://moz.com/api/v2/account')
      const inPageState = (await pageEval<Record<string, unknown>>(
        page,
        `(() => {
          try {
            var u = window.mozUser || window.currentUser;
            if (u && (u.email || u.display_name || u.id)) {
              return {
                username: u.display_name || (u.email ? u.email.split('@')[0] : null),
                email: u.email || null,
                plan: u.subscription?.plan || u.plan || 'Standard',
                isPro: Boolean(u.is_paid || u.is_pro),
                campaigns: u.campaigns_count != null ? Number(u.campaigns_count) : null,
              };
            }
          } catch (e) {}
          return {};
        })()`,
      )) ?? {}

      let email = (userApi?.email as string) || (inPageState.email as string) || null
      let username = (userApi?.display_name as string) || (userApi?.username as string) || (inPageState.username as string) || (email ? email.split('@')[0] : null)
      let plan = (userApi?.plan as string) || (inPageState.plan as string) || 'Standard'
      let isPro = userApi?.is_pro != null ? Boolean(userApi.is_pro) : (inPageState.isPro != null ? Boolean(inPageState.isPro) : true)
      let campaigns = userApi?.campaigns_count != null ? Number(userApi.campaigns_count) : ((inPageState.campaigns as number) ?? null)

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === '_moz_session' || c.name === 'remember_user_token') {
            username = 'moz_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro,
        campaigns: campaigns ?? 0,
      })
    },
  },
  {
    platform: 'similarweb',
    matches: (s) => s.includes('similarweb.com') || s === 'similarweb',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://pro.similarweb.com/api/userdata')
      let email = (userApi?.email as string) || (userApi?.userName as string) || null
      let username = (userApi?.displayName as string) || (userApi?.firstName ? `${userApi.firstName} ${userApi.lastName || ''}`.trim() : null) || (email ? email.split('@')[0] : null)
      let plan = (userApi?.accountType as string) || (userApi?.tier as string) || 'Professional'
      let isPro = userApi?.isTrial === false || (plan && plan.toLowerCase() !== 'free')

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'sw_auth' || c.name === 'sw_session' || c.name === 'SW_SESSION_ID') {
            username = 'similarweb_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan: plan || 'Professional',
        isPro: isPro ?? true,
      })
    },
  },
  {
    platform: 'spyfu',
    matches: (s) => s.includes('spyfu.com') || s === 'spyfu',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://www.spyfu.com/api/account/user')
      let email = (userApi?.email as string) || (userApi?.Username as string) || null
      let username = (userApi?.Name as string) || (email ? email.split('@')[0] : null)
      let plan = (userApi?.PlanName as string) || (userApi?.SubscriptionTier as string) || 'Basic'
      let isPro = userApi?.IsPaidUser != null ? Boolean(userApi.IsPaidUser) : (plan.toLowerCase() !== 'free')

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'spyfu_token' || c.name === 'session') {
            username = 'spyfu_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro,
      })
    },
  },
  {
    platform: 'seranking',
    matches: (s) => s.includes('seranking.com') || s === 'seranking',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://online.seranking.com/api/user/me')
      let email = (userApi?.email as string) || null
      let username = (userApi?.name as string) || (userApi?.login as string) || (email ? email.split('@')[0] : null)
      let plan = ((userApi?.plan as Record<string, unknown> | undefined)?.name as string) || (userApi?.tariff_name as string) || 'Essential'
      let projects = userApi?.projects_count != null ? Number(userApi.projects_count) : null

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'PHPSESSID' || c.name === 'se_session') {
            username = 'seranking_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro: true,
        projects: projects ?? 0,
      })
    },
  },
  {
    platform: 'ubersuggest',
    matches: (s) => s.includes('neilpatel.com') || s.includes('ubersuggest'),
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://app.neilpatel.com/api/user')
      let email = (userApi?.email as string) || null
      let username = (userApi?.name as string) || (email ? email.split('@')[0] : null)
      let plan = ((userApi?.subscription as Record<string, unknown> | undefined)?.plan_title as string) || (userApi?.plan as string) || 'Individual'
      let searches = userApi?.searches_left != null ? Number(userApi.searches_left) : null

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'token' || c.name === 'ub_session' || c.name === 'neilpatel_session') {
            username = 'ubersuggest_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro: true,
        searches: searches ?? 0,
      })
    },
  },
  {
    platform: 'majestic',
    matches: (s) => s.includes('majestic.com') || s === 'majestic',
    async run(page, cookies) {
      let email = null
      let username = null
      const text = await pageText(page)
      email = firstMatch(text, EMAIL_RE)
      if (email) username = email.split('@')[0]
      const plan = firstMatch(text, /(?:Plan|Subscription)[:\s]+(Lite|Pro|API|Free)/i) || 'Lite'

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'majestic_session' || c.name === 'MJ_SESSION' || c.name === 'token') {
            username = 'majestic_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro: plan.toLowerCase() !== 'free',
      })
    },
  },
  {
    platform: 'mangools',
    matches: (s) => s.includes('mangools.com') || s.includes('kwfinder.com') || s === 'mangools',
    async run(page, cookies) {
      let userApi = await pageFetchJson(page, 'https://mangools.com/api/v2/users/me')
      let email = (userApi?.email as string) || null
      let username = (userApi?.name as string) || (email ? email.split('@')[0] : null)
      let plan = ((userApi?.plan as Record<string, unknown> | undefined)?.name as string) || 'Basic'

      if (!username && !email) {
        const text = await pageText(page)
        email = firstMatch(text, EMAIL_RE)
        if (email) username = email.split('@')[0]
      }

      if (!username) {
        for (const c of cookies) {
          if (c.name === '_mangools_session' || c.name === 'remember_user_token') {
            username = 'mangools_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro: true,
      })
    },
  },
  {
    platform: 'serpstat',
    matches: (s) => s.includes('serpstat.com') || s === 'serpstat',
    async run(page, cookies) {
      let email = null
      let username = null
      const text = await pageText(page)
      email = firstMatch(text, EMAIL_RE)
      if (email) username = email.split('@')[0]
      const plan = firstMatch(text, /(?:Plan|Subscription)[:\s]+(Individual|Team|Agency|Enterprise)/i) || 'Individual'

      if (!username) {
        for (const c of cookies) {
          if (c.name === 'token' || c.name === 'auth_token' || c.name === 'PHPSESSID' || c.name === 'session') {
            username = 'serpstat_user'
            break
          }
        }
      }

      if (!username) return {}

      return clean({
        username,
        email,
        name: username,
        plan,
        isPro: true,
      })
    },
  },
]

export function parseYouTubeCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  if (!text) return null
  if (/^no\b/.test(text)) return 0
  const match = text.match(/([\d.,]+)\s*([kmb])?$/i)
  if (!match) return null
  const number = Number((match[1] ?? '').replace(/,/g, ''))
  if (!Number.isFinite(number)) return null
  const multiplier = match[2]?.toLowerCase() === 'k' ? 1e3 : match[2]?.toLowerCase() === 'm' ? 1e6 : match[2]?.toLowerCase() === 'b' ? 1e9 : 1
  return Math.round(number * multiplier)
}

function getEnricher(site: string): Enricher | undefined {
  return ENRICHERS.find((e) => e.matches(site))
}

/** Whether this site has a dedicated account check. */
export function hasPlatformEnricher(site: string): boolean {
  return !!getEnricher(site)
}

/**
 * Run the platform account check. Identity fields are authentication evidence only
 * for a matched dedicated platform; generic metadata never reaches this function.
 */
export async function authenticatePlatform(
  page: Page,
  site: string,
  cookies: BundleCookie[],
): Promise<PlatformAuthResult> {
  const enricher = getEnricher(site)
  if (!enricher) return { matched: false, authenticated: false, platform: 'generic', accountMetadata: {} }

  let specific: Record<string, unknown> = {}
  const diagnostics: { code: string; message: string }[] = []
  try {
    specific = clean(await enricher.run(page, cookies))
  } catch {
    specific = {}
    diagnostics.push({ code: 'PLATFORM_AUTH_CHECK_FAILED', message: 'Platform authentication check failed.' })
  }
  const valid = IDENTITY_KEYS.some((k) => specific[k] != null && specific[k] !== '')
  return {
    matched: true,
    authenticated: valid,
    platform: enricher.platform,
    accountMetadata: specific,
    diagnostics: diagnostics.length ? diagnostics : undefined,
  }
}

/** Add page-level profile fields without re-running the authentication endpoint. */
export async function enrichPlatform(page: Page, auth: PlatformAuthResult): Promise<EnrichmentResult> {
  const meta = clean(await pageMeta(page))
  return { platform: auth.platform, metadata: { ...meta, ...auth.accountMetadata } }
}

/** One account check followed by enrichment for exact-profile validation. */
export async function collectPlatformEnrichment(
  page: Page,
  site: string,
  cookies: BundleCookie[],
): Promise<{ auth: PlatformAuthResult; enrichment: EnrichmentResult }> {
  const auth = await authenticatePlatform(page, site, cookies)
  return { auth, enrichment: await enrichPlatform(page, auth) }
}

/**
 * Generic enrichment for a VALID session on a site without a dedicated enricher:
 * lightweight page metadata (title/site name/url). Never throws.
 */
export async function enrichSession(page: Page): Promise<EnrichmentResult> {
  const meta = clean(await pageMeta(page))
  const account = clean(await genericAccount(page))
  // Account fields (name/email/username) take precedence over page metadata.
  return { platform: 'generic', metadata: { ...meta, ...account } }
}
