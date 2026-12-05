import { randomUUID } from 'node:crypto'
import { freemem } from 'node:os'
import type { BundleUpdate, PipelineStep, StepState } from '#shared/types/cookies'
import type { SessionBundle } from '#shared/utils/bundle'
import { STEP_LABELS } from '#shared/utils/pipeline'
import { deriveDomainCap } from '#shared/utils/concurrency'
import { getProfile, genericProfile, type SiteProfile } from '~~/server/utils/profiles'
import { validateBundle, parseProxyUrl, type ValidationOutcome } from '~~/server/utils/validator'
import { hasPlatformEnricher } from '~~/server/utils/enrichers'
import { getDb } from '~~/server/utils/db'
import { toSqlDateTime } from '~~/server/utils/datetime'
import { emitFrame, finishJob } from '~~/server/utils/job-store'
import type { ValidationJob } from '~~/server/utils/job-store'
import { ConcurrencyGate, DomainRateLimiter, deriveBrowserBudget } from './rate-limiter'
import { tryFastHttpValidation } from './fast-validator'

/**
 * Run a validation job to completion in the background (ARCHITECTURE.md §3/§13/§14).
 */

export interface ValidationJobOptions {
  concurrency?: number
  proxyUrl?: string
  proxyPool?: string[]
  maxPerDomain?: number
  minIntervalMs?: number
  domainJitterMs?: number
}

/** A bundle that passed pre-flight and still needs the hardened browser (tier 2). */
interface BrowserTask {
  bundle: SessionBundle
  profile: SiteProfile
  proxy: NonNullable<ReturnType<typeof parseProxyUrl>> | null
  proxyIndex: number
  startTime: number
}

/**
 * Validates session bundles in the background.
 *
 * Processes bundles with bounded concurrency, emitting step/status frames into the job so any
 * connected (or later-reconnecting) client sees live progress. Keeps running even if
 * no client is connected — that is what lets a run survive a page reload. Only VALID
 * sessions are persisted.
 */
export async function runValidationJob(
  job: ValidationJob,
  bundles: Iterable<SessionBundle> | AsyncIterable<SessionBundle>,
  concurrencyOrOptions: number | ValidationJobOptions = 20,
): Promise<void> {
  const options = typeof concurrencyOrOptions === 'number'
    ? { concurrency: concurrencyOrOptions }
    : concurrencyOrOptions
  const limit = Math.max(1, Math.min(50, options.concurrency ?? 20))
  const proxyConfig = parseProxyUrl(options.proxyUrl)
  const rawPool = Array.isArray(options.proxyPool) && options.proxyPool.length > 0
    ? options.proxyPool
    : (options.proxyUrl ? [options.proxyUrl] : [])
  const parsedProxyPool = rawPool.map((p) => parseProxyUrl(p)).filter(Boolean) as NonNullable<ReturnType<typeof parseProxyUrl>>[]
  const domainLimiter = new DomainRateLimiter({
    maxPerDomain: options.maxPerDomain ?? deriveDomainCap(limit),
    minIntervalMs: options.minIntervalMs ?? 250,
    jitterMs: options.domainJitterMs ?? 200,
  })
  const streaming = !Array.isArray(bundles)

  const extractFolder = (sourceFile?: string | null): string | null => {
    if (!sourceFile) return null
    const parts = sourceFile.split(/[/\\]/).filter(Boolean)
    const start = parts.length > 1 && /^[a-zA-Z]:$/.test(parts[0] || '') ? 1 : 0
    return parts.length > start + 1 ? (parts[start] ?? null) : null
  }

  const meta = (b: SessionBundle) => ({
    id: b.id,
    site: b.site,
    sourceFile: b.sourceFile || undefined,
    folderName: b.folderName || extractFolder(b.sourceFile) || undefined,
    cookieCount: b.cookieCount,
    earliestExpiry: b.earliestExpiry,
  })
  const status = (b: SessionBundle, u: Omit<BundleUpdate, 'id' | 'site' | 'cookieCount' | 'earliestExpiry'>) =>
    emitFrame(job, { kind: 'status', ...meta(b), total: job.total, ...u })
  const step = (b: SessionBundle, s: PipelineStep, state: StepState, detail?: string) =>
    emitFrame(job, { kind: 'step', id: b.id, site: b.site, step: s, state, label: STEP_LABELS[s], detail })

  try {
/**
 * Essential authentication cookie names per platform.
 * If a bundle is completely missing all of these keys, authentication cannot succeed.
 * Fast pre-flight rejection avoids launching a 15-30s headless Chromium process.
 */
const REQUIRED_AUTH_COOKIES: Record<string, string[]> = {
  'youtube.com': ['LOGIN_INFO', 'SAPISID', 'APISID', 'HSID', 'SSID', 'SID', '__Secure-1PSID', '__Secure-3PSID'],
  'spotify.com': ['sp_dc', 'sp_key'],
  'chatgpt.com': ['__Secure-next-auth.session-token', 'session-token', 'oai-did'],
  'openai.com': ['__Secure-next-auth.session-token', 'session-token', 'oai-did'],
  'claude.ai': ['sessionKey'],
  'github.com': ['user_session', 'logged_in'],
  'reddit.com': ['reddit_session', 'token_v2'],
  'tiktok.com': ['sessionid', 'sessionid_ss', 'sid_tt'],
  'netflix.com': ['NetflixId', 'SecureNetflixId'],
  'steamcommunity.com': ['steamLoginSecure'],
  'steampowered.com': ['steamLoginSecure'],
  'twitter.com': ['auth_token'],
  'x.com': ['auth_token'],
  'ads.x.com': ['auth_token'],
  'ads.twitter.com': ['auth_token'],
  'instagram.com': ['sessionid', 'ds_user_id'],
  'kick.com': ['kick_session', 'session_token'],
  'twitch.tv': ['auth-token'],
  'grok.com': ['sso', 'sso-rw'],
  'x.ai': ['sso', 'sso-rw'],
  'live.com': ['WLSSC', '__Host-MSAAUTHP', 'MSPAuth', 'JSHP'],
  'microsoft.com': ['WLSSC', '__Host-MSAAUTHP', 'MSPAuth', 'JSHP'],
  'outlook.com': ['WLSSC', '__Host-MSAAUTHP', 'MSPAuth', 'JSHP'],
  'cursor.com': ['WorkosCursorSessionToken'],
  'booking.com': ['bkng_sso_session', 'bkng_sso_ses'],
  'gog.com': ['gog-al', 'galaxy-login-al', 'galaxy-login-s'],
  'minecraft.net': ['__Host-MSAAUTHP', 'WLSSC', 'MSPAuth'],
  'amazon.com': ['at-main', 'session-token', 'ubid-main'],
  'amazon.in': ['at-acbin', 'session-token', 'ubid-acbin'],
  'hoyolab.com': ['ltoken', 'ltuid', 'account_id', 'cookie_token'],
  'trustpilot.com': ['jwt', 'tp-consumer-id'],
  'loaded.com': ['user_hash', 'PHPSESSID'],
  'airbnb.com': ['_airbed_session_id', 'airbed_session_id', 'bev', 'flags', 't', 'oauth_token', 'user_id', 'userId', 'token'],
  'tradingview.com': ['sessionid', 'tv_ecuid', 'device_t', 'user_id', 'auth_token'],
  'ahrefs.com': ['remember_token', 'ahrefs_session', 'ahrefs_user', 'auth_token', 'token'],
  'app.ahrefs.com': ['remember_token', 'ahrefs_session', 'ahrefs_user', 'auth_token', 'token'],
  'semrush.com': ['PHPSESSID', 'user_id', 'sso_token', 'enterprise_sso', 'oauth_token'],
  'moz.com': ['_moz_session', 'remember_user_token', 'moz_auth'],
  'similarweb.com': ['sw_auth', 'sw_session', 'SW_SESSION_ID', 'auth_token'],
  'pro.similarweb.com': ['sw_auth', 'sw_session', 'SW_SESSION_ID', 'auth_token'],
  'spyfu.com': ['spyfu_token', 'session', 'ASP.NET_SessionId'],
  'seranking.com': ['PHPSESSID', 'se_session', 'auth_token'],
  'online.seranking.com': ['PHPSESSID', 'se_session', 'auth_token'],
  'neilpatel.com': ['token', 'ub_session', 'neilpatel_session'],
  'app.neilpatel.com': ['token', 'ub_session', 'neilpatel_session'],
  'majestic.com': ['majestic_session', 'MJ_SESSION', 'token'],
  'mangools.com': ['_mangools_session', 'remember_user_token'],
  'serpstat.com': ['token', 'auth_token', 'PHPSESSID', 'session'],
}

    /**
     * Pre-flight + fast-HTTP tier for one bundle.
     * Returns null when the bundle is already finished, or a prepared browser task when it
     * still needs a hardened browser context (the caller owns the browser budget).
     */
    async function beginBundle(
      bundle: SessionBundle,
      assignedProxy?: NonNullable<ReturnType<typeof parseProxyUrl>> | null,
      assignedProxyIndex = 0,
    ): Promise<BrowserTask | null> {
      if (job.cancelled) return null
      const startTime = Date.now()

      step(bundle, 'BASIC', 'active')
      step(bundle, 'BASIC', 'done', `${bundle.cookieCount} cookies`)

      step(bundle, 'PROFILE', 'active')
      let profile: SiteProfile | null = null
      try {
        profile = await getProfile(bundle.site)
      } catch {
        profile = null
      }
      if (profile) {
        step(bundle, 'PROFILE', 'done', `${profile.name || profile.hostname} · exact profile`)
      } else if (hasPlatformEnricher(bundle.site)) {
        profile = genericProfile(bundle.site)
        step(bundle, 'PROFILE', 'done', `${bundle.site} · platform enricher`)
      } else {
        step(bundle, 'PROFILE', 'fail', 'Platform not configured')
        status(bundle, {
          status: 'NOT_TESTABLE',
          result: 'Platform not configured; skipped',
          durationMs: Date.now() - startTime,
        })
        return null
      }

      // Fast-path: check if platform or recipe requires specific auth cookies and none exist
      const requiredKeys = profile.requiredCookies && profile.requiredCookies.length > 0
        ? profile.requiredCookies
        : REQUIRED_AUTH_COOKIES[bundle.site]
      if (requiredKeys && requiredKeys.length > 0) {
        const cookieNames = new Set(bundle.cookies.map((c) => c.name))
        const hasAuthKey = requiredKeys.some((k) => cookieNames.has(k))
        if (!hasAuthKey) {
          step(bundle, 'AUTH', 'fail', 'Missing login token')
          status(bundle, {
            status: 'INVALID',
            verdict: 'unauthenticated',
            result: `No login token found (requires ${requiredKeys[0]})`,
            durationMs: Date.now() - startTime,
          })
          return null
        }
      }

      step(bundle, 'EXPIRATION', 'active')
      // If bundle has NO live cookies AND NO known auth token, skip
      const hasAuthToken = requiredKeys && requiredKeys.length > 0
        ? bundle.cookies.some((c) => requiredKeys.includes(c.name))
        : false

      if (!bundle.hasLiveCookie && !hasAuthToken) {
        step(bundle, 'EXPIRATION', 'fail', 'All cookies expired')
        status(bundle, {
          status: 'EXPIRED',
          verdict: 'expired_or_revoked',
          result: 'All cookies expired (pre-flight check)',
          durationMs: Date.now() - startTime,
        })
        return null
      }
      step(bundle, 'EXPIRATION', 'done', bundle.hasLiveCookie ? 'Has live cookies' : 'Auth token present')

      status(bundle, { status: 'TESTING', result: 'Testing session…' })

      const proxy = assignedProxy || proxyConfig

      try {
        // Tier 1: Intelligent Fast HTTP API validation (<100ms, zero browser overhead, no browser queue blocking)
        const fast = await tryFastHttpValidation(bundle, proxy)
        if (fast.handled && fast.outcome) {
          let outcome = fast.outcome

          // Auto-rotation retry: If rate limited on one proxy, rotate to another proxy from the pool immediately
          if (outcome.status === 'RATE_LIMITED' && parsedProxyPool.length > 1) {
            const retryIndex = (assignedProxyIndex + 1) % parsedProxyPool.length
            const retryProxy = parsedProxyPool[retryIndex]
            try {
              const retryFast = await tryFastHttpValidation(bundle, retryProxy)
              if (retryFast.handled && retryFast.outcome && retryFast.outcome.status !== 'RATE_LIMITED') {
                outcome = retryFast.outcome
              }
            } catch {
              // Keep original outcome if retry throws
            }
          }

          step(bundle, 'COOKIES', 'done', `${bundle.cookieCount} cookies`)
          step(bundle, 'NAVIGATE', 'done', outcome.httpStatus ? `HTTP ${outcome.httpStatus} (Fast API)` : 'Fast API')
          step(bundle, 'AUTH', outcome.status === 'VALID' ? 'done' : 'fail', outcome.result)
          if (outcome.status === 'VALID' && outcome.platform) {
            step(bundle, 'ENRICH', 'done', `${outcome.platform} · ${Object.keys(outcome.metadata || {}).length} fields (Fast API)`)
          }
          await finalizeBundle(bundle, profile, outcome, startTime)
          return null
        }
      } catch {
        await finalizeBundle(bundle, profile, {
          status: 'NETWORK_ERROR',
          verdict: 'network_error',
          result: 'Validation failed',
          diagnostics: [{
            stage: 'validation',
            code: 'VALIDATION_UNHANDLED_ERROR',
            message: 'The validation worker failed unexpectedly.',
            recoverable: true,
          }],
        }, startTime)
        return null
      }

      // Tier 2 needs a hardened browser context. Hand the prepared task back to the worker pool
      // so it waits for a global browser slot instead of parking this worker.
      return { bundle, profile, proxy, proxyIndex: assignedProxyIndex, startTime }
    }

    /** Tier 2: hardened Puppeteer stealth browser, guarded per domain. */
    async function runInBrowser(task: BrowserTask): Promise<void> {
      const { bundle, profile, proxy, proxyIndex, startTime } = task
      let outcome: ValidationOutcome
      try {
        await domainLimiter.acquire(bundle.site)
        try {
          outcome = await validateBundle(
            bundle,
            profile,
            (s, state, detail) => step(bundle, s, state, detail),
            { proxy },
          )
          // If browser got rate limited and rotating proxy pool is active, retry once on next proxy
          if (outcome.status === 'RATE_LIMITED' && parsedProxyPool.length > 1) {
            const retryIndex = (proxyIndex + 1) % parsedProxyPool.length
            const retryProxy = parsedProxyPool[retryIndex]
            try {
              const retryOutcome = await validateBundle(
                bundle,
                profile,
                (s, state, detail) => step(bundle, s, state, detail),
                { proxy: retryProxy },
              )
              if (retryOutcome.status !== 'RATE_LIMITED') {
                outcome = retryOutcome
              }
            } catch {
              // Keep original outcome
            }
          }
        } finally {
          domainLimiter.release(bundle.site)
        }

        // If rate limit or bot challenge detected in browser, trigger adaptive domain cooldown
        // ONLY when using a single IP/direct connection.
        // In a rotating proxy pool, 429s are IP-specific; freezing the entire domain halts working proxies.
        if (parsedProxyPool.length <= 1) {
          if (outcome.status === 'RATE_LIMITED') {
            domainLimiter.reportRateLimit(bundle.site, 10)
          } else if (outcome.status === 'BLOCKED') {
            domainLimiter.reportRateLimit(bundle.site, 6)
          }
        }
      } catch {
        outcome = {
          status: 'NETWORK_ERROR',
          verdict: 'network_error',
          result: 'Validation failed',
          diagnostics: [{
            stage: 'validation',
            code: 'VALIDATION_UNHANDLED_ERROR',
            message: 'The validation worker failed unexpectedly.',
            recoverable: true,
          }],
        }
      }

      await finalizeBundle(bundle, profile, outcome, startTime)
    }

    /** Persist a valid outcome (if any) and publish the terminal status frame. */
    async function finalizeBundle(
      bundle: SessionBundle,
      profile: SiteProfile,
      outcome: ValidationOutcome,
      startTime: number,
    ): Promise<void> {
      const durationMs = Date.now() - startTime
      let persisted = false
      if (outcome.status === 'VALID') {
        step(bundle, 'PERSIST', 'active')
        try {
          const persistedId = await persistValidatedSession(bundle, profile, outcome, durationMs)
          job.persistedSessionIds.add(persistedId)
          persisted = true
          step(bundle, 'PERSIST', 'done', `Saved to SQLite (${durationMs}ms)`)
        } catch {
          step(bundle, 'PERSIST', 'fail', 'Save failed')
          outcome = {
            status: 'NETWORK_ERROR',
            verdict: 'network_error',
            result: 'Validated but save failed',
            diagnostics: [{
              stage: 'validation',
              code: 'PERSIST_FAILED',
              message: 'The validated session could not be saved.',
              recoverable: true,
            }],
          }
        }
      }

      status(bundle, {
        status: outcome.status,
        verdict: outcome.verdict,
        result: outcome.result,
        finalUrl: outcome.finalUrl,
        httpStatus: outcome.httpStatus,
        durationMs,
        platform: outcome.platform,
        metadata: outcome.metadata,
        persisted,
        diagnostics: outcome.diagnostics,
      })
    }

    const source = (async function* () {
      for await (const bundle of bundles) yield bundle
    })()
    let itemIndex = 0
    let sourceDone = false

    // Heavy Chromium sessions this machine can hold without paging (see ConcurrencyGate).
    const browserGate = new ConcurrencyGate(deriveBrowserBudget(limit, freemem()))
    /** Tier-2 tasks prepared while the browser budget was full. */
    const browserQueue: BrowserTask[] = []
    // Keep the producer close to the consumers. Without a bound, a large folder can
    // enqueue every browser task faster than Chromium can finish them and exhaust RAM.
    const maxBrowserQueue = Math.max(limit, browserGate.capacity * 4)

    console.log(
      `[Validation] threads=${limit} · perDomain=${domainLimiter.maxPerDomain} · browserBudget=${browserGate.capacity} · freeRamMB=${Math.round(freemem() / 1024 / 1024)}`,
    )

    async function runWithBrowserSlot(task: BrowserTask) {
      try {
        await runInBrowser(task)
      } finally {
        browserGate.release()
      }
    }

    async function worker(workerIndex: number) {
      while (!job.cancelled) {
        // Apply backpressure before pulling another bundle. This keeps the streamed folder
        // iterator from accumulating an unbounded number of browser tasks in memory.
        if (browserQueue.length >= maxBrowserQueue) {
          if (!browserGate.tryAcquire()) await browserGate.acquire()
          const queued = browserQueue.shift()
          if (queued) {
            await runWithBrowserSlot(queued)
          } else {
            browserGate.release()
          }
          continue
        }

        // Queued browser work goes first, but only when a slot is free: while the source still
        // has bundles, the remaining workers must stay free for fast-HTTP sessions instead of
        // parking behind the browser tier.
        if (browserQueue.length > 0) {
          if (browserGate.tryAcquire()) {
            await runWithBrowserSlot(browserQueue.shift()!)
            continue
          }
          if (sourceDone) {
            await browserGate.acquire()
            const queued = browserQueue.shift()
            if (!queued) {
              // Another worker took the last queued task while we waited for this slot.
              browserGate.release()
              continue
            }
            await runWithBrowserSlot(queued)
            continue
          }
        } else if (sourceDone) {
          break
        }

        const next = await source.next()
        if (next.done) {
          sourceDone = true
          continue
        }
        const bundle = next.value
        if (streaming) job.total++

        const proxyIndex = parsedProxyPool.length > 0
          ? (workerIndex + itemIndex) % parsedProxyPool.length
          : 0
        const assignedProxy = parsedProxyPool.length > 0
          ? parsedProxyPool[proxyIndex]
          : proxyConfig
        itemIndex++

        const task = await beginBundle(bundle, assignedProxy, proxyIndex)
        if (!task) continue
        if (browserGate.tryAcquire()) await runWithBrowserSlot(task)
        else browserQueue.push(task)
      }
    }

    const workerCount = streaming ? limit : Math.min(limit, (bundles as SessionBundle[]).length)
    const workers = Array.from({ length: workerCount }, (_, i) => worker(i))
    await Promise.all(workers)
  } catch {
    emitFrame(job, {
      kind: 'diagnostic',
      diagnostic: {
        stage: 'file-read',
        code: 'IMPORT_FAILED',
        message: 'The import pipeline stopped before all files were processed.',
        recoverable: true,
      },
    })
  } finally {
    finishJob(job)
  }
}

/** Persist a browser-verified session — metadata only in the main columns; raw Netscape
 *  cookies stored separately for the export feature (§16: raw values excluded from CSV/JSON
 *  exports but deliberately stored here so the user can download working cookie files). */
async function persistValidatedSession(
  bundle: SessionBundle,
  profile: SiteProfile,
  outcome: ValidationOutcome,
  durationMs?: number,
): Promise<string> {
  const id = randomUUID()
  const checkedAt = toSqlDateTime(new Date().toISOString())
  const db = getDb()
  const folderName = bundle.folderName || (bundle.sourceFile ? (() => {
    const parts = bundle.sourceFile.split(/[/\\]/).filter(Boolean)
    const start = parts.length > 1 && /^[a-zA-Z]:$/.test(parts[0] || '') ? 1 : 0
    return parts.length > start + 1 ? (parts[start] ?? null) : null
  })() : null)

  const insertSession = db.prepare(
    `INSERT INTO validated_sessions
      (id, site, platform, validation_url, final_url, http_status, cookie_count,
       earliest_expiry, metadata, checked_at, source_file, folder_name, raw_cookies_netscape, duration_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const insertCookie = db.prepare(
    `INSERT INTO validated_session_cookies
      (session_id, domain, name, path, local_status, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  const metadataJson =
    outcome.metadata && Object.keys(outcome.metadata).length ? JSON.stringify(outcome.metadata) : null

  // Build Netscape-format cookie file content from the bundle.
  // This is the raw working cookie text that professional tools export.
  const netscapeLines = ['# Netscape HTTP Cookie File', '# Generated by Cookie Extract']
  for (const c of bundle.cookies) {
    const includeSubdomains = c.domain.startsWith('.') ? 'TRUE' : 'FALSE'
    const domain = c.domain || ''
    const path = c.path || '/'
    const secure = c.secure ? 'TRUE' : 'FALSE'
    const expires = c.timestampMs ? Math.floor(c.timestampMs / 1000) : 0
    const name = c.name || ''
    const value = c.value || ''
    netscapeLines.push(`${domain}\t${includeSubdomains}\t${path}\t${secure}\t${expires}\t${name}\t${value}`)
  }
  const rawNetscape = netscapeLines.join('\n')

  const save = db.transaction(() => {
    insertSession.run(
      id,
      bundle.site,
      outcome.platform ?? null,
      profile.validationUrl,
      outcome.finalUrl ?? null,
      outcome.httpStatus ?? null,
      bundle.cookieCount,
      toSqlDateTime(bundle.earliestExpiry),
      metadataJson,
      checkedAt,
      bundle.sourceFile ?? null,
      folderName ?? null,
      rawNetscape,
      durationMs ?? null,
    )

    for (const c of bundle.cookies) {
      insertCookie.run(
        id,
        c.domain.slice(0, 255),
        c.name.slice(0, 255),
        (c.path || '/').slice(0, 255),
        c.localStatus,
        c.timestampMs ? toSqlDateTime(new Date(c.timestampMs).toISOString()) : null,
      )
    }
  })
  save()
  return id
}
