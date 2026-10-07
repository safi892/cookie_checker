import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createJiti } from 'jiti'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const jiti = createJiti(import.meta.url, {
  alias: {
    '#shared': `${root}/shared`,
    shared: `${root}/shared`,
    '~~': root,
  },
})

const { bundleCookies } = await jiti.import(`${root}/shared/utils/bundle.ts`, { default: false })
const {
  parseNetscapeCookies,
  parseCookieHeaderString,
  normalizeCookieDomain,
  normalizeCookiePath,
  sanitizeCookieToken,
  sanitizeCookieValue,
  parseJsonCookies,
  parseSetCookieHeader,
  isNonCookieNoiseLine,
} = await jiti.import(`${root}/shared/utils/cookie-parser.ts`, { default: false })
const { toCookieParams, classifyGenericAuthEvidence, parseProxyUrl, resolveBrowserConfig, getBrowserDownloadState } = await jiti.import(`${root}/server/utils/validator.ts`, { default: false })
const { resolveApiUrl, isTauriEnvironment } = await jiti.import(`${root}/app/utils/api.ts`, { default: false })
const { parseProxyLine, parseProxyList } = await jiti.import(`${root}/server/utils/proxy-parser.ts`, { default: false })
const { getProfile, saveCustomProfile, deleteCustomProfile, listAllProfiles } = await jiti.import(`${root}/server/utils/profiles.ts`, { default: false })
const { DomainRateLimiter } = await jiti.import(`${root}/server/utils/rate-limiter.ts`, { default: false })
const { createJob, emitFrame } = await jiti.import(`${root}/server/utils/job-store.ts`, { default: false })
const { streamFolderBundles, assertReadableFolder } = await jiti.import(`${root}/server/utils/folder-import.ts`, { default: false })
const { runValidationJob } = await jiti.import(`${root}/server/utils/validation-runner.ts`, { default: false })
const { hasPlatformEnricher, parseYouTubeCount } = await jiti.import(`${root}/server/utils/enrichers.ts`, { default: false })
const { PLATFORMS } = await jiti.import(`${root}/app/data/platforms.ts`, { default: false })
const { buildExportFiles, formatExportDateTime } = await jiti.import(`${root}/server/utils/session-exporter.ts`, { default: false })
const { RECIPE_CATALOG } = await jiti.import(`${root}/server/data/recipe-catalog.ts`, { default: false })

test('bundles deduplicate per source and use the supplied import timestamp', () => {
  const inputs = [
    { domain: 'example.com', sourceFile: 'one.txt', path: '/', name: 'sid', value: 'old', expiresRaw: '1700000000' },
    { domain: 'example.com', sourceFile: 'one.txt', path: '/', name: 'sid', value: 'new', expiresRaw: '1800000000' },
    { domain: 'example.com', sourceFile: 'two.txt', path: '/', name: 'sid', value: 'other', expiresRaw: '1800000000' },
  ]
  const bundles = bundleCookies(inputs, 1750000000000)

  assert.equal(bundles.length, 2)
  assert.deepEqual(bundles.map((bundle) => bundle.cookieCount).sort(), [1, 1])
  assert.equal(bundles.find((bundle) => bundle.sourceFile === 'one.txt').cookies[0].value, 'new')
  assert.equal(bundles.find((bundle) => bundle.sourceFile === 'one.txt').hasLiveCookie, true)
})

test('parse diagnostics never echo a cookie line or value', () => {
  const result = parseNetscapeCookies('not-a-cookie secret-value')
  assert.equal(result.cookies.length, 0)
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].code, 'PARSE_INVALID_FIELD_COUNT')
  assert.equal(result.issues[0].snippet, '[cookie line hidden]')
  assert.equal(result.issues[0].snippet.includes('secret-value'), false)
})

test('cookie injection preserves known expiry and does not invent sameSite', () => {
  const [cookie] = toCookieParams({
    id: 'b:test',
    site: 'example.com',
    sourceFile: 'one.txt',
    cookies: [{
      domain: 'example.com',
      sourceFile: 'one.txt',
      path: '/',
      name: 'sid',
      value: 'secret-value',
      secure: true,
      httpOnly: true,
      includeSubdomains: true,
      expiresRaw: '1800000000',
      localStatus: 'NOT_EXPIRED',
      timestampMs: 1800000000000,
    }],
    cookieCount: 1,
    hasLiveCookie: true,
    earliestExpiry: '2027-01-15T08:00:00.000Z',
  })

  assert.equal(cookie.domain, '.example.com')
  assert.equal(cookie.expires, 1800000000)
  assert.equal('sameSite' in cookie, false)
})

test('generic logout text remains UNKNOWN instead of becoming VALID', () => {
  assert.equal(classifyGenericAuthEvidence(undefined, false, false, true, false).status, 'UNKNOWN')
  assert.equal(classifyGenericAuthEvidence(undefined, false, true, false, false).status, 'LOGIN_REQUIRED')
})

test('unconfigured platforms are skipped before browser validation', async () => {
  const site = `not-configured-${Date.now()}.invalid`
  const [bundle] = bundleCookies([{
    domain: site,
    sourceFile: 'allowlist-test.txt',
    path: '/',
    name: 'sid',
    value: 'redacted-test-value',
    expiresRaw: '0',
  }], Date.now())
  const job = createJob(`allowlist-${Date.now()}`, 1)

  await runValidationJob(job, [bundle], 1)

  assert.equal(job.statuses.get(bundle.id)?.status, 'NOT_TESTABLE')
  assert.equal(job.recentEvents.some((frame) => frame.kind === 'status'), false)
  assert.equal(job.recentEvents.some((frame) => frame.kind === 'step' && frame.step === 'NAVIGATE'), false)
})

test('job replay storage keeps statuses and a bounded recent event ring', () => {
  const job = createJob(`test-${Date.now()}`, 1)
  for (let i = 0; i < 100; i++) {
    emitFrame(job, {
      kind: 'step',
      id: 'bundle-1',
      site: 'example.com',
      step: 'AUTH',
      state: 'active',
      label: `step-${i}`,
    })
  }
  emitFrame(job, {
    kind: 'status',
    id: 'bundle-1',
    site: 'example.com',
    status: 'UNKNOWN',
    result: 'Authentication not proven',
    cookieCount: 1,
    earliestExpiry: null,
  })

  assert.equal(job.statuses.size, 1)
  assert.equal(job.recentEvents.length, 64)
  assert.equal(job.recentEvents.every((frame) => frame.kind === 'step'), true)
})

test('folder import streams files into bundles without returning raw file payloads', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'cookie-validator-import-'))
  await mkdir(join(rootDir, 'nested'))
  await writeFile(join(rootDir, 'nested', 'cookies.txt'), 'example.com\tFALSE\t/\tFALSE\t0\tsid\tdemo')
  const diagnostics = []
  const bundles = []
  for await (const bundle of streamFolderBundles(rootDir, 1750000000000, false, (diagnostic) => diagnostics.push(diagnostic))) {
    bundles.push(bundle)
  }
  await rm(rootDir, { recursive: true, force: true })

  assert.equal(diagnostics.length, 0)
  assert.equal(bundles.length, 1)
  assert.equal(bundles[0].cookieCount, 1)
  assert.equal(bundles[0].sourceFile, 'nested/cookies.txt')
})

test('empty folder import reports a structured diagnostic', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'cookie-validator-empty-'))
  const diagnostics = []
  for await (const _bundle of streamFolderBundles(rootDir, Date.now(), false, (diagnostic) => diagnostics.push(diagnostic))) {}
  await rm(rootDir, { recursive: true, force: true })

  assert.equal(diagnostics[0].code, 'NO_COOKIE_FILES')
  assert.equal(diagnostics[0].stage, 'file-read')
})

test('YouTube is isolated from Google and normalizes visible channel counts', () => {
  assert.equal(hasPlatformEnricher('youtube.com'), true)
  assert.equal(hasPlatformEnricher('google.com'), false)
  assert.equal(hasPlatformEnricher('accounts.google.com'), false)
  assert.equal(PLATFORMS.some((platform) => platform.name === 'Google'), false)
  assert.deepEqual(PLATFORMS.find((platform) => platform.name === 'YouTube')?.fields, [
    'channel', 'handle', 'subscribers', 'videos', 'views', 'profile',
  ])
  assert.equal(parseYouTubeCount('1.2K'), 1200)
  assert.equal(parseYouTubeCount('No subscribers'), 0)
  assert.equal(parseYouTubeCount('unknown'), null)
})

test('cookie string header parser extracts multiple cookies with escaping and sanitization', () => {
  const line = 'Cookie: session_id="abc123xyz"; theme=dark; tracking_id=tr_456; csrf=tok%20789'
  const cookies = parseCookieHeaderString(line, 'example.com', '/dashboard')

  assert.equal(cookies.length, 4)
  assert.equal(cookies[0].name, 'session_id')
  assert.equal(cookies[0].value, 'abc123xyz') // unquoted
  assert.equal(cookies[0].domain, 'example.com')
  assert.equal(cookies[0].path, '/dashboard')
  assert.equal(cookies[1].name, 'theme')
  assert.equal(cookies[1].value, 'dark')

  // CRLF injection prevention in tokens and values
  assert.equal(sanitizeCookieToken('evil\r\nName'), 'evilName')
  assert.equal(sanitizeCookieValue('evil\r\nValue'), 'evilValue')
})

test('domain normalization enforces host-only vs subdomain semantics', () => {
  // Host-only cookie: must strip leading dots so CDP matches only exact host
  assert.equal(normalizeCookieDomain('.example.com', false), 'example.com')
  assert.equal(normalizeCookieDomain('example.com', false), 'example.com')

  // Subdomain cookie: must ensure leading dot
  assert.equal(normalizeCookieDomain('example.com', true), '.example.com')
  assert.equal(normalizeCookieDomain('.example.com', true), '.example.com')

  // Port stripping
  assert.equal(normalizeCookieDomain('example.com:8443', false), 'example.com')
})

test('path normalization defaults to / and ensures leading slash', () => {
  assert.equal(normalizeCookiePath(''), '/')
  assert.equal(normalizeCookiePath('app/home'), '/app/home')
  assert.equal(normalizeCookiePath('/api/'), '/api/')
})

test('explicit verdict classification covers all required security outcomes', () => {
  // 1. Rate limited
  const r429 = classifyGenericAuthEvidence(429, false, false, false, false)
  assert.equal(r429.status, 'RATE_LIMITED')
  assert.equal(r429.verdict, 'rate_limited')

  // 2. Blocked / challenged
  const r403 = classifyGenericAuthEvidence(403, false, false, false, false)
  assert.equal(r403.status, 'BLOCKED')
  assert.equal(r403.verdict, 'blocked_or_challenged')

  const rChallenge = classifyGenericAuthEvidence(200, false, false, false, false, true)
  assert.equal(rChallenge.status, 'BLOCKED')
  assert.equal(rChallenge.verdict, 'blocked_or_challenged')

  // 3. Unauthenticated / Login required
  const rLogin = classifyGenericAuthEvidence(200, true, false, false, false)
  assert.equal(rLogin.status, 'LOGIN_REQUIRED')
  assert.equal(rLogin.verdict, 'unauthenticated')

  const rPassword = classifyGenericAuthEvidence(200, false, true, false, false)
  assert.equal(rPassword.status, 'LOGIN_REQUIRED')
  assert.equal(rPassword.verdict, 'unauthenticated')

  // 4. Expired or revoked (when all cookies were expired and login prompt is shown)
  const rExpired = classifyGenericAuthEvidence(200, true, false, false, false, false, true)
  assert.equal(rExpired.status, 'EXPIRED')
  assert.equal(rExpired.verdict, 'expired_or_revoked')

  // 5. Inconclusive (ambiguous signal or logout button without proof)
  const rLogout = classifyGenericAuthEvidence(200, false, false, true, false)
  assert.equal(rLogout.status, 'UNKNOWN')
  assert.equal(rLogout.verdict, 'inconclusive')

  const rNeutral = classifyGenericAuthEvidence(200, false, false, false, false)
  assert.equal(rNeutral.status, 'UNKNOWN')
  assert.equal(rNeutral.verdict, 'inconclusive')
})

test('assertReadableFolder blocks system roots and sensitive system paths', async () => {
  await assert.rejects(async () => {
    await assertReadableFolder('/')
  }, /Access to system root directory is denied/)

  await assert.rejects(async () => {
    await assertReadableFolder('/etc')
  }, /Access to sensitive system path/)
})

test('large batch cookie deduplication and summary stats run efficiently', async () => {
  const { buildRecords, buildSummary } = await jiti.import(`${root}/shared/utils/analyze.ts`, { default: false })
  const mockCookies = []
  const count = 10000
  const now = 1750000000000

  for (let i = 0; i < count; i++) {
    mockCookies.push({
      domain: `site${i % 50}.com`,
      sourceFile: `file_${i % 500}.txt`,
      path: '/',
      name: `cookie_${i % 200}`,
      value: `val_${i}`,
      includeSubdomains: true,
      secure: i % 2 === 0,
      httpOnly: i % 3 === 0,
      expiresRaw: String(Math.floor(now / 1000) + ((i % 2 === 0) ? 3600 : -3600)),
    })
  }

  const start = Date.now()
  const records = buildRecords(mockCookies, now)
  const elapsed = Date.now() - start

  assert.ok(records.length <= count)
  assert.ok(elapsed < 250, `Deduplication of 10,000 cookies took ${elapsed}ms; should be well under 250ms`)

  const summary = buildSummary(records, 500, 0)
  assert.equal(summary.files, 500)
  assert.equal(summary.cookies, records.length)
  assert.ok(summary.domains > 0 && summary.domains <= 50)
})

test('isDomainAllowed correctly matches target platforms and rejects unselected domains', async () => {
  const { isDomainAllowed } = await jiti.import(`${root}/shared/utils/platform-filter.ts`, { default: false })
  const allowed = ['netflix.com', 'spotify.com', 'customcrm.io']

  // Exact matches
  assert.equal(isDomainAllowed('netflix.com', allowed), true)
  assert.equal(isDomainAllowed('.netflix.com', allowed), true)

  // Subdomain matches
  assert.equal(isDomainAllowed('api.netflix.com', allowed), true)
  assert.equal(isDomainAllowed('.accounts.spotify.com', allowed), true)
  assert.equal(isDomainAllowed('auth.customcrm.io', allowed), true)

  // Unselected platforms / tracking domains rejected
  assert.equal(isDomainAllowed('google-analytics.com', allowed), false)
  assert.equal(isDomainAllowed('doubleclick.net', allowed), false)
  assert.equal(isDomainAllowed('tiktok.com', allowed), false)
  assert.equal(isDomainAllowed('randomsite.org', allowed), false)

  // Empty or null allowedDomains passes all
  assert.equal(isDomainAllowed('anysite.com', []), true)
  assert.equal(isDomainAllowed('anysite.com', null), true)
})

test('AI platforms (ChatGPT, Claude, Kimi, OpenRouter) are properly registered with matching domains', async () => {
  const { PLATFORMS } = await jiti.import(`${root}/app/data/platforms.ts`, { default: false })
  const { isDomainAllowed } = await jiti.import(`${root}/shared/utils/platform-filter.ts`, { default: false })

  const chatgpt = PLATFORMS.find((p) => p.name === 'ChatGPT')
  assert.ok(chatgpt)
  assert.equal(chatgpt.category, 'ai')
  assert.ok(chatgpt.sites.includes('chatgpt.com'))
  assert.ok(chatgpt.sites.includes('openai.com'))

  const claude = PLATFORMS.find((p) => p.name === 'Claude')
  assert.ok(claude)
  assert.equal(claude.category, 'ai')
  assert.ok(claude.sites.includes('claude.ai'))
  assert.ok(claude.sites.includes('anthropic.com'))

  const kimi = PLATFORMS.find((p) => p.name === 'Kimi')
  assert.ok(kimi)
  assert.equal(kimi.category, 'ai')
  assert.ok(kimi.sites.includes('kimi.ai'))

  const openrouter = PLATFORMS.find((p) => p.name === 'OpenRouter')
  assert.ok(openrouter)
  assert.equal(openrouter.category, 'ai')
  assert.ok(openrouter.sites.includes('openrouter.ai'))

  const aiDomains = [...chatgpt.sites, ...claude.sites, ...kimi.sites, ...openrouter.sites]

  // Test domain matching for AI platforms
  assert.equal(isDomainAllowed('chatgpt.com', aiDomains), true)
  assert.equal(isDomainAllowed('.chatgpt.com', aiDomains), true)
  assert.equal(isDomainAllowed('auth.openai.com', aiDomains), true)
  assert.equal(isDomainAllowed('claude.ai', aiDomains), true)
  assert.equal(isDomainAllowed('api.anthropic.com', aiDomains), true)
  assert.equal(isDomainAllowed('kimi.ai', aiDomains), true)
  assert.equal(isDomainAllowed('openrouter.ai', aiDomains), true)
  assert.equal(isDomainAllowed('random-tracker.com', aiDomains), false)
})

test('parseProxyUrl correctly extracts protocol, host, and authentication credentials', () => {
  // Plain HTTP proxy
  const p1 = parseProxyUrl('http://192.168.1.10:8080')
  assert.ok(p1)
  assert.equal(p1.server, 'http://192.168.1.10:8080')
  assert.equal(p1.auth, undefined)

  // Authenticated HTTP proxy
  const p2 = parseProxyUrl('http://admin:secret123@proxy.example.com:3128')
  assert.ok(p2)
  assert.equal(p2.server, 'http://proxy.example.com:3128')
  assert.equal(p2.auth?.username, 'admin')
  assert.equal(p2.auth?.password, 'secret123')

  // Authenticated SOCKS5 proxy
  const p3 = parseProxyUrl('socks5://user:pass@127.0.0.1:1080')
  assert.ok(p3)
  assert.equal(p3.server, 'socks5://127.0.0.1:1080')
  assert.equal(p3.auth?.username, 'user')
  assert.equal(p3.auth?.password, 'pass')

  // Invalid or unsupported proxies
  assert.equal(parseProxyUrl(''), null)
  assert.equal(parseProxyUrl('ftp://127.0.0.1:21'), null)
})

test('parseProxyLine and parseProxyList handle all standard formats, deduplication, and comment stripping', () => {
  // 1. Standard 4-colon format (ip:port:user:pass)
  const p1 = parseProxyLine('104.28.12.34:8080:myuser:mypass123')
  assert.ok(p1)
  assert.equal(p1.protocol, 'http')
  assert.equal(p1.host, '104.28.12.34')
  assert.equal(p1.port, 8080)
  assert.equal(p1.auth?.username, 'myuser')
  assert.equal(p1.auth?.password, 'mypass123')
  assert.equal(p1.server, 'http://104.28.12.34:8080')
  assert.equal(p1.fullUrl, 'http://myuser:mypass123@104.28.12.34:8080')

  // 2. Protocol prefix with socks5 and user:pass@host:port
  const p2 = parseProxyLine('socks5://proxyuser:proxypass@socks.example.net:1080')
  assert.ok(p2)
  assert.equal(p2.protocol, 'socks5')
  assert.equal(p2.host, 'socks.example.net')
  assert.equal(p2.port, 1080)
  assert.equal(p2.auth?.username, 'proxyuser')
  assert.equal(p2.auth?.password, 'proxypass')

  // 3. Simple bare host:port defaults to HTTP
  const p3 = parseProxyLine('192.168.1.100:3128')
  assert.ok(p3)
  assert.equal(p3.protocol, 'http')
  assert.equal(p3.host, '192.168.1.100')
  assert.equal(p3.port, 3128)
  assert.equal(p3.auth, undefined)

  // 4. Comments and invalid lines
  assert.equal(parseProxyLine('# this is a comment'), null)
  assert.equal(parseProxyLine('// this is another comment'), null)
  assert.equal(parseProxyLine('   '), null)
  assert.equal(parseProxyLine('ftp://unsupported.com:21'), null)

  // 5. parseProxyList multi-line with deduplication and comment exclusion
  const multiline = `
    # Proxy list export
    104.28.12.34:8080:myuser:mypass123
    socks5://proxyuser:proxypass@socks.example.net:1080
    // Duplicate test
    104.28.12.34:8080:myuser:mypass123
    192.168.1.100:3128
  `
  const list = parseProxyList(multiline)
  assert.equal(list.length, 3)
  assert.equal(list[0].host, '104.28.12.34')
  assert.equal(list[1].host, 'socks.example.net')
  assert.equal(list[2].host, '192.168.1.100')
})

test('DomainRateLimiter caps concurrent slots per domain and manages backoff cooldowns', async () => {
  const limiter = new DomainRateLimiter({ maxPerDomain: 2, minIntervalMs: 10, jitterMs: 0 })

  // Can acquire 2 slots for youtube.com immediately
  await limiter.acquire('youtube.com')
  await limiter.acquire('youtube.com')

  // 3rd slot must wait until one is released
  let slot3Acquired = false
  const p3 = limiter.acquire('youtube.com').then(() => {
    slot3Acquired = true
  })

  // Has not resolved yet because 2 slots are active
  assert.equal(slot3Acquired, false)

  // Releasing one slot allows the 3rd to acquire
  limiter.release('youtube.com')
  await p3
  assert.equal(slot3Acquired, true)
  limiter.release('youtube.com')

  // Test rate limit reporting and backoff
  assert.equal(limiter.isBackingOff('tiktok.com'), false)
  limiter.reportRateLimit('tiktok.com', 2)
  assert.equal(limiter.isBackingOff('tiktok.com'), true)
})

test('Recipe Catalog and Dynamic Profiles provide instant validation recipes and SQLite persistence', async () => {
  // 1. Built-in Catalog recipes match known domains and aliases
  const discordProfile = await getProfile('discord.com')
  assert.ok(discordProfile)
  assert.equal(discordProfile.hostname, 'discord.com')
  assert.equal(discordProfile.successType, 'selector')
  assert.ok(discordProfile.requiredCookies?.includes('token'))

  const githubProfile = await getProfile('github.com')
  assert.ok(githubProfile)
  assert.equal(githubProfile.hostname, 'github.com')
  assert.ok(githubProfile.requiredCookies?.includes('user_session'))

  // Alias lookup: discordapp.com matches discord.com
  const discordAlias = await getProfile('discordapp.com')
  assert.ok(discordAlias)
  assert.equal(discordAlias.hostname, 'discord.com')

  // 2. Custom profile persistence in SQLite
  const testHost = `testcustom-${Date.now()}.io`
  const customRecipe = {
    hostname: testHost,
    name: 'Test Platform',
    category: 'productivity',
    validationUrl: `https://${testHost}/dashboard`,
    successType: 'selector',
    successValue: '.user-nav-badge',
    failureUrls: ['/login', '/signin'],
    failureSelectors: ['input[type="password"]'],
    requiredCookies: ['auth_sid', 'session_id'],
    timeoutMs: 12000,
  }

  await saveCustomProfile(customRecipe)

  // Retrieve saved profile
  const savedProfile = await getProfile(testHost)
  assert.ok(savedProfile)
  assert.equal(savedProfile.hostname, testHost)
  assert.equal(savedProfile.name, 'Test Platform')
  assert.equal(savedProfile.validationUrl, `https://${testHost}/dashboard`)
  assert.equal(savedProfile.successType, 'selector')
  assert.equal(savedProfile.successValue, '.user-nav-badge')
  assert.deepEqual(savedProfile.failureUrls, ['/login', '/signin'])
  assert.deepEqual(savedProfile.requiredCookies, ['auth_sid', 'session_id'])

  // 3. listAllProfiles includes catalog items and custom profile
  const all = await listAllProfiles()
  assert.ok(all.length >= 10)
  assert.ok(all.some((r) => r.hostname === testHost))
  assert.ok(all.some((r) => r.hostname === 'discord.com'))

  // 4. Delete custom profile
  const deleted = await deleteCustomProfile(testHost)
  assert.equal(deleted, true)

  const deletedCheck = await getProfile(testHost)
  assert.equal(deletedCheck, null)
})

test('buildExportFiles creates competitor-format file paths, headers, and sorted folders', () => {
  const mockSessions = [
    {
      id: 'session-yt-1',
      site: 'youtube.com',
      platform: 'youtube',
      sourceFile: '/Users/test/Logs/Profile 1/Cookies.txt',
      rawCookiesNetscape: '.youtube.com\tTRUE\t/\tTRUE\t1790528940\tSAPISID\tabc123xyz\n.youtube.com\tTRUE\t/\tTRUE\t1790528940\tSID\tsid_value_456',
      checkedAt: '2026-08-28 07:01:10',
      metadata: {
        email: 'gvarsha892@gmail.com',
        username: 'varshagupta',
        title: 'varsha gupta',
        channelUrl: 'https://www.youtube.com/channel/UCyhulVT0BRu4ffFeM1bmsSg',
        subscribers: 170,
        videos: 36,
        views: 10184,
        twoFactor: false,
        verified: false,
        monetized: false,
        country: 'IN',
        year: 2018,
      },
    },
    {
      id: 'session-nf-1',
      site: 'netflix.com',
      platform: 'netflix',
      sourceFile: 'C:\\Users\\admin\\Downloads\\Chrome_Profile 2.txt',
      rawCookiesNetscape: '.netflix.com\tTRUE\t/\tTRUE\t1817013728\tNetflixId\tv%3D3%26ct%3D...\n.netflix.com\tTRUE\t/\tTRUE\t1817013728\tSecureNetflixId\tv%3D3...',
      checkedAt: '2026-08-28 07:01:10',
      metadata: {
        email: 'ahacker.sanony@gmail.com',
        profile: 'RAHUL HANDALA',
        plan: 'Basic',
        nextBilling: '13 August 2026',
        country: 'IN',
        payments: 0,
        extraMembers: false,
        verified: false,
      },
    },
    {
      id: 'session-kick-1',
      site: 'kick.com',
      platform: 'kick',
      sourceFile: '/Downloads/kick_cookies.txt',
      rawCookiesNetscape: '.kick.com\tTRUE\t/\tTRUE\t1815096171\tsession_token\t395003688%7C...',
      checkedAt: '2026-08-28 07:01:10',
      metadata: {
        email: 'iurizara84@gmail.com',
        username: 'crazyandi',
        followers: 0,
        verified: false,
        twoFactor: false,
        affiliate: false,
        banned: false,
        created: '2026-07-08',
      },
    },
  ]

  const exportName = '[Cookie Extract] 2026-09-05 12.00.00'
  const files = buildExportFiles(mockSessions, exportName)

  assert.ok(files.length >= 6, `Expected at least 6 files (Cookies + Sorted), got ${files.length}`)

  // Verify YouTube export files
  const ytCookiesFile = files.find(
    (f) => f.path.startsWith(`${exportName}/YouTube/Cookies/`) && f.path.includes('varshagupta'),
  )
  assert.ok(ytCookiesFile, 'YouTube Cookies file must exist')
  assert.ok(ytCookiesFile.path.includes('[10184 views]'), 'Should include view count tag')
  assert.ok(ytCookiesFile.path.includes('[170 subs]'), 'Should include subscriber count tag')
  assert.ok(ytCookiesFile.path.includes('[IN]'), 'Should include country tag')
  assert.ok(ytCookiesFile.path.includes('[2018]'), 'Should include year tag')

  // Check header contents of the YouTube file
  assert.ok(ytCookiesFile.content.includes('– Email: gvarsha892@gmail.com'))
  assert.ok(ytCookiesFile.content.includes('– Subscribers: 170'))
  assert.ok(ytCookiesFile.content.includes('– Views: 10184'))
  assert.ok(ytCookiesFile.content.includes('– Country: IN'))
  assert.ok(ytCookiesFile.content.includes('– Cookies: /Users/test/Logs/Profile 1/Cookies.txt'))
  assert.ok(ytCookiesFile.content.includes('SAPISID\tabc123xyz'), 'Must contain raw Netscape cookie content')

  // Check YouTube sorted sub-folders
  const ytSortedViews = files.find((f) => f.path.includes('/YouTube/Sorted/Views/'))
  assert.ok(ytSortedViews, 'YouTube Views sorted folder must exist')
  const ytSortedWithout2fa = files.find((f) => f.path.includes('/YouTube/Sorted/Without 2fa/'))
  assert.ok(ytSortedWithout2fa, 'YouTube Without 2fa sorted folder must exist')

  // Verify Netflix export files
  const nfCookiesFile = files.find(
    (f) => f.path.startsWith(`${exportName}/Netflix/Cookies/`) && f.path.includes('ahacker.sanony@gmail.com'),
  )
  assert.ok(nfCookiesFile, 'Netflix Cookies file must exist')
  assert.ok(nfCookiesFile.path.includes('[Basic]'), 'Should include Basic plan tag')
  assert.ok(nfCookiesFile.path.includes('[IN]'), 'Should include IN country tag')
  assert.ok(nfCookiesFile.content.includes('– Plan: Basic'))
  assert.ok(nfCookiesFile.content.includes('– Profile: RAHUL HANDALA'))
  assert.ok(nfCookiesFile.content.includes('NetflixId\tv%3D3%26ct%3D...'))

  // Check Netflix sorted folders
  const nfPlanSorted = files.find((f) => f.path.includes('/Netflix/Sorted/Basic/'))
  assert.ok(nfPlanSorted, 'Netflix Plan sorted folder must exist')
  const nfCountrySorted = files.find((f) => f.path.includes('/Netflix/Sorted/Country/IN/'))
  assert.ok(nfCountrySorted, 'Netflix Country sorted folder must exist')

  // Verify Kick export files
  const kickCookiesFile = files.find(
    (f) => f.path.startsWith(`${exportName}/Kick/Cookies/`) && f.path.includes('crazyandi'),
  )
  assert.ok(kickCookiesFile, 'Kick Cookies file must exist')
  assert.ok(kickCookiesFile.path.includes('[0 followers]'), 'Should include 0 followers tag')
  assert.ok(kickCookiesFile.content.includes('– Username: crazyandi'))
  assert.ok(kickCookiesFile.content.includes('– Followers: 0'))
  assert.ok(kickCookiesFile.content.includes('session_token\t395003688%7C...'))

  // Check Kick sorted folder
  const kickFollowersSorted = files.find((f) => f.path.includes('/Kick/Sorted/0 Followers/'))
  assert.ok(kickFollowersSorted, 'Kick 0 Followers sorted folder must exist')
})

test('database schema includes source_file, folder_name, and raw_cookies_netscape columns', async () => {
  const { getDb } = await jiti.import(`${root}/server/utils/db.ts`, { default: false })
  const db = getDb()
  const tableInfo = db.prepare('PRAGMA table_info(validated_sessions)').all()
  const columnNames = tableInfo.map((col) => col.name)

  assert.ok(columnNames.includes('source_file'), 'validated_sessions must have source_file column')
  assert.ok(columnNames.includes('folder_name'), 'validated_sessions must have folder_name column')
  assert.ok(columnNames.includes('raw_cookies_netscape'), 'validated_sessions must have raw_cookies_netscape column')
})

test('buildExportFiles correctly formats Outlook, Steam, Cursor, Grok, and Spotify files matching competitor layout', async () => {
  const { buildExportFiles } = await jiti.import(`${root}/server/utils/session-exporter.ts`, { default: false })

  const mockSessions = [
    {
      id: 'sess-ms-1',
      site: 'live.com',
      platform: 'microsoft',
      sourceFile: 'C:\\Cookies\\Outlook.txt',
      rawCookiesNetscape: '.login.live.com\tTRUE\t/\tTRUE\t1819258503\tJSHP\t3$test@outlook.com$Nguyen$Nga\n',
      checkedAt: '2026-09-05 15.52.06',
      metadata: {
        name: 'Nga Nguyen',
        email: 'test@outlook.com',
        inbox: 107,
        unread: 77,
        country: 'VN',
      },
    },
    {
      id: 'sess-steam-1',
      site: 'steampowered.com',
      platform: 'steam',
      sourceFile: 'C:\\Cookies\\Steam.txt',
      rawCookiesNetscape: '.steampowered.com\tTRUE\t/\tTRUE\t1819258503\tsteamLoginSecure\t76561198279457004%7C%7Ctoken\n',
      checkedAt: '2026-09-05 15.52.06',
      metadata: {
        steamId: '76561198279457004',
        accountName: 'monna29',
        balance: '0.33 USD',
        level: 7,
        games: 15,
        friends: 178,
        points: 53,
        inventory: '$14.29',
        steamGuard: 'Mobile',
      },
    },
    {
      id: 'sess-cursor-1',
      site: 'cursor.com',
      platform: 'cursor',
      sourceFile: 'C:\\Cookies\\Cursor.txt',
      rawCookiesNetscape: 'cursor.com\tFALSE\t/\tTRUE\t1791745068\tWorkosCursorSessionToken\ttoken\n',
      checkedAt: '2026-09-05 15.52.06',
      metadata: {
        email: 'developer@gmail.com',
        plan: 'free',
        expires: '2026-09-14',
      },
    },
    {
      id: 'sess-grok-1',
      site: 'x.ai',
      platform: 'grok',
      sourceFile: 'C:\\Cookies\\Grok.txt',
      rawCookiesNetscape: '.x.ai\tTRUE\t/\tFALSE\t1793766735\tsso\ttoken\n',
      checkedAt: '2026-09-05 15.52.06',
      metadata: {
        email: 'user@grok.com',
        plan: 'Free',
      },
    },
    {
      id: 'sess-sp-1',
      site: 'spotify.com',
      platform: 'spotify',
      sourceFile: 'C:\\Cookies\\Spotify.txt',
      rawCookiesNetscape: '.spotify.com\tTRUE\t/\tTRUE\t1815323814\tsp_dc\ttoken\n',
      checkedAt: '2026-09-05 15.52.06',
      metadata: {
        plan: 'Spotify Free',
        country: 'BR',
      },
    },
  ]

  const exportName = '[Test Run] 2026-09-05 15.52.06'
  const files = buildExportFiles(mockSessions, exportName)

  // Verify Outlook
  const outlookFile = files.find((f) => f.path.startsWith(`${exportName}/Outlook/Cookies/`))
  assert.ok(outlookFile, 'Outlook file must exist in Outlook folder')
  assert.ok(outlookFile.path.includes('[107 inbox]'), 'Must include inbox count tag')
  assert.ok(outlookFile.path.includes('[VN]'), 'Must include country tag')
  assert.ok(outlookFile.path.includes('[test@outlook.com]'), 'Must include email in filename')
  assert.ok(outlookFile.content.includes('– Inbox: 107 (77 unread)'), 'Must include inbox header')

  // Verify Steam
  const steamFile = files.find((f) => f.path.startsWith(`${exportName}/Steam/Cookies/`))
  assert.ok(steamFile, 'Steam file must exist in Steam folder')
  assert.ok(steamFile.path.includes('[$14.29]'), 'Must include inventory tag')
  assert.ok(steamFile.path.includes('[7 Level]'), 'Must include Level tag')
  assert.ok(steamFile.path.includes('[15 Games]'), 'Must include Games tag')
  assert.ok(steamFile.path.includes('[76561198279457004]'), 'Must include SteamID64 in filename')
  assert.ok(steamFile.content.includes('– Steam Guard: Mobile'), 'Must include Steam Guard')
  assert.ok(steamFile.content.includes('Inventory: $14.29'), 'Must include Inventory section')

  // Verify Cursor
  const cursorFile = files.find((f) => f.path.startsWith(`${exportName}/Cursor/Cookies/`))
  assert.ok(cursorFile, 'Cursor file must exist')
  assert.ok(cursorFile.path.includes('[free]'), 'Must include free plan tag')
  assert.ok(cursorFile.path.includes('[2026-09-14]'), 'Must include expires tag')
  assert.ok(cursorFile.path.includes('[developer@gmail.com]'), 'Must include email in filename')

  // Verify Grok
  const grokFile = files.find((f) => f.path.startsWith(`${exportName}/Grok/Cookies/`))
  assert.ok(grokFile, 'Grok file must exist in Grok folder')
  assert.ok(grokFile.path.includes('[Free]'), 'Must include Free plan tag')
  assert.ok(grokFile.path.includes('[user@grok.com]'), 'Must include email')

  // Verify Spotify without username
  const spFile = files.find((f) => f.path.startsWith(`${exportName}/Spotify/Cookies/`))
  assert.ok(spFile, 'Spotify file must exist')
  assert.ok(spFile.path.includes('[Spotify Free] [BR] [].txt'), 'Must format empty username as [] matching competitor')
})

test('buildExportFiles correctly formats Trustpilot, Loaded, Booking, and miHoYo matching competitor standards', () => {
  const sessions = [
    {
      id: 'tp-1',
      site: 'trustpilot.com',
      platform: 'trustpilot',
      sourceFile: 'C:\\Cookies\\TP.txt',
      rawCookiesNetscape: '.trustpilot.com\tTRUE\t/\tFALSE\t1791189792\tjwt\ttoken\n',
      checkedAt: '2026-09-06 09.00.00',
      metadata: { name: 'Filipe', email: 'filipe@gmail.com', reviews: 0, country: 'GB' },
    },
    {
      id: 'ld-1',
      site: 'loaded.com',
      platform: 'loaded',
      sourceFile: 'C:\\Cookies\\Loaded.txt',
      rawCookiesNetscape: '.loaded.com\tTRUE\t/\tFALSE\t1791189792\tuser_hash\thash\n',
      checkedAt: '2026-09-06 09.00.00',
      metadata: { email: 'filipebarral2005@gmail.com', name: 'Filipe Pereira' },
    },
    {
      id: 'bk-1',
      site: 'booking.com',
      platform: 'booking',
      sourceFile: 'C:\\Cookies\\Booking.txt',
      rawCookiesNetscape: '.booking.com\tTRUE\t/\tFALSE\t1791189792\tbkng_sso_session\tsess\n',
      checkedAt: '2026-09-06 09.00.00',
      metadata: { email: 'santiago003199@gmail.com', geniusLevel: 1, payments: 0, currency: 'EUR' },
    },
    {
      id: 'hy-1',
      site: 'hoyolab.com',
      platform: 'hoyolab',
      sourceFile: 'C:\\Cookies\\miHoYo.txt',
      rawCookiesNetscape: '.hoyolab.com\tTRUE\t/\tFALSE\t1791189792\tltuid_v2\t87591408\n',
      checkedAt: '2026-09-06 09.00.00',
      metadata: { accountId: 87591408, games: 1 },
    },
  ]

  const exportName = '[Test Run] 2026-09-06 09.00.00'
  const files = buildExportFiles(sessions, exportName)

  const tpFile = files.find((f) => f.path.startsWith(`${exportName}/Trustpilot/Cookies/`))
  assert.ok(tpFile, 'Trustpilot file must exist')
  assert.ok(tpFile.path.includes('[0 reviews] [GB] [filipe@gmail.com].txt'))

  const ldFile = files.find((f) => f.path.startsWith(`${exportName}/Loaded/Cookies/`))
  assert.ok(ldFile, 'Loaded file must exist')
  assert.ok(ldFile.path.includes('[filipebarral2005@gmail.com].txt'))

  const bkFile = files.find((f) => f.path.startsWith(`${exportName}/Booking/Cookies/`))
  assert.ok(bkFile, 'Booking file must exist')
  assert.ok(bkFile.path.includes('[1 level] [0 payments] [EUR] [santiago003199@gmail.com].txt'))

  const hyFile = files.find((f) => f.path.startsWith(`${exportName}/miHoYo/Cookies/`))
  assert.ok(hyFile, 'miHoYo file must exist in miHoYo folder')
  assert.ok(hyFile.path.includes('[1 games] [87591408].txt'))
})

test('bundleCookies creates companion bundles for cross-domain services and exporter formats Twitter Ads & ChatGPT', async () => {
  const inputs = [
    {
      domain: '.login.live.com',
      name: '__Host-MSAAUTHP',
      value: 'auth_token_xyz',
      sourceFile: 'C:\\Cookies\\Edge.txt',
    },
    {
      domain: '.x.com',
      name: 'auth_token',
      value: 'tw_token_123',
      sourceFile: 'C:\\Cookies\\Chrome.txt',
    },
  ]

  const bundles = bundleCookies(inputs)
  assert.ok(bundles.some((b) => b.site === 'live.com'))
  assert.ok(bundles.some((b) => b.site === 'minecraft.net'), 'Must generate companion bundle for minecraft.net')
  assert.ok(bundles.some((b) => b.site === 'x.com'))
  assert.ok(bundles.some((b) => b.site === 'ads.x.com'), 'Must generate companion bundle for ads.x.com')

  const sessions = [
    {
      id: 'gpt-1',
      site: 'chatgpt.com',
      platform: 'chatgpt',
      sourceFile: 'C:\\Cookies\\Chrome.txt',
      rawCookiesNetscape: '.chatgpt.com\tTRUE\t/\tTRUE\t1791189792\tsession\tabc\n',
      checkedAt: '2026-09-06 09.00.00',
      metadata: { email: 'monumanish2508@gmail.com', plan: 'free', twoFactor: false },
    },
    {
      id: 'twads-1',
      site: 'ads.x.com',
      platform: 'twitterads',
      sourceFile: 'C:\\Cookies\\Chrome.txt',
      rawCookiesNetscape: '.x.com\tTRUE\t/\tTRUE\t1791189792\tauth_token\t123\n',
      checkedAt: '2026-09-06 09.00.00',
      metadata: { id: '18ce55x6lhr', name: 'Dharsan S', country: '', cc: 0, campaigns: 0, balance: '0.00 ' },
    },
  ]

  const exportName = '[Test Run] 2026-09-06 09.00.00'
  const files = buildExportFiles(sessions, exportName)

  const gptFile = files.find((f) => f.path.startsWith(`${exportName}/ChatGPT/Cookies/`))
  assert.ok(gptFile, 'ChatGPT file must exist')
  assert.ok(gptFile.path.includes('[free] [2fa false] [monumanish2508@gmail.com].txt'), 'ChatGPT filename must include [free] [2fa false] [email].txt')

  const gptSorted = files.find((f) => f.path.startsWith(`${exportName}/ChatGPT/Sorted/Without 2fa/`))
  assert.ok(gptSorted, 'ChatGPT must have Without 2fa sorted folder')

  const twAdsFile = files.find((f) => f.path.startsWith(`${exportName}/Twitter Ads/Cookies/`))
  assert.ok(twAdsFile, 'Twitter Ads file must exist')
  assert.ok(twAdsFile.path.includes('[0.00] [0 cc] [0 campaigns] [] [18ce55x6lhr].txt'), 'Twitter Ads filename must match Simple Checker')
})

test('multi-format parser accurately processes JSON cookie arrays, Playwright storageState, and NDJSON', () => {
  // 1. Cookie-Editor / EditThisCookie JSON Array
  const jsonText = JSON.stringify([
    {
      name: 'auth_token',
      value: 'token_val_123',
      domain: '.kick.com',
      path: '/',
      expirationDate: 1789181013.456,
      hostOnly: false,
      httpOnly: true,
      secure: true,
      session: false,
    },
    {
      name: 'guest_id',
      value: 'v1%3A123',
      domain: 'kick.com',
      path: '/api',
      hostOnly: true,
      httpOnly: false,
      secure: false,
      session: true,
    },
  ])

  const res = parseNetscapeCookies(jsonText, 'cookies.json')
  assert.equal(res.cookies.length, 2)
  assert.equal(res.issues.length, 0)
  assert.equal(res.cookies[0].name, 'auth_token')
  assert.equal(res.cookies[0].value, 'token_val_123')
  assert.equal(res.cookies[0].domain, '.kick.com')
  assert.equal(res.cookies[0].includeSubdomains, true)
  assert.equal(res.cookies[0].httpOnly, true)
  assert.equal(res.cookies[0].expiresRaw, '1789181013.456')

  // Host-only cookie
  assert.equal(res.cookies[1].name, 'guest_id')
  assert.equal(res.cookies[1].domain, 'kick.com')
  assert.equal(res.cookies[1].includeSubdomains, false)
  assert.equal(res.cookies[1].expiresRaw, '0')

  // 2. Playwright / Puppeteer storage state format: { cookies: [...] }
  const pwText = JSON.stringify({
    cookies: [
      {
        name: 'session_pw',
        value: 'pw_secret',
        domain: '.twitter.com',
        path: '/',
        expires: 1800000000,
        httpOnly: true,
        secure: true,
      },
    ],
  })
  const pwRes = parseNetscapeCookies(pwText, 'storageState.json')
  assert.equal(pwRes.cookies.length, 1)
  assert.equal(pwRes.cookies[0].name, 'session_pw')
  assert.equal(pwRes.cookies[0].value, 'pw_secret')

  // 3. NDJSON (newline-delimited JSON)
  const ndjsonText = '{"name":"sid1","value":"val1","domain":".example.com"}\n{"name":"sid2","value":"val2","domain":".example.com"}'
  const ndRes = parseNetscapeCookies(ndjsonText, 'ndjson.txt')
  assert.equal(ndRes.cookies.length, 2)
  assert.equal(ndRes.cookies[0].name, 'sid1')
  assert.equal(ndRes.cookies[1].name, 'sid2')
})

test('multi-format parser accurately processes RFC 6265 Set-Cookie and single Cookie headers', () => {
  // 1. Set-Cookie response header
  const setCookie = 'Set-Cookie: session_id=xyz789; Domain=.kick.com; Path=/channel; Expires=Wed, 21 Oct 2026 07:28:00 GMT; Secure; HttpOnly; SameSite=Lax'
  const scParsed = parseSetCookieHeader(setCookie)
  assert.ok(scParsed)
  assert.equal(scParsed.name, 'session_id')
  assert.equal(scParsed.value, 'xyz789')
  assert.equal(scParsed.domain, '.kick.com')
  assert.equal(scParsed.path, '/channel')
  assert.equal(scParsed.secure, true)
  assert.equal(scParsed.httpOnly, true)
  assert.equal(scParsed.expiresRaw, 'Wed, 21 Oct 2026 07:28:00 GMT')

  // Set-Cookie through line parser
  const lineParsed = parseNetscapeCookies(setCookie, 'headers.txt')
  assert.equal(lineParsed.cookies.length, 1)
  assert.equal(lineParsed.cookies[0].name, 'session_id')

  // 2. Single Cookie header (e.g. Cookie: auth=xyz without trailing semicolons)
  const singleCookie = 'Cookie: auth_single=secret_single_val'
  const singleParsed = parseNetscapeCookies(singleCookie, 'req.txt')
  assert.equal(singleParsed.cookies.length, 1)
  assert.equal(singleParsed.cookies[0].name, 'auth_single')
  assert.equal(singleParsed.cookies[0].value, 'secret_single_val')
})

test('multi-format parser accurately processes Netscape space-separated lines and drops box/checker noise', () => {
  // 1. Valid space-separated Netscape line
  const spaceLine = '.kick.com TRUE / TRUE 1789181013 session_token token123'
  const spaceParsed = parseNetscapeCookies(spaceLine, 'space.txt')
  assert.equal(spaceParsed.cookies.length, 1)
  assert.equal(spaceParsed.cookies[0].name, 'session_token')
  assert.equal(spaceParsed.cookies[0].value, 'token123')
  assert.equal(spaceParsed.cookies[0].domain, '.kick.com')
  assert.equal(spaceParsed.cookies[0].secure, true)

  // 2. Mixed checker table noise, bot banners, and actual cookies
  const mixedFile = [
    'Simple Checker',
    'https://t.me/simplechecker_bot',
    '– Account ID: 491299965',
    '– Email: user@example.com',
    '[Socials]',
    '┌───────────────┬────────┬───────┐',
    '│   CHARACTER   │ RARITY │ LEVEL │',
    '├───────────────┼────────┼───────┤',
    '│ Trailblazer   │ *****  │ 80    │',
    '│ Himeko • Nova │ *****  │ 80    │',
    '└───────────────┴────────┴───────┘',
    '– Payments: 2 | MasterCard (active) | Visa (active)',
    '1. 2026-06-05 16:01:41 | 0.00 USD ($0.00) | Gift: true | Claimed: true',
    '.hoyolab.com\tTRUE\t/\tFALSE\t1814197336\taccount_id_v2\t491299965',
    '#HttpOnly_.hoyolab.com\tTRUE\t/\tTRUE\t1814197336\ttoken_v2\tsecret_val',
  ].join('\n')

  const mixedRes = parseNetscapeCookies(mixedFile, 'mixed.txt')
  // Must NOT create fake cookies for box chars or checker metadata!
  assert.equal(mixedRes.cookies.length, 2)
  assert.equal(mixedRes.cookies[0].name, 'account_id_v2')
  assert.equal(mixedRes.cookies[0].value, '491299965')
  assert.equal(mixedRes.cookies[1].name, 'token_v2')
  assert.equal(mixedRes.cookies[1].httpOnly, true)
  assert.equal(mixedRes.issues.length, 0)

  // 3. UTF-8 BOM stripping
  const bomText = '\uFEFF.kick.com\tTRUE\t/\tFALSE\t1789181013\tbom_cookie\tbom_val'
  const bomRes = parseNetscapeCookies(bomText, 'bom.txt')
  assert.equal(bomRes.cookies.length, 1)
  assert.equal(bomRes.cookies[0].domain, '.kick.com')
  assert.equal(bomRes.cookies[0].domain.charCodeAt(0) !== 0xFEFF, true)
})

test('expiration normalizer accurately handles float seconds, -1 session, and HTTP date formats', async () => {
  const { normalizeExpiration } = await jiti.import(`${root}/shared/utils/timestamp.ts`, { default: false })

  // Float seconds from Cookie-Editor / EditThisCookie (future timestamp: 1900000000.456)
  const expFloat = normalizeExpiration('1900000000.456')
  assert.equal(expFloat.unit, 'seconds')
  assert.equal(expFloat.status, 'expires')
  assert.equal(expFloat.timestampMs, 1900000000456)

  // -1 session cookie marker
  const expNeg = normalizeExpiration('-1')
  assert.equal(expNeg.status, 'session')

  // HTTP Date string
  const expDate = normalizeExpiration('Wed, 21 Oct 2026 07:28:00 GMT')
  assert.equal(expDate.unit, 'milliseconds')
  assert.equal(expDate.status, 'expires')
  assert.ok(expDate.timestampMs && expDate.timestampMs > 0)
})

test('tryFastHttpValidation handles unsupported domains with graceful browser fallback', async () => {
  const { tryFastHttpValidation } = await jiti.import(`${root}/server/utils/fast-validator.ts`, { default: false })

  const mockBundle = {
    id: 'test-bundle-1',
    site: 'unsupported-custom-domain.xyz',
    cookieCount: 1,
    earliestExpiry: null,
    hasLiveCookie: true,
    cookies: [
      {
        domain: '.unsupported-custom-domain.xyz',
        name: 'test_token',
        value: '12345',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
        expires: 2000000000,
      },
    ],
  }

  const result = await tryFastHttpValidation(mockBundle)
  assert.equal(result.handled, false)
  assert.equal(result.reason, 'unsupported')
})

test('buildBrowserHeaders generates accurate Chrome client hints and scopes cookies', async () => {
  const { buildBrowserHeaders } = await jiti.import(`${root}/server/utils/fast-validator.ts`, { default: false })

  const mockBundle = {
    id: 'test-bundle-steam',
    site: 'steampowered.com',
    cookieCount: 3,
    earliestExpiry: null,
    hasLiveCookie: true,
    cookies: [
      { domain: '.steamcommunity.com', name: 'steamLoginSecure', value: 'steam123', path: '/' },
      { domain: '.steampowered.com', name: 'sessionid', value: 'sess456', path: '/' },
      { domain: '.unrelated.com', name: 'tracking', value: 'bad', path: '/' },
      { domain: '.steampowered.com', name: 'csrftoken', value: 'csrf789', path: '/' },
    ],
  }

  const headers = buildBrowserHeaders(mockBundle, 'store.steampowered.com')

  assert.equal(headers['User-Agent'].includes('Chrome/'), true)
  assert.equal(headers['Sec-Ch-Ua-Platform'], '"Windows"')
  assert.equal(headers['Sec-Fetch-Site'], 'same-origin')
  assert.equal(headers['X-CSRFToken'], 'csrf789')

  // Verifies Steam cross-domain scoping: steamcommunity + steampowered cookies included, unrelated excluded
  assert.ok(headers.Cookie.includes('steamLoginSecure=steam123'))
  assert.ok(headers.Cookie.includes('sessionid=sess456'))
  assert.ok(!headers.Cookie.includes('tracking=bad'))
})

test('isBotChallenge distinguishes WAF/Cloudflare blocks from valid JSON API 403s', async () => {
  const { isBotChallenge } = await jiti.import(`${root}/server/utils/fast-validator.ts`, { default: false })

  // 1. Cloudflare HTML bot challenge
  const cfHeaders = new Headers({ 'content-type': 'text/html', 'cf-ray': '123456-AMS' })
  assert.equal(isBotChallenge(403, '<html>Just a moment...</html>', cfHeaders), true)

  // 2. Turnstile challenge text
  const challengeHeaders = new Headers({ 'content-type': 'text/html' })
  assert.equal(isBotChallenge(200, 'Verify you are human to continue', challengeHeaders), true)

  // 3. Normal API 403 (JSON response) - should NOT trigger bot challenge
  const apiHeaders = new Headers({ 'content-type': 'application/json' })
  assert.equal(isBotChallenge(403, '{"error":"Forbidden","message":"Invalid token"}', apiHeaders), false)
})

test('TikTok export formats followers, following, likes, and videos according to competitor specifications', () => {
  const mockTikTokSession = {
    id: 'b:tiktok-test',
    site: 'tiktok.com',
    platform: 'tiktok',
    status: 'VALID',
    sourceFile: '/Logs/TikTok/cookies.txt',
    rawCookiesNetscape: '.tiktok.com\tTRUE\t/\tTRUE\t1790000000\tsessionid\tsess12345\n',
    metadata: {
      username: 'creator_pro',
      nickname: 'Creator Pro',
      followers: 45200,
      following: 380,
      likes: 120000,
      videos: 85,
      coins: 250,
      balance: '$12.50',
      country: 'US',
      year: 2021,
    },
  }

  const exportName = '[Cookie Extract] 2026-09-15 12.00.00'
  const files = buildExportFiles([mockTikTokSession], exportName)

  const tiktokFile = files.find((f) => f.path.startsWith(`${exportName}/TikTok/Cookies/`) && f.path.includes('creator_pro'))
  assert.ok(tiktokFile, 'TikTok Cookies file must exist')
  assert.ok(tiktokFile.path.includes('[45200 followers]'), 'Path must include follower tag')
  assert.ok(tiktokFile.path.includes('[380 following]'), 'Path must include following tag')
  assert.ok(tiktokFile.path.includes('[120000 likes]'), 'Path must include likes tag')
  assert.ok(tiktokFile.path.includes('[85 videos]'), 'Path must include videos tag')
  assert.ok(tiktokFile.path.includes('[US]'), 'Path must include country tag')

  // Header verification
  assert.ok(tiktokFile.content.includes('– Followers: 45200'))
  assert.ok(tiktokFile.content.includes('– Following: 380'))
  assert.ok(tiktokFile.content.includes('– Likes: 120000'))
  assert.ok(tiktokFile.content.includes('– Videos: 85'))
  assert.ok(tiktokFile.content.includes('– Balance: $12.50'))
  assert.ok(tiktokFile.content.includes('– Country: US'))
  assert.ok(tiktokFile.content.includes('sessionid\tsess12345'))
})

test('all platforms have dedicated enrichers and supported status in platforms list', () => {
  const checkDomains = [
    'discord.com',
    'roblox.com',
    'perplexity.ai',
    'openrouter.ai',
    'deepseek.com',
    'kimi.ai',
    'instagram.com',
    'tiktok.com',
    'gog.com',
    'login.gog.com',
    'airbnb.com',
    'tradingview.com',
  ]
  for (const domain of checkDomains) {
    assert.equal(hasPlatformEnricher(domain), true, `Domain ${domain} must have a dedicated enricher`)
  }

  const discord = PLATFORMS.find((p) => p.name === 'Discord')
  assert.equal(discord?.supported, true)
  assert.ok(discord?.fields.includes('nitro'))

  const roblox = PLATFORMS.find((p) => p.name === 'Roblox')
  assert.equal(roblox?.supported, true)
  assert.ok(roblox?.fields.includes('robux'))

  const airbnb = PLATFORMS.find((p) => p.name === 'Airbnb')
  assert.equal(airbnb?.supported, true)
  assert.ok(airbnb?.fields.includes('isHost'))

  const tv = PLATFORMS.find((p) => p.name === 'TradingView')
  assert.equal(tv?.supported, true)
  assert.ok(tv?.fields.includes('plan'))
})

test('Discord, Roblox, and AI platform sessions export with accurate tags, headers, and sorted folders', () => {
  const mockSessions = [
    {
      id: 'sess-discord-1',
      site: 'discord.com',
      platform: 'discord',
      sourceFile: 'discord_cookies.txt',
      rawCookiesNetscape: '.discord.com\tTRUE\t/\tTRUE\t0\ttoken\tdiscord_tok',
      checkedAt: '2026-09-16T12:00:00.000Z',
      metadata: {
        username: 'WumpusGamer',
        email: 'wumpus@discord.gg',
        phone: '+15551234567',
        nitro: 'Nitro',
        twoFactor: true,
        verified: true,
      },
    },
    {
      id: 'sess-roblox-1',
      site: 'roblox.com',
      platform: 'roblox',
      sourceFile: 'roblox_cookies.txt',
      rawCookiesNetscape: '.roblox.com\tTRUE\t/\tTRUE\t0\t.ROBLOSECURITY\tsec_val',
      checkedAt: '2026-09-16T12:00:00.000Z',
      metadata: {
        username: 'RobloxBuilder',
        userId: '12345678',
        robux: 15400,
        friends: 142,
        premium: true,
      },
    },
    {
      id: 'sess-openrouter-1',
      site: 'openrouter.ai',
      platform: 'openrouter',
      sourceFile: 'openrouter_cookies.txt',
      rawCookiesNetscape: '.openrouter.ai\tTRUE\t/\tTRUE\t0\tsb-auth\ttok',
      checkedAt: '2026-09-16T12:00:00.000Z',
      metadata: {
        username: 'ai_engineer',
        email: 'dev@ai.com',
        credits: '$45.80',
        usage: '$120.50',
      },
    },
  ]

  const exportName = '[Cookie Extract] 2026-09-16 12.00.00'
  const files = buildExportFiles(mockSessions, exportName)

  // Discord verification
  const discordFile = files.find((f) => f.path.startsWith(`${exportName}/Discord/Cookies/`))
  assert.ok(discordFile, 'Discord cookie file must exist')
  assert.ok(discordFile.path.includes('[Nitro]'), 'Discord path should include Nitro tag')
  assert.ok(discordFile.path.includes('[phone]'), 'Discord path should include phone tag')
  assert.ok(discordFile.content.includes('– Username: WumpusGamer'))
  assert.ok(discordFile.content.includes('– Nitro: Nitro'))
  assert.ok(discordFile.content.includes('– 2FA: true'))

  const discordSorted = files.find((f) => f.path.startsWith(`${exportName}/Discord/Sorted/Nitro/`))
  assert.ok(discordSorted, 'Discord session must be sorted into Sorted/Nitro/')

  // Roblox verification
  const robloxFile = files.find((f) => f.path.startsWith(`${exportName}/Roblox/Cookies/`))
  assert.ok(robloxFile, 'Roblox cookie file must exist')
  assert.ok(robloxFile.path.includes('[15400 robux]'))
  assert.ok(robloxFile.path.includes('[premium true]'))
  assert.ok(robloxFile.content.includes('– Robux: 15400'))
  assert.ok(robloxFile.content.includes('– Premium: true'))

  const robloxSorted = files.find((f) => f.path.startsWith(`${exportName}/Roblox/Sorted/With Robux/`))
  assert.ok(robloxSorted, 'Roblox session must be sorted into Sorted/With Robux/')

  // OpenRouter verification
  const orFile = files.find((f) => f.path.startsWith(`${exportName}/OpenRouter/Cookies/`))
  assert.ok(orFile, 'OpenRouter cookie file must exist')
  assert.ok(orFile.path.includes('[$45.80]'))
  assert.ok(orFile.content.includes('– Credits: $45.80'))
  assert.ok(orFile.content.includes('– Usage: $120.50'))
})

test('bundleCookies extracts folderName from sourceFile and groups sessions accurately', async () => {
  const { bundleCookies } = await jiti.import(`${root}/shared/utils/bundle.ts`, { default: false })

  const cookiesWithFolder = [
    {
      domain: '.tiktok.com',
      name: 'sessionid',
      value: 'tok123',
      sourceFile: 'Batch_Folder_2026/Profiles/Chrome/cookies.txt',
    },
    {
      domain: '.chatgpt.com',
      name: '__Secure-next-auth.session-token',
      value: 'gpt123',
      sourceFile: 'Another_Folder_Run/Cookies/gpt.txt',
    },
    {
      domain: '.reddit.com',
      name: 'reddit_session',
      value: 'red123',
      sourceFile: 'single_file.txt',
    },
  ]

  const bundles = bundleCookies(cookiesWithFolder)
  const tiktokBundle = bundles.find((b) => b.site === 'tiktok.com')
  const gptBundle = bundles.find((b) => b.site === 'chatgpt.com')
  const redditBundle = bundles.find((b) => b.site === 'reddit.com')

  assert.ok(tiktokBundle, 'TikTok bundle must exist')
  assert.equal(tiktokBundle.folderName, 'Batch_Folder_2026', 'Folder name should be extracted from sourceFile')

  assert.ok(gptBundle, 'ChatGPT bundle must exist')
  assert.equal(gptBundle.folderName, 'Another_Folder_Run', 'Folder name should be extracted from sourceFile')

  assert.ok(redditBundle, 'Reddit bundle must exist')
  assert.equal(redditBundle.folderName, undefined, 'Single file without directory should have undefined folderName')
})

test('database handles single and batch session deletion with cascading cookie deletion', async () => {
  const { getDb } = await jiti.import(`${root}/server/utils/db.ts`, { default: false })
  const db = getDb()

  const id1 = 'test-del-sess-1'
  const id2 = 'test-del-sess-2'
  const cookieId1 = 'test-del-cook-1'
  const cookieId2 = 'test-del-cook-2'

  // Insert test sessions
  db.prepare(`
    INSERT OR REPLACE INTO validated_sessions (id, site, platform, validation_url, checked_at, folder_name)
    VALUES (?, 'test.com', 'test', 'https://test.com', CURRENT_TIMESTAMP, 'Del_Test_Folder')
  `).run(id1)

  db.prepare(`
    INSERT OR REPLACE INTO validated_sessions (id, site, platform, validation_url, checked_at, folder_name)
    VALUES (?, 'test.com', 'test', 'https://test.com', CURRENT_TIMESTAMP, 'Del_Test_Folder')
  `).run(id2)

  // Insert test cookies
  db.prepare(`
    INSERT OR REPLACE INTO validated_session_cookies (session_id, name, domain, path, local_status)
    VALUES (?, 'cookie1', '.test.com', '/', 'NOT_EXPIRED')
  `).run(id1)

  db.prepare(`
    INSERT OR REPLACE INTO validated_session_cookies (session_id, name, domain, path, local_status)
    VALUES (?, 'cookie2', '.test.com', '/', 'NOT_EXPIRED')
  `).run(id2)

  // Verify inserted
  const sessBefore = db.prepare('SELECT id FROM validated_sessions WHERE id IN (?, ?)').all(id1, id2)
  assert.equal(sessBefore.length, 2, 'Two test sessions should be inserted')

  // Batch delete transaction (simulating /api/sessions DELETE)
  const deleteStmt = db.prepare('DELETE FROM validated_sessions WHERE id = ?')
  const deleteMany = db.transaction((idList) => {
    for (const id of idList) deleteStmt.run(id)
  })
  deleteMany([id1, id2])

  // Verify sessions deleted
  const sessAfter = db.prepare('SELECT id FROM validated_sessions WHERE id IN (?, ?)').all(id1, id2)
  assert.equal(sessAfter.length, 0, 'Sessions should be deleted')

  // Verify cookies cascade deleted
  const cookAfter = db.prepare('SELECT id FROM validated_session_cookies WHERE session_id IN (?, ?)').all(id1, id2)
  assert.equal(cookAfter.length, 0, 'Validated cookies must be cascade deleted')
})

test('Airbnb and TradingView sessions export with accurate tags, headers, and sorted folders', () => {
  const mockSessions = [
    {
      id: 'sess-airbnb-1',
      site: 'airbnb.com',
      platform: 'airbnb',
      sourceFile: 'airbnb_cookies.txt',
      rawCookiesNetscape: '.airbnb.com\tTRUE\t/\tTRUE\t0\t_airbed_session_id\tairbnb_session_token',
      checkedAt: '2026-09-19T12:00:00.000Z',
      metadata: {
        username: 'alice_host',
        name: 'Alice Wonder',
        email: 'alice@example.com',
        phone: '+15559876543',
        country: 'US',
        isHost: true,
        superhost: true,
      },
    },
    {
      id: 'sess-tv-1',
      site: 'tradingview.com',
      platform: 'tradingview',
      sourceFile: 'tv_cookies.txt',
      rawCookiesNetscape: '.tradingview.com\tTRUE\t/\tTRUE\t0\tsessionid\ttv_session_id',
      checkedAt: '2026-09-19T12:00:00.000Z',
      metadata: {
        username: 'pro_trader',
        email: 'trader@example.com',
        plan: 'Pro+',
        isPro: true,
        reputation: 1540,
        followers: 420,
        country: 'US',
      },
    },
  ]

  const files = buildExportFiles(mockSessions, 'competitor')

  // Check Airbnb file
  const airbnbFile = files.find((f) => f.path.includes('/Airbnb/Cookies/') && f.path.includes('alice@example.com'))
  assert.ok(airbnbFile, 'Airbnb export file must exist')
  assert.ok(airbnbFile.path.includes('[host]'), 'Airbnb file path must contain [host] tag')
  assert.ok(airbnbFile.path.includes('[superhost]'), 'Airbnb file path must contain [superhost] tag')
  assert.ok(airbnbFile.content.includes('– Name: Alice Wonder'))
  assert.ok(airbnbFile.content.includes('– Host: true'))
  assert.ok(airbnbFile.content.includes('– Superhost: true'))

  // Check Airbnb sorted folder
  const airbnbSuperhostSorted = files.find((f) => f.path.includes('/Airbnb/Sorted/Superhosts/'))
  assert.ok(airbnbSuperhostSorted, 'Airbnb Superhosts sorted folder must exist')

  // Check TradingView file
  const tvFile = files.find((f) => f.path.includes('/TradingView/Cookies/') && f.path.includes('pro_trader'))
  assert.ok(tvFile, 'TradingView export file must exist')
  assert.ok(tvFile.path.includes('[pro+]') || tvFile.path.includes('[pro]'), 'TradingView file path must contain plan tag')
  assert.ok(tvFile.path.includes('[1540 rep]'), 'TradingView file path must contain rep tag')
  assert.ok(tvFile.content.includes('– Username: pro_trader'))
  assert.ok(tvFile.content.includes('– Plan: Pro+'))

  // Check TradingView sorted folder
  const tvPlanSorted = files.find((f) => f.path.includes('/TradingView/Sorted/Pro+/') || f.path.includes('/TradingView/Sorted/Pro/'))
  assert.ok(tvPlanSorted, 'TradingView Plan sorted folder must exist')
})

test('Instagram sessions export with accurate tags, followers, following, posts, country and sorted folders', () => {
  const mockSessions = [
    {
      id: 'sess-ig-1',
      site: 'instagram.com',
      platform: 'instagram',
      sourceFile: 'ig_cookies.txt',
      rawCookiesNetscape: '.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\tig_session_1',
      checkedAt: '2026-09-19T12:00:00.000Z',
      metadata: {
        username: 'fashion_influencer',
        name: 'Influencer Jane',
        email: 'jane@influence.com',
        phone: '+14155552671',
        country: 'US',
        followers: 12500,
        following: 450,
        posts: 88,
        isPrivate: false,
        isVerified: true,
        verified: true,
        profileUrl: 'https://www.instagram.com/fashion_influencer/',
      },
    },
  ]

  const files = buildExportFiles(mockSessions, 'competitor')

  const igFile = files.find((f) => f.path.includes('/Instagram/Cookies/') && f.path.includes('fashion_influencer'))
  assert.ok(igFile, 'Instagram export file must exist')
  assert.ok(igFile.path.includes('[12500 followers]'), 'Instagram file path must contain followers tag')
  assert.ok(igFile.path.includes('[US]'), 'Instagram file path must contain country tag')
  assert.ok(igFile.content.includes('– Name: Influencer Jane'))
  assert.ok(igFile.content.includes('– Email: jane@influence.com'))
  assert.ok(igFile.content.includes('– Phone: +14155552671'))
  assert.ok(igFile.content.includes('– Country: US'))
  assert.ok(igFile.content.includes('– Followers: 12500'))
  assert.ok(igFile.content.includes('– Following: 450'))
  assert.ok(igFile.content.includes('– Posts: 88'))
  assert.ok(igFile.content.includes('– Verified: true'))

  // Check Instagram 10K+ Followers sorted folder
  const igSorted = files.find((f) => f.path.includes('/Instagram/Sorted/10K+ Followers/'))
  assert.ok(igSorted, 'Instagram 10K+ Followers sorted folder must exist')
})

test('resolveBrowserConfig identifies valid browser executable path or fallback channel', () => {
  const config = resolveBrowserConfig()
  assert.ok(config, 'Config must be resolved')
  assert.ok(config.executablePath || config.channel, 'Must provide executablePath or channel')
  if (config.executablePath) {
    assert.equal(typeof config.executablePath, 'string')
    assert.ok(config.executablePath.length > 0)
  }
})

test('resolveApiUrl correctly scopes relative API endpoints', () => {
  assert.equal(typeof resolveApiUrl('/api/validation/status'), 'string')
  assert.ok(resolveApiUrl('/api/validation/status').includes('/api/validation/status'))
  assert.equal(isTauriEnvironment(), false, 'Node test runner is not Tauri environment')
  assert.equal(resolveApiUrl('/api/validation/status'), '/api/validation/status')
})

test('getBrowserDownloadState provides accurate download tracking structure', () => {
  const state = getBrowserDownloadState()
  assert.ok(state, 'Download state must be defined')
  assert.equal(typeof state.downloading, 'boolean')
  assert.equal(typeof state.progressPercent, 'number')
  assert.equal(typeof state.downloadedBytes, 'number')
  assert.equal(typeof state.totalBytes, 'number')
})

test('SEO platforms (Ahrefs, Semrush, Moz, etc.) are fully registered with enrichers, recipes, and export formatting', () => {
  const seoDomains = [
    'ahrefs.com',
    'app.ahrefs.com',
    'semrush.com',
    'moz.com',
    'similarweb.com',
    'spyfu.com',
    'seranking.com',
    'neilpatel.com',
    'majestic.com',
    'mangools.com',
    'serpstat.com',
  ]

  for (const domain of seoDomains) {
    assert.equal(hasPlatformEnricher(domain), true, `Domain ${domain} must have a dedicated enricher`)
  }

  const ahrefs = PLATFORMS.find((p) => p.name === 'Ahrefs')
  assert.ok(ahrefs, 'Ahrefs must exist in PLATFORMS')
  assert.equal(ahrefs.category, 'seo')
  assert.equal(ahrefs.supported, true)
  assert.ok(ahrefs.fields.includes('plan'))
  assert.ok(ahrefs.fields.includes('credits'))
  assert.ok(ahrefs.fields.includes('workspaces'))

  const semrush = PLATFORMS.find((p) => p.name === 'Semrush')
  assert.ok(semrush, 'Semrush must exist in PLATFORMS')
  assert.equal(semrush.category, 'seo')
  assert.equal(semrush.supported, true)
  assert.ok(semrush.fields.includes('limits'))
  assert.ok(semrush.fields.includes('projects'))

  const moz = PLATFORMS.find((p) => p.name === 'Moz')
  assert.ok(moz, 'Moz must exist in PLATFORMS')
  assert.equal(moz.category, 'seo')
  assert.equal(moz.supported, true)
  assert.ok(moz.fields.includes('campaigns'))

  // Verify recipes exist in RECIPE_CATALOG
  const ahrefsRecipe = RECIPE_CATALOG.find((r) => r.name === 'Ahrefs')
  assert.ok(ahrefsRecipe, 'Ahrefs recipe must exist in RECIPE_CATALOG')
  assert.equal(ahrefsRecipe.category, 'seo')
  assert.equal(ahrefsRecipe.hostname, 'ahrefs.com')
  assert.ok(ahrefsRecipe.requiredCookies?.includes('remember_token'))

  const semrushRecipe = RECIPE_CATALOG.find((r) => r.name === 'Semrush')
  assert.ok(semrushRecipe, 'Semrush recipe must exist in RECIPE_CATALOG')
  assert.equal(semrushRecipe.category, 'seo')
  assert.ok(semrushRecipe.requiredCookies?.includes('PHPSESSID'))

  // Verify export formatting
  const mockSessions = [
    {
      id: 'sess-ahrefs-1',
      site: 'ahrefs.com',
      platform: 'ahrefs',
      sourceFile: 'ahrefs_cookies.txt',
      rawCookiesNetscape: '.ahrefs.com\tTRUE\t/\tTRUE\t0\tremember_token\ttoken123',
      checkedAt: '2026-09-30T12:00:00.000Z',
      metadata: {
        username: 'seo_ninja',
        email: 'seo@agency.com',
        plan: 'Enterprise',
        isPro: true,
        credits: 5000,
        workspaces: 3,
        country: 'US',
      },
    },
    {
      id: 'sess-semrush-1',
      site: 'semrush.com',
      platform: 'semrush',
      sourceFile: 'semrush_cookies.txt',
      rawCookiesNetscape: '.semrush.com\tTRUE\t/\tTRUE\t0\tPHPSESSID\tsess123',
      checkedAt: '2026-09-30T12:00:00.000Z',
      metadata: {
        username: 'growth_hacker',
        email: 'growth@startup.io',
        plan: 'Guru',
        isPro: true,
        limits: 10000,
        projects: 12,
        country: 'GB',
      },
    },
  ]

  const files = buildExportFiles(mockSessions, 'competitor')

  const ahrefsFile = files.find((f) => f.path.includes('/Ahrefs/Cookies/') && f.path.includes('seo_ninja'))
  assert.ok(ahrefsFile, 'Ahrefs export file must exist')
  assert.ok(ahrefsFile.path.includes('[enterprise]'), 'Ahrefs path must include [enterprise]')
  assert.ok(ahrefsFile.path.includes('[5000 credits]'), 'Ahrefs path must include credits tag')
  assert.ok(ahrefsFile.content.includes('– Username: seo_ninja'))
  assert.ok(ahrefsFile.content.includes('– Plan: Enterprise'))
  assert.ok(ahrefsFile.content.includes('– Credits: 5000'))
  assert.ok(ahrefsFile.content.includes('– Workspaces: 3'))

  const ahrefsSorted = files.find((f) => f.path.includes('/Ahrefs/Sorted/Plans/Enterprise/'))
  assert.ok(ahrefsSorted, 'Ahrefs sorted plan folder must exist')

  const ahrefsCreditsSorted = files.find((f) => f.path.includes('/Ahrefs/Sorted/Credits/Available/'))
  assert.ok(ahrefsCreditsSorted, 'Ahrefs sorted credits folder must exist')

  const semrushFile = files.find((f) => f.path.includes('/Semrush/Cookies/') && f.path.includes('growth_hacker'))
  assert.ok(semrushFile, 'Semrush export file must exist')
  assert.ok(semrushFile.path.includes('[guru]'), 'Semrush path must include [guru]')
  assert.ok(semrushFile.path.includes('[12 projects]'), 'Semrush path must include projects tag')
  assert.ok(semrushFile.content.includes('– Plan: Guru'))
  assert.ok(semrushFile.content.includes('– Projects: 12'))

  const semrushProjectsSorted = files.find((f) => f.path.includes('/Semrush/Sorted/Projects/Active/'))
  assert.ok(semrushProjectsSorted, 'Semrush sorted projects folder must exist')
})

test('fast-domain signature check skips non-matching files and filters cookies in streamFolderBundles', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'cookie-stream-fast-filter-'))
  await mkdir(join(rootDir, 'logs'))
  
  // File 1: purely noise and unrelated domains
  await writeFile(join(rootDir, 'logs', 'telemetry.txt'), '.doubleclick.net\tTRUE\t/\tFALSE\t0\tid\t123\n.analytics.com\tTRUE\t/\tFALSE\t0\tsess\tabc')
  
  // File 2: target platform (ahrefs.com) mixed with tracker noise
  await writeFile(join(rootDir, 'logs', 'seo.txt'), '.ahrefs.com\tTRUE\t/\tTRUE\t0\tahrefs_session\tsec123\n.adservice.net\tTRUE\t/\tFALSE\t0\tuid\t456')

  const diagnostics = []
  const progressSnapshots = []
  const bundles = []

  for await (const bundle of streamFolderBundles(
    rootDir,
    1750000000000,
    false,
    (d) => diagnostics.push(d),
    (p) => progressSnapshots.push({ ...p }),
    { targetDomains: ['ahrefs.com'] }
  )) {
    bundles.push(bundle)
  }

  await rm(rootDir, { recursive: true, force: true })

  assert.equal(bundles.length, 1, 'Only the targeted ahrefs.com bundle should be emitted')
  assert.equal(bundles[0].site, 'ahrefs.com')
  assert.equal(bundles[0].cookieCount, 1)
  assert.ok(progressSnapshots.length > 0)
  assert.equal(progressSnapshots[progressSnapshots.length - 1].filesProcessed, 2)
})

test('oversized files exceeding maxFileSize are safely skipped with FILE_TOO_LARGE diagnostic', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'cookie-stream-oversized-'))
  const hugeContent = 'a'.repeat(2000)
  await writeFile(join(rootDir, 'huge_dump.txt'), hugeContent)

  const diagnostics = []
  const bundles = []

  for await (const bundle of streamFolderBundles(
    rootDir,
    Date.now(),
    false,
    (d) => diagnostics.push(d),
    undefined,
    { maxFileSize: 500 }
  )) {
    bundles.push(bundle)
  }

  await rm(rootDir, { recursive: true, force: true })

  assert.equal(bundles.length, 0, 'Oversized file must not generate bundles')
  assert.ok(diagnostics.some((d) => d.code === 'FILE_TOO_LARGE'), 'Diagnostic must report FILE_TOO_LARGE')
})

test('streamFolderBundles yields bundles progressively with backpressure over multiple subdirectories', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'cookie-stream-multi-subdirs-'))
  for (let i = 1; i <= 3; i++) {
    const sub = join(rootDir, `batch_${i}`)
    await mkdir(sub)
    await writeFile(join(sub, `spotify_${i}.txt`), `.spotify.com\tTRUE\t/\tTRUE\t0\tsp_dc\tdc_${i}`)
  }

  const bundles = []
  for await (const bundle of streamFolderBundles(rootDir, 1750000000000, false, () => {})) {
    bundles.push(bundle)
  }

  await rm(rootDir, { recursive: true, force: true })

  assert.equal(bundles.length, 3, 'Must produce 3 bundles across all subdirectories')
  assert.equal(bundles.every((b) => b.site === 'spotify.com'), true)
  const rootName = basename(rootDir)
  assert.equal(bundles.every((b) => b.folderName === rootName), true, 'All bundles across subdirectories must be assigned the root imported folder name')
})

test('Windows path compatibility and security normalizations operate accurately across platforms', async () => {
  // Test Windows-style backslash source paths in bundleCookies
  const inputs = [
    { domain: 'ahrefs.com', sourceFile: 'D:\\Cookies\\SeoBatch\\account1.txt', path: '/', name: 'token', value: 'secret' },
    { domain: 'spotify.com', sourceFile: 'C:\\Users\\admin\\cookies.txt', path: '/', name: 'sp_dc', value: 'dc123' },
  ]
  const bundles = bundleCookies(inputs, 1750000000000)
  const ahrefs = bundles.find((b) => b.site === 'ahrefs.com')
  const spotify = bundles.find((b) => b.site === 'spotify.com')
  assert.ok(ahrefs)
  assert.ok(spotify)
  assert.equal(ahrefs.folderName, 'Cookies', 'Should extract real folder and skip drive letter')
  assert.equal(spotify.folderName, 'Users', 'Should extract real folder and skip drive letter')

  // Test relative Windows backslash path
  const relBundles = bundleCookies([
    { domain: 'moz.com', sourceFile: 'SeoBatch\\moz_account.txt', path: '/', name: 'token', value: 'secret' },
  ], 1750000000000)
  assert.equal(relBundles[0].folderName, 'SeoBatch')

  // Test Windows drive root regex detection
  const isDriveRoot = (p) => {
    const pLower = p.toLowerCase().replace(/^\\\\\?\\/, '')
    return pLower === '/' || /^[a-z]:[\\/]?$/i.test(pLower)
  }
  assert.equal(isDriveRoot('C:\\'), true)
  assert.equal(isDriveRoot('c:'), true)
  assert.equal(isDriveRoot('D:/'), true)
  assert.equal(isDriveRoot('\\\\?\\C:\\'), true)
  assert.equal(isDriveRoot('C:\\Users\\John\\Cookies'), false)

  // Test that os.tmpdir() folder is allowed
  const tempFolder = await mkdtemp(join(tmpdir(), 'cookie-win-compat-'))
  const canonical = await assertReadableFolder(tempFolder)
  assert.ok(canonical)
  await rm(tempFolder, { recursive: true, force: true })
})

test('Airbnb Fast HTTP validation and competitor-standard export formatting', async () => {
  const { buildExportFiles } = await jiti.import(`${root}/server/utils/session-exporter.ts`, { default: false })

  const userAttr = encodeURIComponent(JSON.stringify({
    id_str: '987654321',
    curr: 'USD',
    country: 'US',
  }))

  const exportSession = {
    id: 'airbnb-sess-1',
    site: 'airbnb.com',
    platform: 'airbnb',
    metadata: {
      name: 'John Doe',
      email: 'john@example.com',
      userId: '987654321',
      currency: 'USD',
      country: 'US',
      level: 1,
      payments: 'VISA **** 4242 [12/2028]',
      paymentCount: 1,
      hasPayment: true,
      credits: 'Gift Credit: $150.00',
      hasCredits: true,
      coupons: 2,
      isHost: false,
    },
    sourceFile: 'Logs/Airbnb_test.txt',
    rawCookiesNetscape: '.airbnb.com\tTRUE\t/\tTRUE\t0\t_airbed_session_id\tsess123',
    checkedAt: '2026-10-04T10:00:00Z',
  }

  const exportFiles = buildExportFiles([exportSession], 'TestExport')
  assert.ok(exportFiles.length >= 2, 'Must generate main and sorted files')

  // Main file check
  const mainFile = exportFiles.find((f) => f.path.includes('/Airbnb/Cookies/'))
  assert.ok(mainFile, 'Main cookies file must exist')
  assert.ok(mainFile.path.includes('[1 level]'), 'Filename must include [1 level]')
  assert.ok(mainFile.path.includes('[1 payments]'), 'Filename must include [1 payments]')
  assert.ok(mainFile.path.includes('[USD]'), 'Filename must include [USD]')
  assert.ok(mainFile.path.includes('[US]'), 'Filename must include [US]')
  assert.ok(mainFile.path.includes('[john@example.com].txt'), 'Filename must include [john@example.com]')
  assert.ok(mainFile.content.includes('– Level: 1'), 'Header must include Level')
  assert.ok(mainFile.content.includes('– Payment Methods: VISA **** 4242 [12/2028]'), 'Header must include Payment Methods')
  assert.ok(mainFile.content.includes('– Gift Credits: Gift Credit: $150.00'), 'Header must include Gift Credits')

  // Sorted categories check
  const cardsSorted = exportFiles.find((f) => f.path.includes('/Sorted/Cards/'))
  assert.ok(cardsSorted, 'Must sort into Sorted/Cards/ when paymentCount > 0')

  const creditsSorted = exportFiles.find((f) => f.path.includes('/Sorted/Credits/'))
  assert.ok(creditsSorted, 'Must sort into Sorted/Credits/ when credits exist')

  const countrySorted = exportFiles.find((f) => f.path.includes('/Sorted/Country/US/'))
  assert.ok(countrySorted, 'Must sort into Sorted/Country/US/')
})

test('TradingView, Notion, GitHub, and Patreon Fast HTTP API validation', async () => {
  const { tryFastHttpValidation } = await jiti.import(`${root}/server/utils/fast-validator.ts`, { default: false })
  const originalFetch = globalThis.fetch

  try {
    // 1. TradingView Valid
    globalThis.fetch = async (url) => {
      if (url.includes('tradingview.com/api/v1/user/')) {
        return new Response(JSON.stringify({
          username: 'trader_pro',
          user_name: 'trader_pro',
          email: 'pro@tradingview.com',
          is_pro: true,
          pro_plan: 'premium',
          reputation: 1540,
          followers: 450,
          following: 30,
          published_ideas: 12,
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('Not Found', { status: 404 })
    }

    const tvResult = await tryFastHttpValidation({
      id: 'b:tv-1',
      site: 'tradingview.com',
      cookies: [{ domain: '.tradingview.com', name: 'sessionid', value: 'sess_tv_123', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(tvResult.handled, true)
    assert.equal(tvResult.outcome?.status, 'VALID')
    assert.equal(tvResult.outcome?.metadata?.username, 'trader_pro')
    assert.equal(tvResult.outcome?.metadata?.isPro, true)
    assert.equal(tvResult.outcome?.metadata?.plan, 'premium')
    assert.equal(tvResult.outcome?.metadata?.reputation, 1540)

    // TradingView 401 unauthenticated
    globalThis.fetch = async () => new Response('{"error": "unauthorized"}', { status: 401 })
    const tvExpired = await tryFastHttpValidation({
      id: 'b:tv-2',
      site: 'tradingview.com',
      cookies: [{ domain: '.tradingview.com', name: 'sessionid', value: 'expired', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(tvExpired.handled, true)
    assert.equal(tvExpired.outcome?.status, 'INVALID')

    // 2. Notion Valid
    globalThis.fetch = async (url) => {
      if (url.includes('notion.so/api/v3/loadUserBindInformation')) {
        return new Response(JSON.stringify({
          value: {
            user_value: {
              value: {
                id: 'notion-usr-888',
                email: 'notion_user@example.com',
                name: 'Notion Master',
              },
            },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('Not Found', { status: 404 })
    }

    const notionResult = await tryFastHttpValidation({
      id: 'b:notion-1',
      site: 'notion.so',
      cookies: [{ domain: '.notion.so', name: 'token_v2', value: 'token_v2_xyz', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(notionResult.handled, true)
    assert.equal(notionResult.outcome?.status, 'VALID')
    assert.equal(notionResult.outcome?.metadata?.name, 'Notion Master')
    assert.equal(notionResult.outcome?.metadata?.email, 'notion_user@example.com')
    assert.equal(notionResult.outcome?.metadata?.userId, 'notion-usr-888')

    // Notion invalid token
    globalThis.fetch = async () => new Response('{"error": "invalid_token"}', { status: 401 })
    const notionExpired = await tryFastHttpValidation({
      id: 'b:notion-2',
      site: 'notion.so',
      cookies: [{ domain: '.notion.so', name: 'token_v2', value: 'expired', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(notionExpired.handled, true)
    assert.equal(notionExpired.outcome?.status, 'INVALID')

    // 3. GitHub Valid & Expired
    globalThis.fetch = async (url) => {
      if (url.includes('github.com/settings/profile')) {
        return new Response('<html><body><div data-login="octocat">Profile settings</div><input name="user_profile[email]" value="octo@github.com" /></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response('Not Found', { status: 404 })
    }

    const ghResult = await tryFastHttpValidation({
      id: 'b:gh-1',
      site: 'github.com',
      cookies: [{ domain: '.github.com', name: 'user_session', value: 'session_gh_abc', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(ghResult.handled, true)
    assert.equal(ghResult.outcome?.status, 'VALID')
    assert.equal(ghResult.outcome?.metadata?.username, 'octocat')
    assert.equal(ghResult.outcome?.metadata?.email, 'octo@github.com')

    // GitHub Expired redirect
    globalThis.fetch = async () => {
      const res = new Response('Redirect', { status: 302 })
      Object.defineProperty(res, 'url', { value: 'https://github.com/login' })
      return res
    }
    const ghExpired = await tryFastHttpValidation({
      id: 'b:gh-2',
      site: 'github.com',
      cookies: [{ domain: '.github.com', name: 'user_session', value: 'expired', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(ghExpired.handled, true)
    assert.equal(ghExpired.outcome?.status, 'INVALID')

    // 4. Patreon Valid & Expired
    globalThis.fetch = async (url) => {
      if (url.includes('patreon.com/api/current_user')) {
        return new Response(JSON.stringify({
          data: {
            attributes: {
              email: 'artist@patreon.com',
              full_name: 'Artist Pro',
              vanity: 'artistpro',
              is_creator: true,
              patron_count: 320,
            },
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response('Not Found', { status: 404 })
    }

    const patreonResult = await tryFastHttpValidation({
      id: 'b:patreon-1',
      site: 'patreon.com',
      cookies: [{ domain: '.patreon.com', name: 'session_id', value: 'sess_patreon_123', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(patreonResult.handled, true)
    assert.equal(patreonResult.outcome?.status, 'VALID')
    assert.equal(patreonResult.outcome?.metadata?.name, 'Artist Pro')
    assert.equal(patreonResult.outcome?.metadata?.username, 'artistpro')
    assert.equal(patreonResult.outcome?.metadata?.email, 'artist@patreon.com')
    assert.equal(patreonResult.outcome?.metadata?.isCreator, true)
    assert.equal(patreonResult.outcome?.metadata?.patronCount, 320)

    // Patreon Expired 401
    globalThis.fetch = async () => new Response('{"error": "Unauthorized"}', { status: 401 })
    const patreonExpired = await tryFastHttpValidation({
      id: 'b:patreon-2',
      site: 'patreon.com',
      cookies: [{ domain: '.patreon.com', name: 'session_id', value: 'expired', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(patreonExpired.handled, true)
    assert.equal(patreonExpired.outcome?.status, 'INVALID')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Notion and Patreon sessions export with accurate tags, headers, and sorted folders', async () => {
  const { buildExportFiles } = await jiti.import(`${root}/server/utils/session-exporter.ts`, { default: false })

  const mockNotion = {
    id: 'notion-sess-1',
    site: 'notion.so',
    platform: 'notion',
    metadata: {
      name: 'Notion Lead',
      email: 'lead@workspace.com',
      userId: 'usr-4455',
      plan: 'Personal Pro',
    },
    sourceFile: 'Logs/notion.txt',
    rawCookiesNetscape: '.notion.so\tTRUE\t/\tTRUE\t0\ttoken_v2\ttok123',
    checkedAt: '2026-10-04T10:00:00Z',
  }

  const mockPatreon = {
    id: 'patreon-sess-1',
    site: 'patreon.com',
    platform: 'patreon',
    metadata: {
      name: 'Top Creator',
      username: 'topcreator',
      email: 'creator@patreon.com',
      isCreator: true,
      patronCount: 150,
    },
    sourceFile: 'Logs/patreon.txt',
    rawCookiesNetscape: '.patreon.com\tTRUE\t/\tTRUE\t0\tsession_id\tsess123',
    checkedAt: '2026-10-04T10:00:00Z',
  }

  const exportFiles = buildExportFiles([mockNotion, mockPatreon], 'TestExpandedExport')

  // Notion verification
  const notionFile = exportFiles.find((f) => f.path.includes('/Notion/Cookies/'))
  assert.ok(notionFile, 'Notion Cookies file must exist')
  assert.ok(notionFile.path.includes('[personal pro]'))
  assert.ok(notionFile.content.includes('– Name: Notion Lead'))
  assert.ok(notionFile.content.includes('– Email: lead@workspace.com'))
  assert.ok(notionFile.content.includes('– User ID: usr-4455'))
  assert.ok(notionFile.content.includes('– Plan: Personal Pro'))

  const notionSorted = exportFiles.find((f) => f.path.includes('/Sorted/Plans/Personal Pro/'))
  assert.ok(notionSorted, 'Notion must sort into Plans/Personal Pro')

  // Patreon verification
  const patreonFile = exportFiles.find((f) => f.path.includes('/Patreon/Cookies/'))
  assert.ok(patreonFile, 'Patreon Cookies file must exist')
  assert.ok(patreonFile.path.includes('[creator]'))
  assert.ok(patreonFile.path.includes('[150 patrons]'))
  assert.ok(patreonFile.content.includes('– Name: Top Creator'))
  assert.ok(patreonFile.content.includes('– Creator: true'))
  assert.ok(patreonFile.content.includes('– Patron Count: 150'))

  const patreonSorted = exportFiles.find((f) => f.path.includes('/Sorted/Creators/'))
  assert.ok(patreonSorted, 'Patreon must sort into Sorted/Creators/')
})

test('Netflix, Twitch, and YouTube Fast HTTP API validation', async () => {
  const { tryFastHttpValidation } = await jiti.import(`${root}/server/utils/fast-validator.ts`, { default: false })
  const originalFetch = globalThis.fetch

  try {
    // 1. Netflix Valid Session
    globalThis.fetch = async (url) => {
      if (String(url).includes('netflix.com/youraccount')) {
        return new Response(
          '<html><head><title>Netflix</title></head><body>' +
          '{"planName":"Premium Ultra HD","emailAddress":"streamer@gmail.com","membershipStatus":"CURRENT_MEMBER"}' +
          '</body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const netflixResult = await tryFastHttpValidation({
      id: 'b:netflix-1',
      site: 'netflix.com',
      cookies: [
        { domain: '.netflix.com', name: 'NetflixId', value: 'nid_abc', path: '/' },
        { domain: '.netflix.com', name: 'SecureNetflixId', value: 'snid_xyz', path: '/' },
      ],
      cookieCount: 2,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(netflixResult.handled, true)
    assert.equal(netflixResult.outcome?.status, 'VALID')
    assert.equal(netflixResult.outcome?.platform, 'netflix')
    assert.equal(netflixResult.outcome?.metadata?.plan, 'Premium Ultra HD')
    assert.equal(netflixResult.outcome?.metadata?.email, 'streamer@gmail.com')

    // 2. Netflix Missing Auth Cookie
    const netflixMissing = await tryFastHttpValidation({
      id: 'b:netflix-2',
      site: 'netflix.com',
      cookies: [{ domain: '.netflix.com', name: 'some_other', value: '123', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(netflixMissing.handled, true)
    assert.equal(netflixMissing.outcome?.status, 'INVALID')

    // 3. Twitch Valid Session
    globalThis.fetch = async (url) => {
      if (String(url).includes('gql.twitch.tv')) {
        return new Response(
          JSON.stringify({
            data: {
              currentUser: {
                id: '12345678',
                login: 'speedgamer',
                displayName: 'SpeedGamerTV',
                email: { address: 'gamer@twitch.tv', isVerified: true },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const twitchResult = await tryFastHttpValidation({
      id: 'b:twitch-1',
      site: 'twitch.tv',
      cookies: [{ domain: '.twitch.tv', name: 'auth-token', value: 'tw_auth_tok', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(twitchResult.handled, true)
    assert.equal(twitchResult.outcome?.status, 'VALID')
    assert.equal(twitchResult.outcome?.platform, 'twitch')
    assert.equal(twitchResult.outcome?.metadata?.username, 'speedgamer')
    assert.equal(twitchResult.outcome?.metadata?.email, 'gamer@twitch.tv')

    // 4. YouTube Valid Session
    globalThis.fetch = async (url) => {
      if (String(url).includes('youtube.com')) {
        return new Response(
          '<html><head><script>ytcfg.set({"LOGGED_IN":true});</script></head><body>creator@gmail.com</body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const ytResult = await tryFastHttpValidation({
      id: 'b:yt-1',
      site: 'youtube.com',
      cookies: [{ domain: '.youtube.com', name: 'LOGIN_INFO', value: 'yt_login_tok', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(ytResult.handled, true)
    assert.equal(ytResult.outcome?.status, 'VALID')
    assert.equal(ytResult.outcome?.platform, 'youtube')

    // 5. Amazon Valid Session
    globalThis.fetch = async (url) => {
      if (String(url).includes('amazon.com')) {
        return new Response(
          '<html><body><span id="nav-link-accountList-nav-line-1">Hello, Sarah</span><div id="nav-item-your-account"></div></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const amazonResult = await tryFastHttpValidation({
      id: 'b:amz-1',
      site: 'amazon.com',
      cookies: [{ domain: '.amazon.com', name: 'session-token', value: 'amz_tok_123', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(amazonResult.handled, true)
    assert.equal(amazonResult.outcome?.status, 'VALID')
    assert.equal(amazonResult.outcome?.platform, 'amazon')
    assert.equal(amazonResult.outcome?.metadata?.username, 'Sarah')

    // 6. Twitter / X Valid Session
    globalThis.fetch = async (url) => {
      if (String(url).includes('x.com')) {
        return new Response(
          '<html><body><script>{"screen_name":"techguru"}</script><div id="react-root"></div></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      return new Response('Not found', { status: 404 })
    }

    const twitterResult = await tryFastHttpValidation({
      id: 'b:x-1',
      site: 'x.com',
      cookies: [{ domain: '.x.com', name: 'auth_token', value: 'x_tok_456', path: '/' }],
      cookieCount: 1,
      hasLiveCookie: true,
      earliestExpiry: null,
    })
    assert.equal(twitterResult.handled, true)
    assert.equal(twitterResult.outcome?.status, 'VALID')
    assert.equal(twitterResult.outcome?.platform, 'twitter')
    assert.equal(twitterResult.outcome?.metadata?.username, 'techguru')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('job store sliding window caps statuses and tracks rolling done/valid counts', () => {
  const job = createJob(`test-scale-${Date.now()}`, 1000)

  // Emit 300 statuses
  for (let i = 0; i < 300; i++) {
    emitFrame(job, {
      kind: 'status',
      id: `bundle-${i}`,
      site: 'netflix.com',
      status: i % 2 === 0 ? 'VALID' : 'INVALID',
      verdict: i % 2 === 0 ? 'authenticated' : 'unauthenticated',
      result: i % 2 === 0 ? 'Valid' : 'Expired',
      cookieCount: 5,
      earliestExpiry: null,
    })
  }

  // job.statuses size must not exceed MAX_CACHED_STATUSES (250)
  assert.equal(job.statuses.size, 250)
  assert.equal(job.doneCount, 300)
  assert.equal(job.validCount, 150)
})

test('CORS middleware and health ping support Private Network Access (PNA) for desktop webview', async () => {
  const responseHeaders = {}
  let responseStatus = 200

  globalThis.defineEventHandler = (fn) => fn
  globalThis.setResponseHeaders = (_evt, headers) => {
    Object.assign(responseHeaders, headers)
  }
  globalThis.getMethod = (evt) => evt.method || 'GET'
  globalThis.setResponseStatus = (_evt, status) => {
    responseStatus = status
  }

  const corsModule = await jiti.import(`${root}/server/middleware/cors.ts`)
  const corsHandler = corsModule.default
  const pingModule = await jiti.import(`${root}/server/api/health/ping.get.ts`)
  const pingHandler = pingModule.default

  const res = corsHandler({ method: 'OPTIONS' })

  assert.equal(responseHeaders['Access-Control-Allow-Private-Network'], 'true')
  assert.equal(responseHeaders['Access-Control-Allow-Origin'], '*')
  assert.equal(responseStatus, 204)

  const pingResult = pingHandler()
  assert.equal(pingResult.ok, true)
  assert.equal(pingResult.app, 'cookie-session-validator')
})



