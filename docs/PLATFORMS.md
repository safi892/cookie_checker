# Supported Platforms & Extracted Metadata

When a session is confirmed **VALID**, the validator runs a platform-specific
**enricher** in the same authenticated browser context and stores the collected
account/profile fields in the `metadata` JSON column of `validated_sessions`.

- **Extensible:** enrichers are registered in
  [`server/utils/enrichers.ts`](../server/utils/enrichers.ts). Adding a platform
  never touches the database schema or the pipeline.
- **Account check + enrichment (for known platforms):** a dedicated account response
  with identity evidence can prove **VALID**; profile fields are collected separately.
  Missing or failed evidence is **UNKNOWN** rather than an optimistic valid result.
- **Generic fallback:** any site without a dedicated enricher gets lightweight page
  metadata (title, site name, description, URL).
- **Best-effort:** a field the enricher cannot read is simply omitted; a failure
  never blocks validation or persistence. `false`/`0` values are preserved (so
  `Verified: false`, `Coins: 0` render correctly).

> **Safety / scope.** This runs against **cookies you own or are explicitly
> authorized to test**. Enrichers read only account info the account holder can
> already see; they never collect passwords, security tokens, message contents, or
> full card numbers, and raw cookie values are never logged or stored.

> **A note on reliability.** Platform internals (private endpoints, page globals,
> anti-bot defences) change constantly and vary by region/account. The tables below
> mark how dependable each enricher is. **Run your own cookie through and tell me
> which fields land vs. come back empty** — with the actual endpoint/response you see
> when logged in, I can wire the exact selector or switch to a working endpoint.

---

## Supported platforms

| Platform | Site match | Fields | Source | Reliability |
| -------- | ---------- | ------ | ------ | ----------- |
| **GOG** | `gog.com` | username, email, profileUrl, balance, games, country | `userData.json` + `getFilteredProducts` | ✅ reliable |
| **GitHub** | `github.com` | username, name, followers, following, publicRepos, company, accountCreated, profileUrl | `meta[user-login]` + public API | ✅ reliable |
| **Reddit** | `reddit.com` | username, friends, karma, coins, verified, premium, gold, sponsor, moderator, suspended, year, profileUrl | `/api/me.json` + `/api/v1/me/friends` | ✅ mostly (see notes) |
| **Spotify** | `spotify.com` | username, email, name, country, plan, birthdate | `/api/account-settings/v1/profile` | ✅ reliable |
| **Netflix** | `netflix.com` | email, verified, profile, plan, nextBilling, extraMembers, country, payments | `netflix.reactContext` + `/account` text | ⚠️ best-effort |
| **TikTok** | `tiktok.com` | username, email (masked), mobile, followers, videos, likes, coins, balance, cc, year, country | universal-data + `passport/web/account/info` + `api/user/detail` | ⚠️ best-effort |
| **Instagram** | `instagram.com` | username, name, followers, following, posts, isPrivate, isVerified, profileUrl | `accounts/current_user` + `web_profile_info` | ⚠️ best-effort |
| **LinkedIn** | `linkedin.com` | name, headline, publicIdentifier, followers, connections, profileUrl | Voyager `/me` + `/networkinfo` | ⚠️ fragile |
| **Booking** | `booking.com` | email, name, geniusLevel, country, currency, payments | account-settings page scrape + `utag_data` | ⚠️ best-effort |
| **Grok** | `grok.com` | email, plan | `rest/subscriptions` + page email | ⚠️ best-effort |
| **Twitch** | `twitch.tv` | username, email, followers, bits, partnership, turbo, prime, affiliate | GraphQL (`gql.twitch.tv`) | ⚠️ best-effort |
| **X / Twitter** | `x.com`, `twitter.com` | username, followers, friends, posts, verified, verifiedType, suspended, country, year | internal `1.1/account/settings` + `users/show` | ⚠️ best-effort |
| **Kick** | `kick.com` | email, username, followers, verified, twoFactor, affiliate, banned, created | `/api/v1/user` + `/api/v2/channels/{slug}` | ⚠️ best-effort |
| **Steam** | `steamcommunity.com`, `steampowered.com` | steamId, accountName, profileUrl, email, phone, steamGuard | `g_steamID` + community XML + store account page | ⚠️ best-effort |
| **HoYoLAB** | `hoyolab.com` | accountId, accountName, email, mobile, + Honkai: Star Rail record | account API + DS-signed `getGameRecordCard` | ⚠️ experimental |
| **Airbnb** | `airbnb.com` | name, email, phone, country, isHost, superhost, payments | `personal-info` DOM scrape + `data-deferred-state` | ⚠️ best-effort |
| **TradingView** | `tradingview.com` | username, email, plan, isPro, reputation, followers, following, ideas, country | `/api/v1/user/` + `window.user` | ⚠️ best-effort |
| **Ahrefs** | `ahrefs.com`, `app.ahrefs.com` | username, email, plan, credits, workspaces, country, isPro | `/api/v1/user` + DOM/initial-state | ⚠️ best-effort |
| **Semrush** | `semrush.com` | username, email, plan, limits, projects, country, isPro | `/api/user/info` + DOM/window.user | ⚠️ best-effort |
| **Moz** | `moz.com` | username, email, plan, campaigns, country, isPro | `/api/v2/account` + user profile | ⚠️ best-effort |
| **Similarweb** | `similarweb.com`, `pro.similarweb.com` | username, email, plan, country, isPro | `/api/userdata` + user profile | ⚠️ best-effort |
| **SpyFu** | `spyfu.com` | username, email, plan, country, isPro | `/api/account/user` + account settings | ⚠️ best-effort |
| **SE Ranking** | `seranking.com`, `online.seranking.com` | username, email, plan, projects, country, isPro | `/api/user/me` + account settings | ⚠️ best-effort |
| **Ubersuggest** | `neilpatel.com`, `app.neilpatel.com` | username, email, plan, searches, projects, country, isPro | `/api/user` + user menu | ⚠️ best-effort |
| **Majestic** | `majestic.com` | username, email, plan, credits, country, isPro | account page + session inspect | ⚠️ best-effort |
| **Mangools** | `mangools.com`, `kwfinder.com` | username, email, plan, country, isPro | `/api/v2/users/me` + user profile | ⚠️ best-effort |
| **Serpstat** | `serpstat.com` | username, email, plan, credits, country, isPro | user profile page + session | ⚠️ best-effort |
| _any other site_ | — | title, siteName, description, url | page `<title>` / `<meta>` | ✅ generic |

---

## Field detail & reliability notes

### GOG — `gog.com`  ✅
`username`, `email`, `profileUrl`, `balance` (wallet amount + currency), `games`
(owned-product count), `country`. Read from GOG's own `userData.json` (the endpoint
the site returns for the signed-in user), plus `getFilteredProducts` for the games
count. **Reliable.**

### GitHub — `github.com`  ✅
`username`, `name`, `followers`, `following`, `publicRepos`, `company`,
`accountCreated`, `profileUrl`. Username from `meta[user-login]`, the rest from the
public `api.github.com/users/{login}`. **Reliable.**

### Reddit — `reddit.com`  ✅ (mostly)
`username`, `karma` (total), `coins`, `verified` (has-verified-email), `premium`
(is_gold), `gold`, `sponsor`, `moderator` (is_mod), `suspended`, `year`, `friends`,
`profileUrl`. Most fields from `/api/me.json`.
- **`friends`** comes from a separate call (`/api/v1/me/friends`) and may be empty.
- **`suspended`** / **`sponsor`** aren't always present on `me.json` — if they come
  back blank, tell me and I'll pull them from the profile-about endpoint.

### Spotify — `spotify.com`  ✅
`username`, `email`, `name`, `country`, `plan` (product tier), `birthdate` from
`/api/account-settings/v1/profile`. **Reliable** while that endpoint stays cookie-auth.

### Netflix — `netflix.com`  ⚠️
`email`, `verified`, `profile`, `plan`, `nextBilling`, `extraMembers`, `country`,
`payments`. Pulled from `netflix.reactContext` globals plus text on the `/account`
page. **Netflix changes its internal `reactContext` shape often** — if `email` /
`plan` / `nextBilling` come back empty, send me what the account page shows and I'll
re-map the paths/regex.

### TikTok — `tiktok.com`  ⚠️
`username`, `email` (masked), `mobile` (masked), `followers`, `videos`, `likes`,
`coins`, `balance`, `cc`, `year`, `country`. Username from the embedded universal
data; email/mobile/country/year from `passport/web/account/info`; stats from
`api/user/detail`.
- **`coins` / `balance` / `cc`** are monetization-gated and usually come back
  **null** — they need creator/wallet endpoints that vary by region and are
  anti-bot protected. Tell me which of these you actually need and I'll try the
  specific wallet endpoint for your account.
- If `followers` / `videos` / `likes` are empty, TikTok's stats API rejected the
  request (device/anti-bot params) — send me the response you see and I'll adjust.

### Instagram — `instagram.com`  ⚠️
`username`, `name`, `followers`, `following`, `posts`, `isPrivate`, `isVerified`,
`profileUrl`. From `accounts/current_user` + `web_profile_info`. **Instagram blocks
automated calls aggressively** — if only `username` lands, the profile endpoint was
rejected; tell me and I'll switch the app-id/headers.

### LinkedIn — `linkedin.com`  ⚠️
`name`, `headline`, `publicIdentifier`, `followers`, `connections`, `profileUrl`.
Uses the Voyager API with the `JSESSIONID` csrf token. **Fragile** — if nothing
lands, the csrf/headers need updating; send me the `/voyager/api/me` response.

### Booking — `booking.com`  ⚠️
`email`, `name`, `geniusLevel`, `country`, `currency`, `payments`. Booking has **no
clean account API**, so this navigates to the personal-settings page and scrapes
(email/name/Genius level from text; currency/country from `utag_data`; payments =
count of saved-card patterns). Expect several fields to be empty depending on the
page layout — **run it and tell me which fields land**, and paste the settings-page
markup for the ones that don't so I can target them.

### Grok — `grok.com`  ⚠️
`email`, `plan`. Grok's internal endpoints aren't documented — this tries a
`rest/subscriptions` call for the plan and reads the email off the page (defaults
`plan` to `Free`). **If `email` comes back empty**, the SPA doesn't render it in the
page; send me the exact request/response you see for your account and I'll wire the
precise endpoint.

### Twitch — `twitch.tv`  ⚠️
`username`, `email`, `followers`, `bits`, `partnership`, `turbo`, `prime`,
`affiliate`. Uses Twitch's GraphQL (public Client-ID + your auth cookie).
- **`bits`** needs a separate query and is left `null` for now.
- Twitch increasingly requires an **integrity token** on `gql` — **run your Twitch
  cookie through and tell me which fields land**; if it returns nothing, I'll add the
  device-id / integrity headers.

### X / Twitter — `x.com`, `twitter.com`  ⚠️
`username`, `followers`, `friends`, `posts`, `verified`, `verifiedType`, `suspended`,
`country`, `year`. Uses the internal `1.1/account/settings.json` + `users/show.json`
with the web bearer token + your `ct0` cookie; falls back to the page handle if the
API is blocked.
- **`email` is omitted** — X's web session doesn't expose it without elevated app
  permissions, so I don't fake it.
- X aggressively blocks automated calls. **Run your X cookie through and tell me
  which fields land — for X in particular I may need to switch to a GraphQL endpoint
  if the 1.1 API is blocked for your session.**

### Kick — `kick.com`  ⚠️
`email`, `username`, `followers`, `verified`, `twoFactor` (2FA), `affiliate`,
`banned`, `created`. Account fields from `/api/v1/user`; channel fields from
`/api/v2/channels/{slug}`. **Kick sits behind Cloudflare** — if nothing lands, the
API calls were challenged; tell me and I'll adjust headers.

### Steam — `steamcommunity.com`, `steampowered.com`  ⚠️
`steamId`, `accountName`, `profileUrl`, `email` (masked), `phone` (masked),
`steamGuard`. `steamId`/persona come from `g_steamID` + the community profile XML;
`email`/`phone`/`steamGuard` are scraped from the store account page.
- **Steam splits auth across two domains.** A single cookie bundle only has one
  domain's cookies, so the community fields (id/persona) and the store fields
  (email/phone/guard) won't both populate unless you have cookies for both. Run each
  and tell me which side lands.

### HoYoLAB — `hoyolab.com`  ⚠️ (experimental)
`accountId`, `accountName`, `email`, `mobile`, plus the **Honkai: Star Rail** record
(`hsrNickname`, `hsrRegion`, `hsrLevel`, `hsrActiveDays`, `hsrCharacters`,
`hsrAchievements`, `hsrTreasures`). Account fields from `getUserAccountInfoByLToken`;
the game record needs a **DS-signed** call to `getGameRecordCard` (signed server-side
with Node crypto).
- **HoYoLAB rotates the DS salt and `x-rpc-app_version`**, so the game fields are the
  most likely to come back empty — if so, send me the `getGameRecordCard` response
  you see and I'll refresh the salt/version.
- **Linked socials** (Facebook / Twitter / Game Center / Google / Apple / Sony /
  Steam) aren't implemented yet — they need a specific bind-list endpoint; give me
  that and I'll add them.

### Generic (fallback) — any other site  ✅
`title`, `siteName`, `description`, `url` from the page's `<title>`/`<meta>` tags.

---

## Roadmap (not yet implemented)

Common in cookie exports; each is a small addition to `enrichers.ts`.

| Platform | Site | Candidate fields |
| -------- | ---- | ---------------- |
| **YouTube** | `youtube.com` | channel, handle, subscribers, videos, views |
| **Amazon** | `amazon.*` | name, email, Prime status, orders count |
| **Discord** | `discord.com` | username, id, email, verified, Nitro |
| **Microsoft / Outlook** | `live.com` | email, display name, subscription |
| **Disney+** | `disneyplus.com` | email, plan, profiles, country |
| **PayPal / exchanges** | `paypal.com`, … | email, verification level _(financial — keep minimal)_ |

> Financial platforms are dual-use; keep extraction to non-sensitive account
> attributes (verification level, currency, masked email) and never touch full card
> numbers, seed phrases, or 2FA secrets.

---

## Adding / tuning a platform

1. Open [`server/utils/enrichers.ts`](../server/utils/enrichers.ts) and add an entry
   to the `ENRICHERS` array:
   ```ts
   {
     platform: 'example',
     matches: (s) => s === 'example.com',
     async run(page, cookies) {
       const j = await pageFetchJson(page, 'https://example.com/api/me')
       return clean({ username: j?.username ?? null, plan: j?.plan ?? null })
     },
   },
   ```
2. Any of `username / email / name / profile / handle` marks the session VALID; the
   object is stored in `metadata` and rendered in the **Valid sessions** table
   (chips + expandable) automatically.

Guidelines:
- Pass every `page.evaluate` payload as a **string** (the server is bundled, and
  bundlers rewrite inline callbacks so they throw in the browser).
- Return a **flat** object of primitives; run it through `clean(...)`.
- Keep it non-sensitive and best-effort — never throw.

**To tune an existing one:** run your own cookie through the pipeline, note which
fields are empty, and paste the real endpoint/response (or the account-page markup)
you see when logged in — that's exactly what I need to fix the selector or endpoint.
