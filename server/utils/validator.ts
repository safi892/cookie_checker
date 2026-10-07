import { existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import puppeteer from 'puppeteer'
// ponytail: PUPPETEER_REVISIONS is not exported from puppeteer-core root in v25+; pin chrome build ID directly.
const PUPPETEER_REVISIONS = { chrome: '152.0.7977.54' } as const
import type { Browser, CookieData } from 'puppeteer'
import type { SessionBundle } from '#shared/utils/bundle'
import type { PipelineStep, StepState, ValidationDiagnostic, ValidationStatus, SessionVerdict } from '#shared/types/cookies'
import type { SiteProfile } from './profiles'
import { authenticatePlatform, collectPlatformEnrichment, enrichPlatform, enrichSession, hasPlatformEnricher } from './enrichers'
import { STEALTH_SCRIPT } from './stealth'

/** Callback used to stream real pipeline steps to the client as they happen. */
export type StepReporter = (step: PipelineStep, state: StepState, detail?: string) => void

/**
 * Headless-Chromium session validation (ARCHITECTURE.md §11/§12).
 *
 * One browser process is shared; every bundle gets its OWN BrowserContext, which is
 * destroyed after the test so cookies/localStorage/etc. never leak between sessions.
 */

import { parseProxyLine } from './proxy-parser'

export interface ProxyConfig {
  server: string
  auth?: {
    username: string
    password: string
  }
}

/**
 * Parse an HTTP/HTTPS/SOCKS5 proxy URL string into a standardized ProxyConfig.
 * Handles inline auth (`http://user:pass@host:port`), 4-colon format (`host:port:user:pass`),
 * and plain proxies.
 */
export function parseProxyUrl(rawUrl?: string): ProxyConfig | null {
  const item = parseProxyLine(rawUrl || '')
  if (!item) return null
  return {
    server: item.server,
    auth: item.auth,
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __cookieValidatorBrowsers: Map<string, Promise<Browser>> | undefined
}

function getBrowserMap(): Map<string, Promise<Browser>> {
  if (!globalThis.__cookieValidatorBrowsers) {
    globalThis.__cookieValidatorBrowsers = new Map()
  }
  return globalThis.__cookieValidatorBrowsers
}

export interface ResolvedBrowserConfig {
  executablePath?: string
  channel?: string
}

export interface BrowserDownloadState {
  downloading: boolean
  progressPercent: number
  downloadedBytes: number
  totalBytes: number
  error: string | null
  executablePath: string | null
}

let browserDownloadState: BrowserDownloadState = {
  downloading: false,
  progressPercent: 0,
  downloadedBytes: 0,
  totalBytes: 0,
  error: null,
  executablePath: null,
}

let downloadPromise: Promise<string> | null = null

export function getBrowserDownloadState(): BrowserDownloadState {
  return { ...browserDownloadState }
}

/**
 * Automatically downloads and sets up a Chromium browser binary if neither Microsoft Edge,
 * Google Chrome, nor a local Chromium installation is detected.
 */
export async function downloadChromiumIfNeeded(
  onProgress?: (progress: number, downloaded: number, total: number) => void,
): Promise<string> {
  const existingConfig = resolveBrowserConfig()
  if (existingConfig.executablePath && existsSync(existingConfig.executablePath)) {
    return existingConfig.executablePath
  }

  if (downloadPromise) {
    return downloadPromise
  }

  downloadPromise = (async () => {
    try {
      browserDownloadState = {
        downloading: true,
        progressPercent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: null,
        executablePath: null,
      }

      console.info('[Validator] Downloading Chromium for session validation...')
      const { install, Browser, detectBrowserPlatform } = await import('@puppeteer/browsers')
      const platform = detectBrowserPlatform()
      if (!platform) {
        throw new Error(`Platform not supported for automated Chromium download: ${process.platform}`)
      }

      const cacheDir = join(homedir(), '.cache', 'puppeteer')
      const buildId = PUPPETEER_REVISIONS?.chrome ?? '152.0.7977.54'

      const installed = await install({
        browser: Browser.CHROME,
        buildId,
        cacheDir,
        platform,
        downloadProgressCallback: (downloadedBytes, totalBytes) => {
          const percent = totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0
          browserDownloadState.downloadedBytes = downloadedBytes
          browserDownloadState.totalBytes = totalBytes
          browserDownloadState.progressPercent = percent
          if (onProgress) {
            onProgress(percent, downloadedBytes, totalBytes)
          }
        },
      })

      const exePath = installed.executablePath
      cachedBrowserConfig = { executablePath: exePath }
      browserDownloadState = {
        downloading: false,
        progressPercent: 100,
        downloadedBytes: browserDownloadState.totalBytes,
        totalBytes: browserDownloadState.totalBytes,
        error: null,
        executablePath: exePath,
      }
      console.info(`[Validator] Chromium successfully downloaded to ${exePath}`)
      return exePath
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error('[Validator] Chromium auto-download failed:', msg)
      browserDownloadState = {
        downloading: false,
        progressPercent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: msg,
        executablePath: null,
      }
      throw err
    } finally {
      downloadPromise = null
    }
  })()

  return downloadPromise
}

let cachedBrowserConfig: ResolvedBrowserConfig | null = null

function searchForExecutable(dir: string, targetNames: string[], maxDepth = 4): string | null {
  if (!existsSync(dir) || maxDepth < 0) return null
  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isFile() && targetNames.includes(entry.name.toLowerCase())) {
        return fullPath
      }
      if (entry.isDirectory()) {
        const found = searchForExecutable(fullPath, targetNames, maxDepth - 1)
        if (found) return found
      }
    }
  } catch {
    // ignore access/permission errors
  }
  return null
}

export function findBundledChromium(): string | null {
  const isWin = process.platform === 'win32'
  const isMac = process.platform === 'darwin'
  const targetNames = isWin
    ? ['chrome.exe', 'chrome-headless-shell.exe', 'chromium.exe', 'msedge.exe']
    : isMac
      ? ['google chrome', 'chromium', 'google chrome for testing', 'chrome']
      : ['chrome', 'chromium', 'chrome-headless-shell']

  const scriptDir = process.argv[1] ? dirname(process.argv[1]) : ''
  const candidateRoots = [
    // Next to current node executable (Tauri production app directory: <app>/resources/chromium)
    join(dirname(process.execPath), 'chromium'),
    join(dirname(process.execPath), 'resources', 'chromium'),
    join(dirname(process.execPath), '..', 'resources', 'chromium'),
    // Next to server script entrypoint
    ...(scriptDir ? [
      join(scriptDir, 'chromium'),
      join(scriptDir, '..', 'chromium'),
      join(scriptDir, '..', 'resources', 'chromium'),
      join(scriptDir, '..', '..', 'resources', 'chromium'),
    ] : []),
    // Next to process cwd (dev and root launch)
    join(process.cwd(), 'src-tauri', 'resources', 'chromium'),
    join(process.cwd(), 'resources', 'chromium'),
    join(process.cwd(), '..', 'resources', 'chromium'),
    // In user data / local cache
    join(homedir(), '.cache', 'puppeteer'),
  ]

  for (const root of candidateRoots) {
    const found = searchForExecutable(root, targetNames, 5)
    if (found) return found
  }
  return null
}

/**
 * Resolves an installed Chromium-compatible browser binary (Bundled, Edge, Chrome, Brave, Chromium).
 * On Windows, Microsoft Edge and WebView2 are pre-installed on 100% of Windows 10/11 machines and work
 * seamlessly with Puppeteer.
 */
export function resolveBrowserConfig(): ResolvedBrowserConfig {
  if (cachedBrowserConfig) return cachedBrowserConfig

  // 1. Explicit user/environment overrides
  const envPath =
    process.env.PUPPETEER_EXECUTABLE_PATH ||
    process.env.CHROME_PATH ||
    process.env.EDGE_PATH ||
    process.env.BROWSER_PATH
  if (envPath && existsSync(envPath)) {
    cachedBrowserConfig = { executablePath: envPath }
    return cachedBrowserConfig
  }

  // 2. Built-in bundled Chromium (packaged with installer)
  const bundled = findBundledChromium()
  if (bundled && existsSync(bundled)) {
    console.info(`[Validator] Using built-in bundled Chromium binary: ${bundled}`)
    cachedBrowserConfig = { executablePath: bundled }
    return cachedBrowserConfig
  }

  // 3. Puppeteer's internal downloaded Chrome (if present)
  try {
    const defaultPath = puppeteer.executablePath() as unknown
    if (typeof defaultPath === 'string' && existsSync(defaultPath)) {
      cachedBrowserConfig = { executablePath: defaultPath }
      return cachedBrowserConfig
    }
  } catch {
    // Puppeteer throws if not downloaded
  }

  // 4. Platform-specific system browser detection
  const platform = process.platform
  const candidatePaths: string[] = []

  if (platform === 'win32') {
    const progFiles = process.env.PROGRAMFILES || 'C:\\Program Files'
    const progFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    const localAppData = process.env.LOCALAPPDATA || ''

    // Microsoft Edge is guaranteed to exist on Windows 10 & 11
    candidatePaths.push(
      join(progFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(progFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      // Google Chrome
      join(progFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(progFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      // Brave Browser
      join(progFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      join(progFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    )

    // Check Microsoft Edge WebView2 runtime (pre-installed on Windows for Tauri)
    const webviewDirs = [
      join(progFilesX86, 'Microsoft', 'EdgeWebView', 'Application'),
      join(progFiles, 'Microsoft', 'EdgeWebView', 'Application'),
      join(localAppData, 'Microsoft', 'EdgeWebView', 'Application'),
    ]
    for (const wvDir of webviewDirs) {
      if (existsSync(wvDir)) {
        const found = searchForExecutable(wvDir, ['msedgewebview2.exe'], 3)
        if (found) candidatePaths.push(found)
      }
    }
  } else if (platform === 'darwin') {
    candidatePaths.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    )
  } else {
    // Linux
    candidatePaths.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/usr/bin/microsoft-edge-stable',
      '/snap/bin/chromium',
    )
  }

  for (const p of candidatePaths) {
    if (typeof p === 'string' && p.trim().length > 0 && existsSync(p)) {
      cachedBrowserConfig = { executablePath: p }
      return cachedBrowserConfig
    }
  }

  // 5. Fallback channel for Puppeteer if direct path search finds nothing
  if (platform === 'win32') {
    cachedBrowserConfig = { channel: 'msedge' }
  } else {
    cachedBrowserConfig = { channel: 'chrome' }
  }

  return cachedBrowserConfig
}

/** Launch (or reuse) a headless browser instance bound to the given proxy. */
export async function getBrowser(proxy?: ProxyConfig | null): Promise<Browser> {
  const envProxy = !proxy
    ? parseProxyUrl(
        process.env.COOKIE_VALIDATOR_PROXY ||
        process.env.HTTPS_PROXY ||
        process.env.HTTP_PROXY ||
        process.env.ALL_PROXY,
      )
    : null
  const activeProxy = proxy || envProxy
  const proxyKey = activeProxy ? activeProxy.server : 'direct'

  const map = getBrowserMap()
  const existing = map.get(proxyKey)
  if (existing) return existing

  const launchArgs = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    // Reduce automation fingerprints that trigger HTTP 403 bot walls.
    '--disable-blink-features=AutomationControlled',
    '--lang=en-US,en',
    // High-performance headless optimizations (saves ~200MB RAM and cuts CPU load)
    '--disable-gpu',
    '--disable-software-rasterizer',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-sync',
    '--disable-translate',
    '--metrics-recording-only',
    '--mute-audio',
    '--no-first-run',
    '--safebrowsing-disable-auto-update',
  ]

  if (process.platform === 'win32') {
    launchArgs.push('--no-zygote')
  }

  const tempProfile = join(tmpdir(), `cv-browser-${process.pid}-${Math.random().toString(36).slice(2, 7)}`)
  launchArgs.push(`--user-data-dir=${tempProfile}`)
  launchArgs.push('--no-default-browser-check')

  if (activeProxy?.server) {
    launchArgs.push(`--proxy-server=${activeProxy.server}`)
  }

  const browserConfig = resolveBrowserConfig()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const launchOptions: any = {
    headless: true,
    args: launchArgs,
    // Drops the `navigator.webdriver` flag and the "controlled by automation" banner.
    ignoreDefaultArgs: ['--enable-automation'],
  }

  if (browserConfig.executablePath) {
    launchOptions.executablePath = browserConfig.executablePath
  } else if (browserConfig.channel) {
    launchOptions.channel = browserConfig.channel
  }

  const launched = puppeteer
    .launch(launchOptions)
    .then((browser) => {
      browser.on('disconnected', () => {
        map.delete(proxyKey)
      })
      return browser
    })
    .catch(async (error) => {
      // If launch failed on Windows and we hadn't tried msedge channel, try it as fallback
      if (process.platform === 'win32' && launchOptions.channel !== 'msedge') {
        try {
          const fallback = await puppeteer.launch({
            ...launchOptions,
            executablePath: undefined,
            channel: 'msedge',
          })
          fallback.on('disconnected', () => {
            map.delete(proxyKey)
          })
          return fallback
        } catch {
          // preserve original error
        }
      }

      console.warn('[Validator] Browser launch failed:', error instanceof Error ? error.message : error)
      map.delete(proxyKey)
      throw error
    })

  map.set(proxyKey, launched)
  return launched
}

/** Whether Chromium can be launched at all — backs the validation status endpoint. */
export async function isBrowserAvailable(): Promise<boolean> {
  try {
    const config = resolveBrowserConfig()
    if (config.executablePath && existsSync(config.executablePath)) {
      return true
    }
    if (config.channel) {
      return true
    }
    return false
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    console.warn('[Validator] Browser readiness check failed:', msg)
    return false
  }
}

const UA_FALLBACK =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/**
 * Injected before any page script runs. Masks the most common headless tells (the
 * `navigator.webdriver` flag, empty plugins/languages, missing `window.chrome`) that
 * bot walls use to return HTTP 403. Passed as a STRING so the bundler can't rewrite
 * it (it would then throw in the browser).
 */
const EVASION_SOURCE = `
  try {
    Object.defineProperty(navigator, 'webdriver', { get: function () { return undefined; } });
    Object.defineProperty(navigator, 'languages', { get: function () { return ['en-US', 'en']; } });
    Object.defineProperty(navigator, 'plugins', { get: function () { return [1, 2, 3, 4, 5]; } });
    window.chrome = window.chrome || { runtime: {} };
    if (navigator.permissions && navigator.permissions.query) {
      var q = navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query = function (p) {
        return (p && p.name === 'notifications')
          ? Promise.resolve({ state: (typeof Notification !== 'undefined' ? Notification.permission : 'default') })
          : q(p);
      };
    }
  } catch (e) {}
`

/**
 * Make a page look like a normal Chrome so simple bot protections don't 403 us:
 * a clean (non-"Headless") user-agent, a real Accept-Language, a desktop viewport,
 * and the evasion script above. Best-effort — never blocks validation.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function hardenPage(page: any): Promise<void> {
  try {
    let ua = UA_FALLBACK
    try {
      ua = (await page.browser().userAgent()).replace(/Headless/gi, '')
    } catch {
      // use fallback
    }
    await page.setUserAgent(ua)
    await page.setExtraHTTPHeaders({
      'Accept-Language': 'en-US,en;q=0.9',
      'Sec-Ch-Ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
      'Sec-Ch-Ua-Mobile': '?0',
      'Sec-Ch-Ua-Platform': '"Windows"',
    })
    await page.setViewport({ width: 1366, height: 768 })
    await page.evaluateOnNewDocument(STEALTH_SCRIPT)

    // Intercept & abort heavy binary assets & tracking to speed up page loads by 5x-10x
    await page.setRequestInterception(true)
    page.on('request', (req: any) => {
      if (req.isInterceptResolutionHandled?.()) return
      const resourceType = req.resourceType?.() || ''
      const url = (req.url?.() || '').toLowerCase()

      // Abort heavy binary payloads and trackers that don't affect session authentication
      if (
        resourceType === 'image' ||
        resourceType === 'media' ||
        resourceType === 'font' ||
        resourceType === 'texttrack' ||
        url.includes('google-analytics.com') ||
        url.includes('googletagmanager.com') ||
        url.includes('doubleclick.net') ||
        url.includes('googleads') ||
        url.includes('analytics.tiktok.com') ||
        url.includes('connect.facebook.net') ||
        url.includes('hotjar.com') ||
        url.includes('sentry.io') ||
        url.includes('/pagead/') ||
        url.includes('/ads/')
      ) {
        req.abort().catch(() => {})
      } else {
        req.continue().catch(() => {})
      }
    })
  } catch {
    // best effort — never block validation
  }
}

export interface ValidationOutcome {
  status: ValidationStatus
  verdict: SessionVerdict
  result: string
  finalUrl?: string
  httpStatus?: number
  /** Detected platform for a VALID session. */
  platform?: string
  /** Non-sensitive account/profile metadata collected for a VALID session. */
  metadata?: Record<string, unknown>
  diagnostics?: ValidationDiagnostic[]
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      },
    )
  })
}

/**
 * Only VALID sessions are enriched (spec). Runs platform enrichment in the same
 * authenticated context, bounded by a timeout, and attaches the metadata. Never
 * throws and never blocks persistence — enrichment is best-effort.
 */
async function enrichIfValid(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page: any,
  bundle: SessionBundle,
  outcome: ValidationOutcome,
  onStep: StepReporter,
): Promise<ValidationOutcome> {
  if (outcome.status !== 'VALID') return outcome
  onStep('ENRICH', 'active')
  let enrichment: { platform: string; metadata: Record<string, unknown> }
  if (hasPlatformEnricher(bundle.site)) {
    const result = await withTimeout(collectPlatformEnrichment(page, bundle.site, bundle.cookies), 45000, null)
    enrichment = result?.enrichment ?? { platform: bundle.site, metadata: {} }
    if (result?.auth.diagnostics?.length) {
      outcome = {
        ...outcome,
        diagnostics: result.auth.diagnostics.map((diagnostic) => ({
          stage: 'validation' as const,
          code: diagnostic.code,
          message: diagnostic.message,
          recoverable: true,
        })),
      }
    }
  } else {
    enrichment = await withTimeout(enrichSession(page), 20000, {
      platform: 'generic',
      metadata: {},
    })
  }
  const fieldCount = Object.keys(enrichment.metadata).length
  onStep(
    'ENRICH',
    fieldCount ? 'done' : 'skip',
    fieldCount ? `${enrichment.platform} · ${fieldCount} fields` : 'No metadata',
  )
  return { ...outcome, platform: enrichment.platform, metadata: enrichment.metadata }
}

export function toCookieParams(bundle: SessionBundle): CookieData[] {
  const params: CookieData[] = []
  for (const c of bundle.cookies) {
    const name = (c.name || '').replace(/[\r\n\0\uFEFF\uFFFE]/g, '').trim()
    if (!name) continue

    let domain = (c.domain || '').trim().toLowerCase().replace(/[\r\n\0\uFEFF\uFFFE]/g, '')
    domain = domain.replace(/:\d+$/, '') // strip port if present
    if (!domain) continue

    if (c.includeSubdomains) {
      if (!domain.startsWith('.') && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(domain) && domain !== 'localhost') {
        domain = `.${domain}`
      }
    } else {
      // Host-only cookie: MUST strip leading dots so CDP matches only this exact host
      domain = domain.replace(/^\.+/, '')
    }

    let path = (c.path || '/').trim()
    if (!path.startsWith('/')) path = `/${path}`

    const value = (c.value || '').replace(/[\r\n\0\uFEFF\uFFFE]/g, '')

    const cookieParam: CookieData = {
      name,
      value,
      domain,
      path,
      secure: !!c.secure,
      httpOnly: !!c.httpOnly,
      ...(c.timestampMs !== null && Number.isFinite(c.timestampMs) && c.timestampMs > 0
        ? { expires: Math.floor(c.timestampMs / 1000) }
        : {}),
    }

    params.push(cookieParam)
  }
  return params
}

/**
 * Load a bundle's full cookie set into an isolated context, visit the profile's
 * validation URL, and classify the session. Never throws — failures map to a
 * terminal status the queue can discard. Reports each real step through `onStep`
 * so the UI reflects exactly what happened (accuracy first — steps are emitted
 * around the actual operations, never faked).
 */
export interface ValidateBundleOptions {
  proxy?: ProxyConfig | null
}

export async function validateBundle(
  bundle: SessionBundle,
  profile: SiteProfile,
  onStep: StepReporter = () => {},
  options?: ValidateBundleOptions,
): Promise<ValidationOutcome> {
  let browser: Browser
  onStep('CONTEXT', 'active')
  try {
    browser = await getBrowser(options?.proxy)
  } catch (error) {
    onStep('CONTEXT', 'fail', 'Browser unavailable')
    return {
      status: 'NETWORK_ERROR',
      verdict: 'network_error',
      result: 'Browser unavailable',
      diagnostics: [{
        stage: 'validation',
        code: 'BROWSER_UNAVAILABLE',
        message: 'Chromium could not be started.',
        recoverable: false,
      }],
    }
  }

  const context = await browser.createBrowserContext()
  onStep('CONTEXT', 'done', 'Isolated context')
  try {
    const page = await context.newPage()
    if (options?.proxy?.auth) {
      await page.authenticate(options.proxy.auth)
    }
    await hardenPage(page)

    onStep('COOKIES', 'active')
    try {
      await context.setCookie(...toCookieParams(bundle))
      onStep('COOKIES', 'done', `${bundle.cookieCount} cookies loaded`)
    } catch {
      onStep('COOKIES', 'fail', 'Cookie injection failed')
      return {
        status: 'NETWORK_ERROR',
        verdict: 'network_error',
        result: 'Cookie injection failed',
        diagnostics: [{
          stage: 'cookie-injection',
          code: 'COOKIE_INJECTION_FAILED',
          message: 'The browser rejected one or more cookie attributes.',
          recoverable: true,
        }],
      }
    }

    onStep('NAVIGATE', 'active', profile.validationUrl)
    const response = await page.goto(profile.validationUrl, {
      waitUntil: 'domcontentloaded',
      timeout: profile.timeoutMs,
    })

    // For sites with dedicated enrichers, skip delay (they query auth endpoints directly).
    // For generic profiles, allow a brief 300ms window for client hydration.
    if (!hasPlatformEnricher(bundle.site)) {
      await new Promise((resolve) => setTimeout(resolve, 300))
    }

    const finalUrl = page.url()
    const httpStatus = response?.status()
    onStep('NAVIGATE', 'done', httpStatus ? `HTTP ${httpStatus}` : finalUrl)

    onStep('AUTH', 'active')

    // Check for bot wall / challenges first across all profiles
    let pageText = ''
    try {
      pageText = ((await page.evaluate(
        `(() => {
          var doc = document;
          var body = (doc.body && doc.body.innerText) ? doc.body.innerText : '';
          var title = doc.title || '';
          return (title + ' ' + body).slice(0, 40000).toLowerCase();
        })()`,
      )) as string) || ''
    } catch {
      // Evaluation blocked
    }

    const isChallenge =
      /(just a moment\.\.\.|attention required!|verify you are human|cf-chl-bypass|challenge-platform|cloudflare ray id)/i.test(
        pageText,
      )

    if (httpStatus === 403 || isChallenge) {
      onStep('AUTH', 'fail', 'Bot challenge / protection encountered')
      return {
        status: 'BLOCKED',
        verdict: 'blocked_or_challenged',
        result: isChallenge ? 'Bot challenge detected' : 'Bot protection blocked check (HTTP 403)',
        finalUrl,
        httpStatus,
      }
    }

    if (httpStatus === 429 || /too many requests|rate limit/i.test(pageText)) {
      onStep('AUTH', 'fail', 'Rate limited (HTTP 429)')
      return {
        status: 'RATE_LIMITED',
        verdict: 'rate_limited',
        result: 'Rate limited (HTTP 429)',
        finalUrl,
        httpStatus,
      }
    }

    // 1. If site has a dedicated platform enricher, use its authoritative authentication check
    if (hasPlatformEnricher(bundle.site)) {
      onStep('AUTH', 'active')
      const pr = await withTimeout(authenticatePlatform(page, bundle.site, bundle.cookies), 45000, {
        matched: true,
        authenticated: false,
        platform: bundle.site,
        accountMetadata: {},
      })
      if (pr.diagnostics?.length) {
        onStep('AUTH', 'fail', 'Platform authentication check failed')
        return {
          status: 'NETWORK_ERROR',
          verdict: 'network_error',
          result: 'Platform authentication check failed',
          finalUrl,
          httpStatus,
          diagnostics: pr.diagnostics.map((diagnostic) => ({
            stage: 'validation' as const,
            code: diagnostic.code,
            message: diagnostic.message,
            recoverable: true,
          })),
        }
      }
      if (pr.authenticated) {
        const enrichment = await enrichPlatform(page, pr)
        onStep('AUTH', 'done', 'Authenticated (platform)')
        onStep('ENRICH', 'done', `${enrichment.platform} · ${Object.keys(enrichment.metadata).length} fields`)
        return {
          status: 'VALID',
          verdict: 'authenticated',
          result: 'Session accepted',
          finalUrl,
          httpStatus,
          platform: enrichment.platform,
          metadata: enrichment.metadata,
        }
      }
      // If platform enricher did not authenticate and site has no specific recipe, fail cleanly
      if (profile.successType === 'generic') {
        onStep('AUTH', 'fail', 'Authentication not proven')
        const unauthVerdict: SessionVerdict = !bundle.hasLiveCookie ? 'expired_or_revoked' : 'unauthenticated'
        return {
          status: !bundle.hasLiveCookie ? 'EXPIRED' : 'INVALID',
          verdict: unauthVerdict,
          result: 'Authentication not proven',
          finalUrl,
          httpStatus,
        }
      }
    }

    // 2. Generic page inspection when no recipe and no platform enricher exists
    if (profile.successType === 'generic') {
      const verdict = await genericAuthCheck(page, httpStatus, finalUrl, !bundle.hasLiveCookie)
      onStep('AUTH', verdict.verdict === 'inconclusive' ? 'fail' : 'done', verdict.result)
      return {
        status: verdict.status,
        verdict: verdict.verdict,
        result: verdict.result,
        finalUrl,
        httpStatus,
      }
    }

    // Failure signals first — an explicit login page beats an ambiguous success.
    for (const u of profile.failureUrls) {
      if (u && finalUrl.includes(u)) {
        onStep('AUTH', 'fail', 'Redirected to login')
        const verdict: SessionVerdict = !bundle.hasLiveCookie ? 'expired_or_revoked' : 'unauthenticated'
        return {
          status: !bundle.hasLiveCookie ? 'EXPIRED' : 'LOGIN_REQUIRED',
          verdict,
          result: !bundle.hasLiveCookie ? 'Session expired or revoked' : 'Login required',
          finalUrl,
          httpStatus,
        }
      }
    }
    for (const sel of profile.failureSelectors) {
      if (sel && (await page.$(sel))) {
        onStep('AUTH', 'fail', 'Sign-in page detected')
        const verdict: SessionVerdict = !bundle.hasLiveCookie ? 'expired_or_revoked' : 'unauthenticated'
        return {
          status: !bundle.hasLiveCookie ? 'EXPIRED' : 'INVALID',
          verdict,
          result: !bundle.hasLiveCookie ? 'Session expired or revoked' : 'Session rejected',
          finalUrl,
          httpStatus,
        }
      }
    }

    // Success signal.
    let ok = false
    if (profile.successType === 'selector' && profile.successValue) {
      ok = !!(await page.$(profile.successValue))
    } else if (profile.successType === 'url' && profile.successValue) {
      ok = finalUrl.includes(profile.successValue)
    } else if (profile.successType === 'response') {
      const is2xx = typeof httpStatus === 'number' && httpStatus >= 200 && httpStatus < 300
      const hasPassword = (await page.$('input[type="password"]')) !== null
      ok = is2xx && !hasPassword
    }

    if (ok) {
      onStep('AUTH', 'done', 'Authenticated')
      return await enrichIfValid(
        page,
        bundle,
        {
          status: 'VALID',
          verdict: 'authenticated',
          result: 'Session accepted',
          finalUrl,
          httpStatus,
        },
        onStep,
      )
    }

    // Proven neither valid nor an explicit failure — do not claim VALID.
    onStep('AUTH', 'fail', 'Not authenticated')
    return {
      status: !bundle.hasLiveCookie ? 'EXPIRED' : 'INVALID',
      verdict: !bundle.hasLiveCookie ? 'expired_or_revoked' : 'unauthenticated',
      result: 'Not authenticated',
      finalUrl,
      httpStatus,
    }
  } catch (error) {
    const message = (error as Error).message || ''
    if (/timeout/i.test(message)) {
      onStep('NAVIGATE', 'fail', 'Timed out')
      return { status: 'TIMEOUT', verdict: 'network_error', result: 'Validation timed out' }
    }
    onStep('NAVIGATE', 'fail', 'Network error')
    return {
      status: 'NETWORK_ERROR',
      verdict: 'network_error',
      result: 'Network error',
      diagnostics: [{
        stage: 'validation',
        code: 'VALIDATION_FAILED',
        message: 'The browser validation request failed.',
        recoverable: true,
      }],
    }
  } finally {
    await context.close().catch(() => {})
  }
}

/**
 * Best-effort session judgement for a site we have no exact profile for. Really
 * inspects the loaded page and is deliberately conservative (ARCHITECTURE.md §10):
 * Generic page signals are not authentication proof. Explicit login signals are
 * reported, while all other generic evidence remains inconclusive.
 */
async function genericAuthCheck(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  page: any,
  httpStatus: number | undefined,
  finalUrl: string,
  allCookiesExpired = false,
): Promise<{ status: ValidationStatus; verdict: SessionVerdict; result: string }> {
  const lowerUrl = finalUrl.toLowerCase()
  const redirectedToLogin =
    /(\/login|\/log-in|\/signin|\/sign-in|\/auth\b|\/account\/login|\/users\/sign_in|\/session\/new|\/logowanie|\/connexion|\/anmelden|\/sign_in)/.test(
      lowerUrl,
    )

  let hasPassword = false
  let text = ''
  try {
    hasPassword = (await page.$('input[type="password"]')) !== null
    text =
      ((await page.evaluate(
        `(() => {
          var doc = document;
          var body = (doc.body && doc.body.innerText) ? doc.body.innerText : '';
          var els = doc.querySelectorAll('a,button');
          var links = '';
          for (var i = 0; i < els.length; i++) { links += ' ' + (els[i].textContent || '') + ' ' + (els[i].getAttribute('href') || ''); }
          return (body + ' ' + links).slice(0, 40000).toLowerCase();
        })()`,
      )) as string) || ''
  } catch {
    // Page evaluation blocked
  }

  const isChallenge =
    /(just a moment\.\.\.|attention required!|verify you are human|cf-chl-bypass|challenge-running)/i.test(
      text,
    )
  const logoutSignal =
    /(log\s?out|sign\s?out|logout|signout|wyloguj|déconnexion|se déconnecter|abmelden|cerrar sesión|esci|sair|uitloggen)/.test(
      text,
    )
  const loginSignal =
    /(log\s?in|sign\s?in|zaloguj|se connecter|connexion|anmelden|iniciar sesión|accedi|entrar|inloggen)/.test(text)

  return classifyGenericAuthEvidence(
    httpStatus,
    redirectedToLogin,
    hasPassword,
    logoutSignal,
    loginSignal,
    isChallenge,
    allCookiesExpired,
  )
}

/** Pure verdict mapping so heuristic evidence can be regression-tested without Chromium. */
export function classifyGenericAuthEvidence(
  httpStatus: number | undefined,
  redirectedToLogin: boolean,
  hasPassword: boolean,
  logoutSignal: boolean,
  loginSignal: boolean,
  isChallenge = false,
  allCookiesExpired = false,
): { status: ValidationStatus; verdict: SessionVerdict; result: string } {
  if (httpStatus === 429) {
    return { status: 'RATE_LIMITED', verdict: 'rate_limited', result: 'Rate limited (HTTP 429)' }
  }
  if (httpStatus === 403 || isChallenge) {
    return {
      status: 'BLOCKED',
      verdict: 'blocked_or_challenged',
      result: isChallenge ? 'Bot challenge detected' : 'Bot protection blocked the check (HTTP 403)',
    }
  }
  if (httpStatus === 401) {
    return {
      status: allCookiesExpired ? 'EXPIRED' : 'LOGIN_REQUIRED',
      verdict: allCookiesExpired ? 'expired_or_revoked' : 'unauthenticated',
      result: 'Unauthorized (HTTP 401)',
    }
  }
  if (redirectedToLogin || hasPassword) {
    return {
      status: allCookiesExpired ? 'EXPIRED' : 'LOGIN_REQUIRED',
      verdict: allCookiesExpired ? 'expired_or_revoked' : 'unauthenticated',
      result: hasPassword ? 'Login form present' : 'Redirected to login',
    }
  }
  if (logoutSignal) {
    return {
      status: 'UNKNOWN',
      verdict: 'inconclusive',
      result: 'Logout affordance found, but authentication is unproven',
    }
  }
  if (loginSignal) {
    return {
      status: allCookiesExpired ? 'EXPIRED' : 'LOGIN_REQUIRED',
      verdict: allCookiesExpired ? 'expired_or_revoked' : 'unauthenticated',
      result: 'Sign-in prompt shown',
    }
  }
  return { status: 'UNKNOWN', verdict: 'inconclusive', result: 'No clear session signal' }
}

/** Tidy shutdown for all browsers (called on Nitro close). */
export async function closeAllBrowsers(): Promise<void> {
  const map = getBrowserMap()
  const entries = Array.from(map.entries())
  map.clear()
  for (const [, promise] of entries) {
    try {
      const browser = await promise
      await browser.close()
    } catch {
      // already gone
    }
  }
}

export async function closeBrowser(): Promise<void> {
  await closeAllBrowsers()
}
