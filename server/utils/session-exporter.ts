/**
 * Session exporter — produces a competitor-compatible folder structure.
 *
 * Output layout (matches professional cookie-checker tool conventions):
 *   [Export Name]/
 *     {Platform}/
 *       Cookies/
 *         [{metadata tags}] [{username}].txt   ← full Netscape + account header
 *       Sorted/
 *         {Category}/
 *           [{metadata tags}] [{username}].txt  ← same file, categorized by attributes
 *
 * Each file format:
 *   Cookie Extract
 *   https://github.com/your/repo
 *
 *   – Email: ...
 *   – Username: ...
 *   – [platform fields...]
 *   – Cookies: [original source path or "pasted"]
 *
 *   [raw Netscape cookie lines]
 */

export interface ExportSession {
  id: string
  site: string
  platform: string | null
  metadata: Record<string, unknown> | null
  sourceFile: string | null
  rawCookiesNetscape: string | null
  checkedAt: string
}

export interface ExportFile {
  /** Relative path inside the export ZIP (e.g. "YouTube/Cookies/[170 subs] [varsha].txt") */
  path: string
  content: string
}

/** Sanitize a value for use in a file name — strip illegal chars, truncate. */
function sanitizeName(value: unknown, maxLen = 40): string {
  if (value === null || value === undefined || value === '') return ''
  return String(value)
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/** Capitalize a platform name for display. */
function platformLabel(platform: string | null, site: string): string {
  const p = (platform || site || '').toLowerCase()
  const MAP: Record<string, string> = {
    youtube: 'YouTube',
    netflix: 'Netflix',
    spotify: 'Spotify',
    tiktok: 'TikTok',
    instagram: 'Instagram',
    reddit: 'Reddit',
    twitch: 'Twitch',
    x: 'Twitter',
    twitter: 'Twitter',
    twitterads: 'Twitter Ads',
    'twitter ads': 'Twitter Ads',
    linkedin: 'LinkedIn',
    github: 'GitHub',
    steam: 'Steam',
    steampowered: 'Steam',
    steamcommunity: 'Steam',
    'steamcommunity.com': 'Steam',
    'steampowered.com': 'Steam',
    kick: 'Kick',
    discord: 'Discord',
    chatgpt: 'ChatGPT',
    claude: 'Claude',
    grok: 'Grok',
    'x.ai': 'Grok',
    outlook: 'Outlook',
    microsoft: 'Outlook',
    'live.com': 'Outlook',
    'login.live.com': 'Outlook',
    'outlook.com': 'Outlook',
    'outlook.live.com': 'Outlook',
    cursor: 'Cursor',
    'cursor.com': 'Cursor',
    booking: 'Booking',
    'booking.com': 'Booking',
    amazon: 'Amazon',
    'amazon.com': 'Amazon',
    'amazon.in': 'Amazon',
    facebook: 'Facebook',
    hoyolab: 'miHoYo',
    mihoyo: 'miHoYo',
    gog: 'GOG.com',
    'gog.com': 'GOG.com',
    minecraft: 'Minecraft',
    'minecraft.net': 'Minecraft',
    trustpilot: 'Trustpilot',
    'trustpilot.com': 'Trustpilot',
    loaded: 'Loaded',
    airbnb: 'Airbnb',
    'airbnb.com': 'Airbnb',
    tradingview: 'TradingView',
    'tradingview.com': 'TradingView',
    'discord.com': 'Discord',
    roblox: 'Roblox',
    'roblox.com': 'Roblox',
    perplexity: 'Perplexity',
    'perplexity.ai': 'Perplexity',
    openrouter: 'OpenRouter',
    'openrouter.ai': 'OpenRouter',
    deepseek: 'DeepSeek',
    'deepseek.com': 'DeepSeek',
    kimi: 'Kimi',
    'kimi.ai': 'Kimi',
    'moonshot.cn': 'Kimi',
    ahrefs: 'Ahrefs',
    'ahrefs.com': 'Ahrefs',
    'app.ahrefs.com': 'Ahrefs',
    semrush: 'Semrush',
    'semrush.com': 'Semrush',
    moz: 'Moz',
    'moz.com': 'Moz',
    similarweb: 'Similarweb',
    'similarweb.com': 'Similarweb',
    spyfu: 'SpyFu',
    'spyfu.com': 'SpyFu',
    seranking: 'SE Ranking',
    'seranking.com': 'SE Ranking',
    ubersuggest: 'Ubersuggest',
    'neilpatel.com': 'Ubersuggest',
    majestic: 'Majestic',
    'majestic.com': 'Majestic',
    mangools: 'Mangools',
    'mangools.com': 'Mangools',
    serpstat: 'Serpstat',
    'serpstat.com': 'Serpstat',
    notion: 'Notion',
    'notion.so': 'Notion',
    patreon: 'Patreon',
    'patreon.com': 'Patreon',
    generic: 'Other',
  }
  const base = p.split('.')[0] ?? ''
  return MAP[p] ?? (MAP[base] ?? p.charAt(0).toUpperCase() + p.slice(1))
}

/** Normalize platform / site to canonical key for metadata extraction. */
function normalizePlatformId(platform: string | null, site: string): string {
  const p = (platform || site || '').toLowerCase()
  if (p === 'microsoft' || p === 'outlook' || p.includes('live.com') || p.includes('outlook.com')) return 'outlook'
  if (p === 'x.ai' || p === 'grok' || p.includes('grok.com')) return 'grok'
  if (p === 'cursor' || p.includes('cursor.com')) return 'cursor'
  if (p === 'steam' || p.includes('steampowered.com') || p.includes('steamcommunity.com')) return 'steam'
  if (p === 'booking' || p.includes('booking.com')) return 'booking'
  if (p === 'airbnb' || p.includes('airbnb.')) return 'airbnb'
  if (p === 'tradingview' || p.includes('tradingview.com')) return 'tradingview'
  if (p === 'amazon' || p.includes('amazon.')) return 'amazon'
  if (p === 'mihoyo' || p === 'hoyolab' || p.includes('hoyoverse.com') || p.includes('hoyolab.com')) return 'hoyolab'
  if (p === 'gog' || p.includes('gog.com')) return 'gog'
  if (p === 'minecraft' || p.includes('minecraft.net')) return 'minecraft'
  if (p === 'twitterads' || p === 'twitter ads' || p.includes('ads.x.com') || p.includes('ads.twitter.com')) return 'twitterads'
  if (p === 'trustpilot' || p.includes('trustpilot.com')) return 'trustpilot'
  if (p === 'loaded' || p.includes('loaded.com')) return 'loaded'
  if (p.includes('twitter.com') || p.includes('x.com') || p === 'twitter' || p === 'x') return 'twitter'
  if (p.includes('twitch.tv') || p === 'twitch') return 'twitch'
  if (p.includes('tiktok.com') || p === 'tiktok') return 'tiktok'
  if (p.includes('reddit.com') || p === 'reddit') return 'reddit'
  if (p.includes('spotify.com') || p === 'spotify') return 'spotify'
  if (p.includes('netflix.com') || p === 'netflix') return 'netflix'
  if (p.includes('chatgpt.com') || p.includes('openai.com') || p === 'chatgpt') return 'chatgpt'
  if (p.includes('claude.ai') || p === 'claude') return 'claude'
  if (p.includes('kick.com') || p === 'kick') return 'kick'
  if (p.includes('github.com') || p === 'github') return 'github'
  if (p.includes('instagram.com') || p === 'instagram') return 'instagram'
  if (p.includes('youtube.com') || p === 'youtube') return 'youtube'
  if (p.includes('discord.com') || p === 'discord') return 'discord'
  if (p.includes('roblox.com') || p === 'roblox') return 'roblox'
  if (p.includes('perplexity.ai') || p === 'perplexity') return 'perplexity'
  if (p.includes('openrouter.ai') || p === 'openrouter') return 'openrouter'
  if (p.includes('deepseek.com') || p === 'deepseek') return 'deepseek'
  if (p.includes('kimi.ai') || p.includes('moonshot.cn') || p === 'kimi') return 'kimi'
  if (p.includes('ahrefs.com') || p === 'ahrefs') return 'ahrefs'
  if (p.includes('semrush.com') || p === 'semrush') return 'semrush'
  if (p.includes('moz.com') || p === 'moz') return 'moz'
  if (p.includes('similarweb.com') || p === 'similarweb') return 'similarweb'
  if (p.includes('spyfu.com') || p === 'spyfu') return 'spyfu'
  if (p.includes('seranking.com') || p === 'seranking') return 'seranking'
  if (p.includes('neilpatel.com') || p.includes('ubersuggest') || p === 'ubersuggest') return 'ubersuggest'
  if (p.includes('majestic.com') || p === 'majestic') return 'majestic'
  if (p.includes('mangools.com') || p.includes('kwfinder.com') || p === 'mangools') return 'mangools'
  if (p.includes('serpstat.com') || p === 'serpstat') return 'serpstat'
  if (p.includes('notion.so') || p === 'notion') return 'notion'
  if (p.includes('patreon.com') || p === 'patreon') return 'patreon'
  return p
}

/**
 * Build the file header (account info block) from metadata.
 * Mimics the "Simple Checker" format exactly.
 */
function buildHeader(session: ExportSession): string {
  const lines: string[] = ['Cookie Extract']
  lines.push('')

  const m = session.metadata ?? {}
  const p = normalizePlatformId(session.platform, session.site)

  if (p === 'steam') {
    if (m.steamId) lines.push(`\u2013 Steam ID: ${m.steamId}`)
    if (m.accountName || m.username) lines.push(`\u2013 Account name: ${m.accountName ?? m.username}`)
    if (m.profileUrl) lines.push(`\u2013 Profile URL: ${m.profileUrl}`)
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.phone) lines.push(`\u2013 Phone: ${m.phone}`)
    if (m.steamGuard) lines.push(`\u2013 Steam Guard: ${m.steamGuard}`)
    if (m.balance) lines.push(`\u2013 Balance: ${m.balance}`)
    if (m.level != null) lines.push(`\u2013 Level: ${m.level}`)
    if (m.games != null) lines.push(`\u2013 Games: ${m.games}`)
    if (m.friends != null) lines.push(`\u2013 Friends: ${m.friends}`)
    if (m.points != null) lines.push(`\u2013 Points: ${m.points}`)
    if (m.listings != null) lines.push(`\u2013 Listings: ${m.listings}`)
    if (m.payments != null) lines.push(`\u2013 Payments: ${m.payments}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
    if (m.familyView != null) lines.push(`\u2013 Family view: ${m.familyView}`)
    if (m.communityBan != null) lines.push(`\u2013 Community ban: ${m.communityBan}`)
    if (m.limited != null) lines.push(`\u2013 Limited: ${m.limited}`)
    if (m.marketRestrictions != null) lines.push(`\u2013 Market restrictions: ${m.marketRestrictions}`)
    if (m.prime != null) lines.push(`\u2013 Prime: ${m.prime}`)
  } else if (p === 'outlook') {
    if (m.name) lines.push(`\u2013 Name: ${m.name}`)
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.inbox != null) lines.push(`\u2013 Inbox: ${m.inbox}${m.unread != null ? ` (${m.unread} unread)` : ''}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
  } else if (p === 'cursor') {
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
    if (m.expires) lines.push(`\u2013 Expires: ${m.expires}`)
  } else if (p === 'grok') {
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
  } else if (p === 'booking') {
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.name) lines.push(`\u2013 Name: ${m.name}`)
    if (m.geniusLevel != null) lines.push(`\u2013 Genius Level: ${m.geniusLevel}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
    if (m.currency) lines.push(`\u2013 Currency: ${m.currency}`)
    if (m.payments != null) lines.push(`\u2013 Payments: ${m.payments}`)
  } else if (p === 'airbnb') {
    if (m.name) lines.push(`\u2013 Name: ${m.name}`)
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.userId) lines.push(`\u2013 User ID: ${m.userId}`)
    if (m.currency) lines.push(`\u2013 Currency: ${m.currency}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
    if (m.level != null) lines.push(`\u2013 Level: ${m.level}`)
    if (m.payments) lines.push(`\u2013 Payment Methods: ${Array.isArray(m.payments) ? m.payments.join(' | ') : m.payments}`)
    if (m.paymentCount != null) lines.push(`\u2013 Payment Count: ${m.paymentCount}`)
    if (m.credits) lines.push(`\u2013 Gift Credits: ${m.credits}`)
    if (m.coupons != null) lines.push(`\u2013 Coupons: ${m.coupons}`)
    if (m.payouts) lines.push(`\u2013 Payout Methods: ${Array.isArray(m.payouts) ? m.payouts.join(' | ') : m.payouts}`)
    if (m.wishlists != null) lines.push(`\u2013 Wishlists: ${m.wishlists}`)
    if (m.identityVerified != null) lines.push(`\u2013 Identity Verified: ${m.identityVerified ? 'Yes' : 'No'}`)
    if (m.isHost != null) lines.push(`\u2013 Host: ${m.isHost}`)
    if (m.superhost != null) lines.push(`\u2013 Superhost: ${m.superhost}`)
    if (m.phone) lines.push(`\u2013 Phone: ${m.phone}`)
  } else if (p === 'tradingview') {
    if (m.username) lines.push(`\u2013 Username: ${m.username}`)
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
    if (m.isPro != null) lines.push(`\u2013 Pro: ${m.isPro}`)
    if (m.reputation != null) lines.push(`\u2013 Reputation: ${m.reputation}`)
    if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
    if (m.ideas != null) lines.push(`\u2013 Ideas: ${m.ideas}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
  } else if (['ahrefs', 'semrush', 'moz', 'similarweb', 'spyfu', 'seranking', 'ubersuggest', 'majestic', 'mangools', 'serpstat'].includes(p)) {
    if (m.username) lines.push(`\u2013 Username: ${m.username}`)
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
    if (m.isPro != null) lines.push(`\u2013 Pro: ${m.isPro}`)
    if (m.credits != null) lines.push(`\u2013 Credits: ${m.credits}`)
    if (m.limits != null) lines.push(`\u2013 Limits: ${m.limits}`)
    if (m.projects != null) lines.push(`\u2013 Projects: ${m.projects}`)
    if (m.workspaces != null) lines.push(`\u2013 Workspaces: ${m.workspaces}`)
    if (m.searches != null) lines.push(`\u2013 Searches: ${m.searches}`)
    if (m.campaigns != null) lines.push(`\u2013 Campaigns: ${m.campaigns}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
  } else if (p === 'gog') {
    if (m.username) lines.push(`\u2013 Username: ${m.username}`)
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.profileUrl) lines.push(`\u2013 Profile URL: ${m.profileUrl}`)
    if (m.balance) lines.push(`\u2013 Balance: ${m.balance}`)
    if (m.games != null) lines.push(`\u2013 Games: ${m.games}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
  } else if (p === 'minecraft') {
    if (m.id || m.uuid) lines.push(`\u2013 ID: ${m.id || m.uuid}`)
    if (m.username) lines.push(`\u2013 Username: ${m.username}`)
    if (m.xbox) lines.push(`\u2013 Xbox: ${m.xbox}`)
    if (m.skins != null) lines.push(`\u2013 Skins: ${m.skins}`)
    if (m.capes != null) lines.push(`\u2013 Capes: ${m.capes}`)
    if (m.purchases != null) lines.push(`\u2013 Purchases: ${m.purchases}`)
    if (m.minecoins != null) lines.push(`\u2013 Minecoins: ${m.minecoins}`)
    if (m.networth != null) lines.push(`\u2013 Hypixel skyblock networth: ${m.networth}`)
  } else if (p === 'amazon') {
    if (m.name) lines.push(`\u2013 Name: ${m.name}`)
    if (m.number || m.phone) lines.push(`\u2013 Number: ${m.number || m.phone}`)
    if (m.balance != null) lines.push(`\u2013 Balance: ${m.balance}`)
    if (m.payments != null) lines.push(`\u2013 Payments: ${m.payments}`)
    if (m.transactions != null) lines.push(`\u2013 Transactions: ${m.transactions}`)
    if (m.orders != null) lines.push(`\u2013 Orders: ${m.orders}`)
    if (m.country) lines.push(`\u2013 Country: ${m.country}`)
  } else if (p === 'trustpilot') {
    if (m.name) lines.push(`– Name: ${m.name}`)
    if (m.email) lines.push(`– Email: ${m.email}`)
    if (m.reviews != null) lines.push(`– Reviews: ${m.reviews}`)
  } else if (p === 'loaded') {
    if (m.email) lines.push(`– Email: ${m.email}`)
    if (m.name) lines.push(`– Name: ${m.name}`)
    if (m.payments != null) lines.push(`– Payments: ${m.payments}`)
  } else if (p === 'twitterads') {
    if (m.id) lines.push(`– ID: ${m.id}`)
    if (m.name) lines.push(`– Name: ${m.name}`)
    lines.push(`– Country: ${m.country ?? ''}`)
    lines.push(`– CC: ${m.cc ?? 0}`)
    lines.push(`– Campaigns: ${m.campaigns ?? 0}`)
  } else if (p === 'notion') {
    if (m.name) lines.push(`– Name: ${m.name}`)
    if (m.email) lines.push(`– Email: ${m.email}`)
    if (m.userId) lines.push(`– User ID: ${m.userId}`)
    if (m.plan) lines.push(`– Plan: ${m.plan}`)
  } else if (p === 'patreon') {
    if (m.name) lines.push(`– Name: ${m.name}`)
    if (m.username) lines.push(`– Username: ${m.username}`)
    if (m.email) lines.push(`– Email: ${m.email}`)
    if (m.isCreator != null) lines.push(`– Creator: ${m.isCreator}`)
    if (m.patronCount != null) lines.push(`– Patron Count: ${m.patronCount}`)
  } else {
    // Universal fields
    if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    if (m.username) lines.push(`\u2013 Username: ${m.username}`)
    if (m.name && m.name !== m.username) lines.push(`\u2013 Name: ${m.name}`)

    if (p === 'youtube') {
      if (m.title ?? m.channelTitle) lines.push(`\u2013 Title: ${m.title ?? m.channelTitle}`)
      if (m.channelUrl ?? m.profileUrl) lines.push(`\u2013 URL: ${m.channelUrl ?? m.profileUrl}`)
      if (m.subscribers != null) lines.push(`\u2013 Subscribers: ${m.subscribers}`)
      if (m.videos != null) lines.push(`\u2013 Videos: ${m.videos}`)
      if (m.views != null) lines.push(`\u2013 Views: ${m.views}`)
      if (m.twoFactor != null) lines.push(`\u2013 2FA: ${m.twoFactor}`)
      if (m.verified != null) lines.push(`\u2013 Verified: ${m.verified}`)
      if (m.monetized != null) lines.push(`\u2013 Monetized: ${m.monetized}`)
      if (m.artist != null) lines.push(`\u2013 Artist: ${m.artist}`)
      if (m.brand != null) lines.push(`\u2013 Brand: ${m.brand}`)
      if (m.country) lines.push(`\u2013 Country: ${m.country}`)
      if (m.created ?? m.accountCreated) lines.push(`\u2013 Created: ${m.created ?? m.accountCreated}`)
      if (m.channelId) lines.push(`\u2013 Channel ID: ${m.channelId}`)
    } else if (p === 'netflix') {
      if (m.verified != null) lines.push(`\u2013 Verified: ${m.verified}`)
      if (m.profile) lines.push(`\u2013 Profile: ${m.profile}`)
      if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
      if (m.nextBilling) lines.push(`\u2013 Next billing: ${m.nextBilling}`)
      if (m.extraMembers != null) lines.push(`\u2013 Extra members: ${m.extraMembers}`)
      if (m.country) lines.push(`\u2013 Country: ${m.country}`)
      if (m.payments != null) lines.push(`\u2013 Payments: ${m.payments}`)
    } else if (p === 'spotify') {
      if (m.country) lines.push(`\u2013 Country: ${m.country}`)
      if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
      if (m.trial != null) lines.push(`\u2013 Trial: ${m.trial}`)
      if (m.birthdate) lines.push(`\u2013 Birthdate: ${m.birthdate}`)
    } else if (p === 'kick') {
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.verified != null) lines.push(`\u2013 Verified: ${m.verified}`)
      if (m.twoFactor != null) lines.push(`\u2013 2FA: ${m.twoFactor}`)
      if (m.affiliate != null) lines.push(`\u2013 Affiliate: ${m.affiliate}`)
      if (m.banned != null) lines.push(`\u2013 Banned: ${m.banned}`)
      if (m.created) lines.push(`\u2013 Created: ${m.created}`)
    } else if (p === 'tiktok') {
      if (m.mobile) lines.push(`\u2013 Mobile: ${m.mobile}`)
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.following != null) lines.push(`\u2013 Following: ${m.following}`)
      if (m.videos != null) lines.push(`\u2013 Videos: ${m.videos}`)
      if (m.likes != null) lines.push(`\u2013 Likes: ${m.likes}`)
      if (m.coins != null) lines.push(`\u2013 Coins: ${m.coins}`)
      if (m.balance != null) lines.push(`\u2013 Balance: ${m.balance}`)
      if (m.cc != null) lines.push(`\u2013 CC: ${m.cc}`)
      if (m.year != null) lines.push(`\u2013 Year: ${m.year}`)
      if (m.country) lines.push(`\u2013 Country: ${m.country}`)
    } else if (p === 'instagram') {
      if (m.name) lines.push(`\u2013 Name: ${m.name}`)
      if (m.email) lines.push(`\u2013 Email: ${m.email}`)
      if (m.phone) lines.push(`\u2013 Phone: ${m.phone}`)
      if (m.country) lines.push(`\u2013 Country: ${m.country}`)
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.following != null) lines.push(`\u2013 Following: ${m.following}`)
      if (m.posts != null) lines.push(`\u2013 Posts: ${m.posts}`)
      if (m.isPrivate != null) lines.push(`\u2013 Private: ${m.isPrivate}`)
      if (m.isVerified != null || m.verified != null) lines.push(`\u2013 Verified: ${m.verified ?? m.isVerified}`)
      if (m.profileUrl) lines.push(`\u2013 URL: ${m.profileUrl}`)
    } else if (p === 'reddit') {
      if (m.friends != null) lines.push(`\u2013 Friends: ${m.friends}`)
      if (m.karma != null) lines.push(`\u2013 Karma: ${m.karma}`)
      if (m.coins != null) lines.push(`\u2013 Coins: ${m.coins}`)
      if (m.verified != null) lines.push(`\u2013 Verified: ${m.verified}`)
      if (m.premium != null) lines.push(`\u2013 Premium: ${m.premium}`)
      if (m.gold != null) lines.push(`\u2013 Gold: ${m.gold}`)
      if (m.sponsor != null) lines.push(`\u2013 Sponsor: ${m.sponsor}`)
      if (m.moderator != null) lines.push(`\u2013 Moderator: ${m.moderator}`)
      if (m.suspended != null) lines.push(`\u2013 Suspended: ${m.suspended}`)
      if (m.year != null) lines.push(`\u2013 Year: ${m.year}`)
    } else if (p === 'twitch') {
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.partnership != null) lines.push(`\u2013 Partner: ${m.partnership}`)
      if (m.affiliate != null) lines.push(`\u2013 Affiliate: ${m.affiliate}`)
      if (m.turbo != null) lines.push(`\u2013 Turbo: ${m.turbo}`)
      if (m.prime != null) lines.push(`\u2013 Prime: ${m.prime}`)
    } else if (p === 'twitter') {
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.friends != null) lines.push(`\u2013 Friends: ${m.friends}`)
      if (m.posts != null) lines.push(`\u2013 Tweets: ${m.posts}`)
      if (m.verified != null) lines.push(`\u2013 Verified: ${m.verified}`)
      if (m.suspended != null && m.suspended) lines.push(`\u2013 Suspended: ${m.suspended}`)
      if (m.country) lines.push(`\u2013 Country: ${m.country}`)
      if (m.year) lines.push(`\u2013 Year: ${m.year}`)
    } else if (p === 'github') {
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.following != null) lines.push(`\u2013 Following: ${m.following}`)
      if (m.publicRepos != null) lines.push(`\u2013 Repos: ${m.publicRepos}`)
      if (m.company) lines.push(`\u2013 Company: ${m.company}`)
      if (m.accountCreated) lines.push(`\u2013 Created: ${m.accountCreated}`)
      if (m.profileUrl) lines.push(`\u2013 URL: ${m.profileUrl}`)
    } else if (p === 'chatgpt' || p === 'claude') {
      if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
    } else if (p === 'linkedin') {
      if (m.headline) lines.push(`\u2013 Headline: ${m.headline}`)
      if (m.followers != null) lines.push(`\u2013 Followers: ${m.followers}`)
      if (m.connections != null) lines.push(`\u2013 Connections: ${m.connections}`)
      if (m.profileUrl) lines.push(`\u2013 URL: ${m.profileUrl}`)
    } else if (p === 'discord') {
      if (m.username) lines.push(`\u2013 Username: ${m.username}`)
      if (m.name && m.name !== m.username) lines.push(`\u2013 Display name: ${m.name}`)
      if (m.email) lines.push(`\u2013 Email: ${m.email}`)
      if (m.phone) lines.push(`\u2013 Phone: ${m.phone}`)
      if (m.nitro) lines.push(`\u2013 Nitro: ${m.nitro}`)
      if (m.twoFactor != null) lines.push(`\u2013 2FA: ${m.twoFactor}`)
      if (m.verified != null) lines.push(`\u2013 Verified: ${m.verified}`)
    } else if (p === 'roblox') {
      if (m.username) lines.push(`\u2013 Username: ${m.username}`)
      if (m.userId) lines.push(`\u2013 User ID: ${m.userId}`)
      if (m.robux != null) lines.push(`\u2013 Robux: ${m.robux}`)
      if (m.friends != null) lines.push(`\u2013 Friends: ${m.friends}`)
      if (m.premium != null) lines.push(`\u2013 Premium: ${m.premium}`)
    } else if (p === 'perplexity') {
      if (m.username) lines.push(`\u2013 Username: ${m.username}`)
      if (m.email) lines.push(`\u2013 Email: ${m.email}`)
      if (m.plan) lines.push(`\u2013 Plan: ${m.plan}`)
    } else if (p === 'openrouter') {
      if (m.username) lines.push(`\u2013 Username: ${m.username}`)
      if (m.email) lines.push(`\u2013 Email: ${m.email}`)
      if (m.credits != null) lines.push(`\u2013 Credits: ${m.credits}`)
      if (m.usage != null) lines.push(`\u2013 Usage: ${m.usage}`)
    } else if (p === 'deepseek') {
      if (m.username) lines.push(`\u2013 Username: ${m.username}`)
      if (m.email) lines.push(`\u2013 Email: ${m.email}`)
      if (m.mobile) lines.push(`\u2013 Mobile: ${m.mobile}`)
    } else if (p === 'kimi') {
      if (m.username) lines.push(`\u2013 Username: ${m.username}`)
      if (m.phone) lines.push(`\u2013 Phone: ${m.phone}`)
      if (m.email) lines.push(`\u2013 Email: ${m.email}`)
    } else {
      // Generic: dump all non-empty metadata fields not already shown
      const shown = new Set(['email', 'username', 'name'])
      for (const [k, v] of Object.entries(m)) {
        if (shown.has(k) || v === null || v === undefined || v === '') continue
        const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, (s) => s.toUpperCase())
        lines.push(`\u2013 ${label}: ${v}`)
      }
    }
  }

  lines.push(`\u2013 Cookies: ${session.sourceFile ?? 'pasted'}`)

  if (p === 'steam' && m.inventory) {
    lines.push('')
    lines.push(`Inventory: ${m.inventory}`)
  }

  return lines.join('\n')
}

/**
 * Build the metadata tag portion of a filename.
 * E.g. "[170 subs] [2fa false] [verified false] [IN] [2018]"
 */
function buildFileTags(session: ExportSession): string {
  const m = session.metadata ?? {}
  const p = normalizePlatformId(session.platform, session.site)
  const tags: string[] = []

  if (p === 'steam') {
    tags.push(m.inventory ? String(m.inventory) : '$0.00 Inventory')
    tags.push(m.balance ? String(m.balance) : '')
    tags.push(`${m.level ?? 0} Level`)
    tags.push(`${m.games ?? 0} Games`)
    tags.push(`${m.friends ?? 0} Friends`)
    tags.push(`${m.points ?? 0} Points`)
    tags.push(`${m.listings ?? 0} Listings`)
    tags.push(`${m.gifts ?? 0} Gifts`)
  } else if (p === 'outlook') {
    tags.push(`${m.inbox ?? 0} inbox`)
    if (m.country) tags.push(String(m.country))
  } else if (p === 'cursor') {
    tags.push(m.plan ? String(m.plan).toLowerCase() : 'free')
    if (m.expires) tags.push(String(m.expires))
  } else if (p === 'booking') {
    tags.push(`${m.geniusLevel ?? 1} level`)
    tags.push(`${m.payments ?? 0} payments`)
    tags.push(m.currency ? String(m.currency) : 'EUR')
    if (m.country) tags.push(String(m.country))
  } else if (p === 'airbnb') {
    tags.push(`${m.level ?? 0} level`)
    tags.push(`${m.paymentCount ?? (m.hasPayment ? 1 : 0)} payments`)
    if (m.currency) tags.push(String(m.currency))
    if (m.country) tags.push(String(m.country))
    if (m.isHost) tags.push('host')
    if (m.superhost) tags.push('superhost')
  } else if (p === 'tradingview') {
    tags.push(m.plan ? String(m.plan).toLowerCase() : (m.isPro ? 'pro' : 'basic'))
    if (m.reputation != null) tags.push(`${m.reputation} rep`)
    if (m.followers != null) tags.push(`${m.followers} followers`)
    if (m.country) tags.push(String(m.country))
  } else if (['ahrefs', 'semrush', 'moz', 'similarweb', 'spyfu', 'seranking', 'ubersuggest', 'majestic', 'mangools', 'serpstat'].includes(p)) {
    tags.push(m.plan ? String(m.plan).toLowerCase() : (m.isPro ? 'pro' : 'standard'))
    if (m.credits != null && Number(m.credits) > 0) tags.push(`${m.credits} credits`)
    if (m.limits != null && Number(m.limits) > 0) tags.push(`${m.limits} limits`)
    if (m.projects != null && Number(m.projects) > 0) tags.push(`${m.projects} projects`)
    if (m.country) tags.push(String(m.country))
  } else if (p === 'gog') {
    tags.push(m.balance ? String(m.balance) : '0.00 USD')
    tags.push(`${m.games ?? 0} games`)
    if (m.country) tags.push(String(m.country))
    if (m.username) tags.push(String(m.username))
  } else if (p === 'hoyolab') {
    tags.push(`${m.games ?? m.hsrCharacters ?? 1} games`)
  } else if (p === 'minecraft') {
    tags.push(`${m.minecoins ?? 0} minecoins`)
    tags.push(`${m.networth ?? 0} networth`)
    tags.push(`${m.capes ?? 0} capes`)
  } else if (p === 'amazon') {
    tags.push(m.balance ? String(m.balance) : '0.00')
    tags.push(`${m.payments ?? 0} payments`)
    tags.push(`${m.transactions ?? '0'} transactions`)
    tags.push(`${m.orders ?? '0'} orders`)
    if (m.country) tags.push(String(m.country))
  } else if (p === 'youtube') {
    if (m.views != null) tags.push(`${m.views} views`)
    if (m.subscribers != null) tags.push(`${m.subscribers} subs`)
    if (m.videos != null) tags.push(`${m.videos} videos`)
    tags.push(`2fa ${m.twoFactor ?? false}`)
    tags.push(`verified ${m.verified ?? false}`)
    tags.push(`monetized ${m.monetized ?? false}`)
    if (m.country) tags.push(String(m.country))
    if (m.year) tags.push(String(m.year))
  } else if (p === 'kick') {
    tags.push(`${m.followers ?? 0} followers`)
    if (m.verified) tags.push('verified true')
  } else if (p === 'netflix') {
    tags.push(m.plan ? String(m.plan) : '')
    tags.push(`${m.payments ?? 0} payments`)
    tags.push(`extra ${m.extraMembers ?? false}`)
    if (m.country) tags.push(String(m.country))
  } else if (p === 'spotify') {
    tags.push(m.plan ? String(m.plan) : 'Spotify Free')
    if (m.country) tags.push(String(m.country))
  } else if (p === 'tiktok') {
    tags.push(`${m.followers ?? 0} followers`)
    if (m.following != null) tags.push(`${m.following} following`)
    tags.push(`${m.videos ?? 0} videos`)
    tags.push(`${m.likes ?? 0} likes`)
    tags.push(`${m.coins ?? 0} coins`)
    tags.push(m.balance ? String(m.balance) : '$0.00')
    tags.push(`${m.cc ?? 0} cc`)
    if (m.year) tags.push(String(m.year))
    if (m.country) tags.push(String(m.country))
  } else if (p === 'instagram') {
    if (m.followers != null) tags.push(`${m.followers} followers`)
    if (m.country) tags.push(String(m.country))
    if (m.year) tags.push(String(m.year))
  } else if (p === 'reddit') {
    tags.push(`${m.friends ?? 0} friends`)
    tags.push(`${m.karma ?? 0} karma`)
    tags.push(`${m.coins ?? 0} coins`)
    tags.push(`premium ${m.premium ?? false}`)
    tags.push(`gold ${m.gold ?? false}`)
    if (m.year) tags.push(String(m.year))
  } else if (p === 'twitch') {
    tags.push(`${m.followers ?? 0} followers`)
    tags.push(`${m.bits ?? 0} bits`)
    tags.push(`partnership ${m.partnership === true}`)
    tags.push(`turbo ${m.turbo === true}`)
    tags.push(`prime ${m.prime === true}`)
    tags.push(`affiliate ${m.affiliate === true}`)
  } else if (p === 'twitter') {
    tags.push(`${m.followers ?? 0} followers`)
    if (m.verified) tags.push(`verified ${m.verified}`)
    if (m.country) tags.push(String(m.country))
    if (m.year) tags.push(String(m.year))
  } else if (p === 'github') {
    if (m.followers != null) tags.push(`${m.followers} followers`)
    if (m.publicRepos != null) tags.push(`${m.publicRepos} repos`)
  } else if (p === 'grok') {
    tags.push(m.plan ? String(m.plan) : 'Free')
  } else if (p === 'trustpilot') {
    tags.push(`${m.reviews ?? 0} reviews`)
    if (m.country) tags.push(String(m.country))
  } else if (p === 'loaded') {
    // Loaded has no tags
  } else if (p === 'twitterads') {
    tags.push(m.balance ? String(m.balance) : '0.00 ')
    tags.push(`${m.cc ?? 0} cc`)
    tags.push(`${m.campaigns ?? 0} campaigns`)
    tags.push(m.country ? String(m.country) : '')
  } else if (p === 'chatgpt') {
    tags.push(m.plan ? String(m.plan).toLowerCase() : 'free')
    tags.push(`2fa ${m.twoFactor === true || m['2fa'] === true}`)
  } else if (p === 'claude') {
    if (m.plan) tags.push(String(m.plan))
  } else if (p === 'discord') {
    tags.push(m.nitro ? String(m.nitro) : 'No Nitro')
    if (m.phone) tags.push('phone')
  } else if (p === 'roblox') {
    tags.push(`${m.robux ?? 0} robux`)
    tags.push(`premium ${m.premium === true}`)
  } else if (p === 'perplexity') {
    tags.push(m.plan ? String(m.plan) : 'Free')
  } else if (p === 'openrouter') {
    tags.push(m.credits ? String(m.credits) : '$0.00')
  } else if (p === 'deepseek') {
    tags.push('DeepSeek')
  } else if (p === 'kimi') {
    tags.push('Kimi')
  } else if (p === 'notion') {
    tags.push(m.plan ? String(m.plan).toLowerCase() : 'personal')
  } else if (p === 'patreon') {
    if (m.isCreator) tags.push('creator')
    if (m.patronCount != null) tags.push(`${m.patronCount} patrons`)
  } else {
    if (m.followers != null) tags.push(`${m.followers} followers`)
    if (m.plan) tags.push(String(m.plan))
    if (m.country) tags.push(String(m.country))
  }

  return tags.map((t) => `[${sanitizeName(t)}]`).join(' ')
}

/** Get the username/handle to use as the file identifier. */
function getDisplayName(session: ExportSession): string {
  const m = session.metadata ?? {}
  const p = normalizePlatformId(session.platform, session.site)
  if (p === 'steam' && m.steamId) {
    return sanitizeName(m.steamId)
  }
  if (
    (p === 'outlook' ||
      p === 'cursor' ||
      p === 'grok' ||
      p === 'trustpilot' ||
      p === 'loaded' ||
      p === 'booking' ||
      p === 'airbnb' ||
      p === 'chatgpt' ||
      p === 'netflix' ||
      p === 'perplexity' ||
      p === 'openrouter' ||
      p === 'deepseek') &&
    m.email
  ) {
    return sanitizeName(m.email)
  }
  if (p === 'twitterads' && m.id) {
    return sanitizeName(String(m.id))
  }
  if (p === 'gog' && m.email) {
    return sanitizeName(m.email)
  }
  if (p === 'hoyolab' && m.accountId) {
    return sanitizeName(m.accountId)
  }
  if (p === 'spotify' && !m.email && !m.username) {
    return ''
  }
  const candidates = [
    m.username,
    m.accountName,
    m.handle,
    m.login,
    m.name,
    m.email,
    m.steamId,
    m.channelId,
    m.number,
    m.phone,
    session.id.slice(0, 8),
  ]
  for (const c of candidates) {
    if (c && typeof c === 'string' && c.length > 0) return sanitizeName(c)
  }
  return session.id.slice(0, 8)
}

/**
 * Determine the "Sorted" sub-category for a session.
 * Returns an array of category names (a session can land in multiple).
 */
function getSortedCategories(session: ExportSession): string[] {
  const m = session.metadata ?? {}
  const p = normalizePlatformId(session.platform, session.site)

  if (p === 'steam') {
    const cats: string[] = []
    if (m.level != null) {
      const lvl = Number(m.level)
      if (lvl >= 50) cats.push('Level 50+')
      else if (lvl >= 10) cats.push('Level 10+')
      else cats.push(`Level ${lvl}`)
    }
    if (m.games != null && Number(m.games) > 0) cats.push('With Games')
    if (m.steamGuard) cats.push(String(m.steamGuard))
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'outlook') {
    const cats: string[] = []
    if (m.country) cats.push(`Country/${m.country}`)
    const inbox = Number(m.inbox ?? 0)
    if (inbox >= 1000) cats.push('1000+ Inbox')
    else if (inbox >= 100) cats.push('100+ Inbox')
    else if (inbox > 0) cats.push('Active Inbox')
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'cursor') {
    return [String(m.plan ?? 'Free')]
  }

  if (p === 'booking') {
    const cats: string[] = []
    if (m.geniusLevel != null) cats.push(`Genius Level ${m.geniusLevel}`)
    if (m.country) cats.push(`Country/${m.country}`)
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'airbnb') {
    const cats: string[] = []
    if (m.hasPayment || (m.paymentCount && Number(m.paymentCount) > 0)) cats.push('Cards')
    if (m.hasCredits || (m.coupons && Number(m.coupons) > 0)) cats.push('Credits')
    if (m.isHost) cats.push('Hosts')
    if (m.superhost) cats.push('Superhosts')
    if (m.country) cats.push(`Country/${m.country}`)
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'tradingview') {
    const cats: string[] = []
    cats.push(m.plan ? String(m.plan) : (m.isPro ? 'Pro' : 'Free'))
    if (m.country) cats.push(`Country/${m.country}`)
    return cats.length > 0 ? cats : ['Other']
  }

  if (['ahrefs', 'semrush', 'moz', 'similarweb', 'spyfu', 'seranking', 'ubersuggest', 'majestic', 'mangools', 'serpstat'].includes(p)) {
    const cats: string[] = []
    if (m.plan) cats.push(`Plans/${m.plan}`)
    else if (m.isPro) cats.push('Plans/Pro')
    else cats.push('Plans/Free')
    if (m.credits != null && Number(m.credits) > 0) cats.push('Credits/Available')
    if (m.projects != null && Number(m.projects) > 0) cats.push('Projects/Active')
    if (m.country) cats.push(`Country/${m.country}`)
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'gog') {
    const cats: string[] = []
    if (m.games != null && Number(m.games) > 0) cats.push('Games')
    if (m.country) cats.push(`Country/${m.country}`)
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'minecraft') {
    const cats: string[] = []
    if (m.purchases != null) {
      if (typeof m.purchases === 'string') {
        const parts = m.purchases.split(',').map((s) => s.trim()).filter(Boolean)
        for (const pr of parts) cats.push(`Purchases/${pr}`)
      } else if (Number(m.purchases) > 0) {
        cats.push('Purchases/minecraft')
      }
    }
    if (m.capeName) cats.push(`Capes/${m.capeName}`)
    else if (m.capes != null && Number(m.capes) > 0) cats.push('Capes')
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'amazon') {
    const cats: string[] = []
    if (m.country) cats.push(`Country/${m.country}`)
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'netflix') {
    const cats: string[] = []
    const country = String(m.country ?? '').trim()
    if (country) cats.push(`Country/${country}`)
    const plan = String(m.plan ?? '').trim()
    if (plan) cats.push(plan)
    if (m.extraMembers) cats.push('Extra members')
    if (m.payments != null && Number(m.payments) > 0) cats.push('Payments')
    if (!m.email || m.verified === false) cats.push('Unverified')
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'youtube') {
    const cats: string[] = []
    const views = Number(m.views ?? 0)
    const subs = Number(m.subscribers ?? 0)
    if (views > 0 || subs > 0) cats.push('Views')
    if (m.monetized) cats.push('Monetized')
    if (m.verified) cats.push('Verified')
    if (m.twoFactor) cats.push('With 2FA')
    else cats.push('Without 2fa')
    const country = String(m.country ?? '').trim()
    if (country) cats.push(`Country/${country}`)
    if (m.year) cats.push(`Year/${m.year}`)
    if (m.artist) cats.push('Artist')
    return cats.length > 0 ? cats : ['Views']
  }

  if (p === 'spotify') {
    const cats: string[] = []
    const plan = String(m.plan ?? '').trim()
    if (plan) cats.push(plan)
    const country = String(m.country ?? '').trim()
    if (country) cats.push(`Country/${country}`)
    return cats.length > 0 ? cats : ['Free']
  }

  if (p === 'kick') {
    const cats: string[] = []
    const followers = Number(m.followers ?? 0)
    if (followers >= 1000) cats.push('1K+ Followers')
    else cats.push(`${followers} Followers`)
    if (m.affiliate) cats.push('Affiliate')
    return cats.length > 0 ? cats : ['Other']
  }

  if (p === 'reddit') {
    const cats: string[] = []
    if (m.moderator) cats.push('Moderator')
    if (m.year) cats.push(`Year/${m.year}`)
    if (m.premium) cats.push('Premium')
    const karma = Number(m.karma ?? 0)
    if (karma >= 10000) cats.push('High Karma')
    else if (karma >= 1000) cats.push('Mid Karma')
    else if (karma > 0) cats.push('With karma')
    return cats.length > 0 ? cats : ['Low Karma']
  }

  if (p === 'twitch') {
    const cats: string[] = []
    const followers = Number(m.followers ?? 0)
    if (followers > 0) cats.push('Followers')
    if (m.prime) cats.push('Prime')
    if (m.partnership) cats.push('Partner')
    if (m.affiliate) cats.push('Affiliate')
    return cats.length > 0 ? cats : ['Regular']
  }

  if (p === 'tiktok') {
    const cats: string[] = []
    if (m.balance && m.balance !== '$0.00' && m.balance !== '0.00' && m.balance !== '0') {
      cats.push('Balance')
    }
    if (m.year) cats.push(`Year/${m.year}`)
    cats.push(`Country/${m.country || 'UNKNOWN'}`)
    return cats
  }

  if (p === 'instagram') {
    const cats: string[] = []
    const followers = Number(m.followers ?? 0)
    if (followers >= 10000) cats.push('10K+ Followers')
    else if (followers >= 1000) cats.push('1K+ Followers')
    else cats.push(`${followers} Followers`)
    if (m.country) cats.push(`Country/${m.country}`)
    return cats
  }

  if (p === 'chatgpt') {
    const cats: string[] = []
    const is2fa = m.twoFactor === true || m['2fa'] === true
    cats.push(is2fa ? 'With 2fa' : 'Without 2fa')
    const plan = m.plan ? String(m.plan).toLowerCase() : 'free'
    cats.push(`Plan/${plan}`)
    return cats
  }

  if (p === 'twitterads') {
    const cats: string[] = []
    if (m.country) cats.push(`Country/${m.country}`)
    else cats.push('Country')
    return cats
  }

  if (p === 'claude' || p === 'grok' || p === 'perplexity') {
    return [String(m.plan ?? 'Free')]
  }

  if (p === 'discord') {
    const cats: string[] = []
    if (m.nitro) cats.push(String(m.nitro))
    else cats.push('No Nitro')
    return cats
  }

  if (p === 'roblox') {
    const cats: string[] = []
    if (m.premium) cats.push('Premium')
    if (Number(m.robux ?? 0) > 0) cats.push('With Robux')
    return cats.length > 0 ? cats : ['Standard']
  }

  if (p === 'openrouter') {
    if (m.credits && m.credits !== '$0.00') return ['With Credits']
    return ['Free']
  }

  if (p === 'deepseek' || p === 'kimi') {
    return [String(m.plan ?? 'Standard')]
  }

  if (p === 'patreon') {
    const cats: string[] = []
    if (m.isCreator) cats.push('Creators')
    if (m.patronCount != null && Number(m.patronCount) > 0) cats.push('HasPatrons')
    return cats.length > 0 ? cats : ['Members']
  }

  if (p === 'notion') {
    const cats: string[] = []
    if (m.plan) cats.push(`Plans/${m.plan}`)
    return cats.length > 0 ? cats : ['Personal']
  }

  // Generic fallback
  if (m.plan) return [String(m.plan)]
  if (m.country) return [String(m.country)]
  return ['Other']
}

/**
 * Convert a list of verified sessions into a list of export files.
 * Each file is a {path, content} pair suitable for streaming into a ZIP.
 */
export function buildExportFiles(sessions: ExportSession[], exportName: string): ExportFile[] {
  const files: ExportFile[] = []

  for (const session of sessions) {
    if (!session.rawCookiesNetscape) continue

    const platformFolder = platformLabel(session.platform, session.site)
    const tags = buildFileTags(session)
    const displayName = getDisplayName(session)
    const tagsPrefix = tags ? `${tags} ` : ''
    const filename = `${tagsPrefix}[${displayName}].txt`

    const header = buildHeader(session)
    const fileContent = `${header}\n\n${session.rawCookiesNetscape}\n`

    // Main Cookies folder
    files.push({
      path: `${exportName}/${platformFolder}/Cookies/${filename}`,
      content: fileContent,
    })

    // Sorted sub-folders
    for (const category of getSortedCategories(session)) {
      files.push({
        path: `${exportName}/${platformFolder}/Sorted/${category}/${filename}`,
        content: fileContent,
      })
    }
  }

  return files
}

/** Format a date as "YYYY-MM-DD HH.MM.SS" for the export folder name. */
export function formatExportDateTime(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const y = date.getFullYear()
  const mo = pad(date.getMonth() + 1)
  const d = pad(date.getDate())
  const h = pad(date.getHours())
  const mi = pad(date.getMinutes())
  const s = pad(date.getSeconds())
  return `${y}-${mo}-${d} ${h}.${mi}.${s}`
}
