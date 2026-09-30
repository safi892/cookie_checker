# How It Works — Cookie Session Validator

An end-to-end walkthrough of the whole system: the pipeline, what runs where, the
two levels of validation, enrichment, background jobs, the database, the API, and the
UI. Companion docs: [ARCHITECTURE.md](./ARCHITECTURE.md) (design/spec) and
[PLATFORMS.md](./PLATFORMS.md) (per-platform enrichers).

---

## 1. What it does, in one paragraph

You import cookie `.txt` exports (individual files or a whole folder). The app parses
them locally, groups them into **per-site session bundles**, then — for every bundle —
loads the full cookie set into an **isolated headless-Chromium context**, visits the
site, and determines whether the site **actually accepts the session**. Sessions the
site accepts are marked **VALID**, enriched with the account's non-sensitive profile
details, and saved to SQLite. Everything else is reported and discarded. The core rule:
**a cookie being unexpired ≠ the session being accepted** — only a live browser test
proves the latter.

---

## 2. The two levels of validation

| Level | Question | How | Network? |
| ----- | -------- | --- | -------- |
| **Cookie (local)** | Has this cookie's timestamp passed? | Parse + normalize the expiry timestamp, compare to now | No |
| **Session (live)** | Does the site still accept this session? | Load the cookie set into headless Chromium, visit the site, check auth | Yes |

The cookie level is **informational only** — it never decides the outcome. Every
bundle is tested live (see §6), because a client-side expiry only controls whether the
browser *would* send a cookie; the **server**, not the timestamp, decides whether the
session token is still valid.

---

## 3. The pipeline (per bundle)

Each bundle streams through these steps (constants in
[`shared/utils/pipeline.ts`](../shared/utils/pipeline.ts)); the live UI shows each one:

```
BASIC        parsed OK, carries cookies
EXPIRATION   informational (live-cookie count) — never drops a bundle
PROFILE      pick the check: exact DB profile → platform account check → generic
CONTEXT      open a fresh, isolated BrowserContext
COOKIES      load the FULL cookie set with known attributes preserved
NAVIGATE     visit the validation URL in the hardened browser
AUTH         decide VALID / INVALID / LOGIN_REQUIRED / BLOCKED / …
ENRICH       (VALID only) collect non-sensitive account metadata
PERSIST      (VALID only) save session + cookie metadata to SQLite
```

Terminal statuses: `VALID`, `INVALID`, `LOGIN_REQUIRED`, `BLOCKED` (HTTP 403 bot
wall), `RATE_LIMITED` (429), `TIMEOUT`, `NETWORK_ERROR`, `UNKNOWN`, `NOT_TESTABLE`,
`ERROR`. `NOT_TESTABLE` is returned when a site has neither an exact profile nor a
built-in platform adapter. The expiration pre-filter was removed, so expired bundles
are still tested when their site is configured.

Only **VALID** is persisted. Processing uses the configured bounded concurrency while
each bundle keeps its own isolated browser context.

---

## 4. From upload to result (data flow)

1. **Upload** — [`Uploader.vue`](../app/components/validator/Uploader.vue) takes `.txt`
   files or a folder. Desktop folder paths use
   [`import-folder.post.ts`](../server/api/validation/import-folder.post.ts): the server
   walks the folder and returns a job ID without sending file contents to Vue. Browser
   file/folder selection keeps the compatibility worker path until it is migrated to
   the same job contract.
2. **Parse (client)** —
   [`cookie-parser.ts`](../shared/utils/cookie-parser.ts) reads the Netscape format
   (handles blank lines, comments, `#HttpOnly_`, missing values, tab/space variants,
   bad lines → reported, never fatal).
   [`timestamp.ts`](../shared/utils/timestamp.ts) normalizes expiry (≤11 digits =
   seconds, 12–14 = ms, 15–18 = WebKit µs since 1601, else unknown — raw value always
   kept).
3. **Bundle (server-owned)** — desktop imports stream one file at a time through
   [`folder-import.ts`](../server/utils/folder-import.ts). Each file is parsed line by
   line, bundled once with the import's fixed `checkedAt`, and yielded only when a
   validation worker requests it. The existing browser path sends parsed inputs once;
   both paths use [`bundle.ts`](../shared/utils/bundle.ts) as the canonical bundler.
4. **Auto-start** — browser imports POST parsed inputs to `POST /api/validation/run`.
   Desktop folder imports start `POST /api/validation/import-folder`; both create a
   **background job** and return a `jobId`. Validation begins on the server,
   independent of the page.
5. **Stream** — the client opens `GET /api/validation/stream?jobId=…` and renders each
   step/status frame in realtime. On reload it reconnects (see §8).
6. **Persist + display** — VALID sessions land in SQLite and show up in the live table
   and on the **Validate** page.

---

## 5. Choosing the check: profile vs platform vs generic

At the `PROFILE` step ([`validator.ts`](../server/utils/validator.ts) +
[`profiles.ts`](../server/utils/profiles.ts)):

- **Exact site profile** (DB `site_profiles`): a precise recipe — which URL to visit
  and what signals mean "logged in" (a selector, a final URL, or a 2xx response). Used
  by the built-in `localhost` demo and any profile you add.
- **Platform account check** (known platforms — Netflix, TikTok, Reddit, Steam, …): a
  dedicated account response with identity evidence can prove VALID; profile metadata
  is collected separately. Missing or failed evidence is UNKNOWN, not an optimistic
  VALID. See
  [PLATFORMS.md](./PLATFORMS.md).
- **Unconfigured site**: no browser request is made. The bundle is marked
  `NOT_TESTABLE` until you add an exact site profile or a dedicated platform adapter.

---

## 6. Test-everything-live (no expiration pre-filter)

Two deliberate choices make validation accurate rather than assumed:

- **No pre-filter.** The `EXPIRATION` step is informational; all-expired bundles are
  **not** dropped — they're still tested live.
- **Cookie attributes are preserved conservatively.** In `toCookieParams`
  ([`validator.ts`](../server/utils/validator.ts)) known expiry values are passed to
  Chromium; unknown attributes such as `sameSite` are omitted instead of guessed.

Trade-off: every bundle is tested (not just the ones with live cookies), so a full run
of a large export takes longer.

---

## 7. Enrichment (account metadata for VALID sessions)

Registered in [`enrichers.ts`](../server/utils/enrichers.ts). Runs in the **same
authenticated context**, right after a session is confirmed VALID, and stores results
in the `metadata` JSON column.

- **Platform enrichers** — Netflix, TikTok, Reddit, GitHub, LinkedIn, Spotify,
  Instagram, X/Twitter, Kick, Steam, HoYoLAB, GOG, Booking, Grok. Each pulls that
  platform's field set (see [PLATFORMS.md](./PLATFORMS.md)) from its own API/page
  globals (e.g. Reddit `me.json`, GOG `userData.json`, Twitch GraphQL, HoYoLAB's
  DS-signed game-record API).
- **Generic account extraction** — for unprofiled sites, best-effort reads
  **name/email/username** from: `data-email`/`itemprop` attributes; user-context JS
  state globals (`dataLayer`, `__NEXT_DATA__`, `__NUXT__`, `__INITIAL_STATE__`,
  `localStorage`), scanning only inside objects whose key path mentions
  `user`/`account`/`profile`/… (so a product/site name isn't mistaken for the account
  holder); and an account-context page scan ("signed in as …") that skips
  support/no-reply/info addresses.
- **Fallback** — page title, site name, description, URL.

**Implementation note:** all `page.evaluate` payloads are passed as **strings**,
because the server is bundled (Nitro/esbuild) and bundlers rewrite inline callbacks so
they throw in the browser. String payloads are immune.

**Safety:** enrichers read only account info the account holder can already see; they
never collect passwords, tokens, message contents, or full card numbers, and raw
cookie values are never logged or stored.

---

## 8. Background jobs (survive reload)

Validation runs as a **server-side background job**, decoupled from the request that
started it ([`job-store.ts`](../server/utils/job-store.ts),
[`validation-runner.ts`](../server/utils/validation-runner.ts)):

- `POST /api/validation/run` bundles the cookies once, creates a job, kicks off
  processing **without awaiting it**, and returns `{ jobId, total, bundles }`, where
  `bundles` contains only non-sensitive preview fields. The run continues even if the
  page closes or reloads.
- The job stores one current status per bundle plus a small recent-event ring.
  `GET /api/validation/stream?jobId=…` replays that bounded state, then streams new
  frames (NDJSON; the client reads it with `fetch`, not `EventSource`).
- On page load the client calls `GET /api/validation/active`; if a run is in progress
  it **reconnects** to its stream and rebuilds the whole table from the replay.
- `POST /api/validation/cancel` sets the job's cancel flag; the runner stops between
  records and the stream closes.

Caveat: jobs live in the server process's memory — they survive page reloads and
disconnects, but not a server restart (that would need the Redis/queue in Phase 3).

---

## 9. Browser hardening (fewer 403s)

To stop simple bot walls returning HTTP 403 before cookies matter
([`validator.ts`](../server/utils/validator.ts)):

- Launch with `--disable-blink-features=AutomationControlled` and
  `ignoreDefaultArgs: ['--enable-automation']` (drops `navigator.webdriver`).
- Per page: a clean (non-"Headless") user-agent, `Accept-Language`, a desktop
  viewport, and an evasion script masking `navigator.webdriver`/`languages`/`plugins`
  and `window.chrome`.

This fixes the easy cases (e.g. `canalplus.com` 403 → 200). Advanced protections
(DataDome/Cloudflare-class, TLS fingerprinting) still block — reported honestly as
`BLOCKED`, never faked as valid. (The full stealth plugin was tested and gave no extra
benefit, so it was not added.)

---

## 10. Isolation & concurrency

- **One Chromium process**, shared, launched lazily and cached; relaunches if it dies.
- **One fresh `BrowserContext` per bundle**, destroyed after the test — so cookies,
  `localStorage`, IndexedDB and service workers never leak between sessions.
- The pipeline uses the selected bounded concurrency and keeps one isolated context per
  bundle. Navigation timeout is 30s; the platform-account budget is 45s; a record that
  still yields nothing records TIMEOUT and the run moves on.

---

## 11. Database (persist only VALID)

SQLite. Schema in [`server/db/schema.sql`](../server/db/schema.sql); database helper
in [`server/utils/db.ts`](../server/utils/db.ts) (path from `runtimeConfig.db` /
`NUXT_DB_PATH`). **Only VALID sessions are stored, metadata only — never a raw cookie
value.**

- **`site_profiles`** — per-site validation recipes (hostname, validation URL, success
  type/value, failure signals, timeout).
- **`validated_sessions`** — one row per verified session: `site`, `platform`,
  `validation_url`, `final_url`, `http_status`, `cookie_count`, `earliest_expiry`,
  `metadata` (JSON), `checked_at`.
- **`validated_session_cookies`** — per-cookie **metadata** for a session
  (`domain`, `name`, `path`, `local_status`, `expires_at`). No `value` column exists.

---

## 12. API surface

| Method | Route | Purpose |
| ------ | ----- | ------- |
| GET | `/api/health/db` | DB connectivity check |
| GET | `/api/validation/status` | Chromium availability + known site profiles |
| POST | `/api/validation/run` | Start a background job → `{ jobId, total }` |
| GET | `/api/validation/stream?jobId=` | NDJSON replay + live progress |
| GET | `/api/validation/active` | The currently running job (for reload reconnect) |
| POST | `/api/validation/cancel` | Stop a running job |
| GET | `/api/sessions` | List validated sessions (with metadata) |
| GET | `/api/sessions/:id` | One session + its cookie metadata |
| DELETE | `/api/sessions/:id` | Delete a validated session (cascade) |
| GET | `/api/demo/account` | Self-contained demo target (gated on `demo_session`) |

---

## 13. The UI

Layout ([`layouts/default.vue`](../app/layouts/default.vue)): a sidebar (**Upload** /
**Validate** / **Platforms**) that collapses on desktop and becomes a slide-over
drawer on mobile, toggled by an **animated hamburger** in a slim header.

- **Upload** ([`pages/index.vue`](../app/pages/index.vue)) — the uploader, then the
  **live pipeline** ([`ValidationPanel.vue`](../app/components/validator/ValidationPanel.vue))
  which auto-starts on import, shows every record updating in realtime in a
  fixed-height scroll box that follows the active record, with a **Stop** button;
  below it, the live **Valid sessions**
  ([`SessionsList.vue`](../app/components/validator/SessionsList.vue)) with platform
  badges, highlight chips and expandable full metadata.
- **Validate** ([`pages/validate.vue`](../app/pages/validate.vue)) — a DB-backed
  **data table** ([`SessionsTable.vue`](../app/components/validator/SessionsTable.vue))
  of all validated sessions: search, sortable columns, expandable metadata,
  rows-per-page pagination, refresh, delete.
- **Platforms** ([`pages/platforms.vue`](../app/pages/platforms.vue)) — a reference
  grid of supported platforms, their sites, reliability, and extracted fields.

---

## 14. Privacy & security model

- **Local parsing** — files are parsed in the browser; only the cookie set needed to
  run the live test is sent to the same-origin server.
- **Raw values are never persisted or logged** — the DB stores only metadata
  (`domain`, `name`, `path`, `local_status`, `expires_at`, and the account metadata);
  there is no cookie `value` column anywhere.
- **Isolated contexts** — every bundle runs in its own context, destroyed afterward,
  taking its raw cookie values with it.
- **Intended use** — cookies you own or are explicitly authorized to test. Enrichment
  reads only account info the account holder can already see.

---

## 15. Tech stack

Nuxt 4 · Vue 3 · TypeScript · Tailwind CSS v4 · `@nuxt/fonts` · `nuxt-lucide-icons` ·
`@vueuse/nuxt` · Nitro server routes · `better-sqlite3` (SQLite) · `puppeteer`
(headless Chromium).

**Run:** `npm install` → `npm run dev` (http://localhost:3000). The SQLite file and
schema are created automatically. DB config via `.env` (`NUXT_DB_PATH`,
`NUXT_PUBLIC_SITE_URL`).
