# Cookie Session Validator — Architecture

A Nuxt 4 + Tailwind CSS application for importing browser cookie exports and
determining, **by actually testing them in a headless browser**, whether the
session they represent is still accepted by the target website.

> **Important:** This project is intended for cookies that you own or are authorized
> to test. Authentication/session cookies can provide account access and must be
> handled as secrets.

---

## 0. What changed in this revision

The system is now **validation-first** and **persistence-only-for-valid-sessions**.

Two rules drive the entire design:

1. **A cookie is never saved just because its timestamp has not expired.**
   "Not expired" is a cheap local pre-filter, not a reason to keep anything. Only a
   session that a real headless browser confirms as authenticated is persisted.

2. **Sessions are validated as bundles, never as individual cookies.**
   Most cookies in an export are analytics/preferences noise. Authentication is a
   property of the *whole cookie set* for a site, so the unit of validation is the
   **session bundle**, not the single cookie.

Everything below follows from these two rules.

---

## 1. Project Goal

The application accepts one or more `.txt` cookie files, for example:

```text
.pubmatic.com	TRUE	/	TRUE	1767110445	pi	62652:4
usevia.app	FALSE	/	TRUE	1748548699	ai_user	NwO0hLyw8rnU1yMXZZrhb4|2024-05-29T19:58:19.372Z
.youtube.com	TRUE	/	TRUE	1732564791	VISITOR_INFO1_LIVE	7fFJPSj2CIQ
docs.cannonkeys.com	FALSE	/	FALSE	13361487354000000	2003050371.cache-source	[%2210%20Stars%22%2C%2210%20Forks%22]
```

The real question the system answers is:

> **For each site/session bundle in these files, does the target website still
> accept the session as authenticated — and if so, keep it.**

It answers this in layered checks, cheapest first, and only the final layer decides
whether anything is saved.

### The layers

| Layer | Question | Cost | Decides persistence? |
| ----- | -------- | ---- | -------------------- |
| Parse | Is the line valid Netscape format? | free | no |
| Expiration | Has the cookie's timestamp passed? | free | no (pre-filter only) |
| Bundling | Which cookies form one site/session? | free | no |
| Testability | Is there enough info (a site profile) to test it? | free | no |
| **Session validation** | **Does the site accept the bundle?** | expensive | **YES** |

A bundle can be:

```text
Not expired locally
        ↓
but
        ↓
Rejected by the server
```

so the UI must never present "not expired" as "authenticated," and the database
must never contain a record that was not validated.

---

## 2. Core Principles

```text
Cookie expiration ≠ session validity
Individual cookie ≠ session
Unexpired ≠ worth saving
Only a validated session is persisted
```

- **Validate, then persist.** Persistence is a *consequence* of a successful
  validation, never of a local check.
- **Test bundles, not cookies.** Load a site's complete cookie set into one isolated
  browser context and test the session as a unit.
- **Prefer UNKNOWN/INVALID over a false VALID.** A reliable validator discards rather
  than guesses.
- **Discard raw values early.** Raw cookie values live only long enough to load a
  browser context; they are never logged and never written to the database.

---

## 3. The Validation-First Flow

This is the primary lifecycle for one site/session bundle:

```text
TXT upload
   ↓
Parse cookies
   ↓
Group into one site/session bundle
   ↓
Basic validation (syntax, domain, path)
   ↓
Expiration check (drop bundles with no live cookies)
   ↓
Is there enough information to test it?   ── no ──▶  NOT_TESTABLE ──▶ discard ──▶ next
   ↓ yes
Load full cookie set into an isolated headless Chromium context
   ↓
Visit the site's configured authenticated page
   ↓
Session accepted?
   │
   ├── VALID ────▶ save to DB ────▶ show in UI ────▶ next
   │
   └── INVALID ──▶ discard ───────▶ show in UI ────▶ next
```

Key properties:

- **One bundle at a time through the expensive stage** (bounded concurrency).
- **Discard is a first-class outcome.** INVALID and NOT_TESTABLE bundles produce a UI
  row and then are dropped; nothing about them is written to the database.
- **Only the VALID branch writes to the database.**

---

## 4. Why Session Bundles, Not Individual Cookies

Do **not** validate each cookie independently.

Most cookies in a real export are analytics or preferences and have nothing to do
with authentication, for example:

```text
VISITOR_INFO1_LIVE
APC
uuid
_clck
ai_user
```

Testing those individually tells you nothing about whether a user's session is
authenticated. Worse, "this analytics cookie hasn't expired" would be a meaningless
reason to persist anything.

Authentication is a property of the **whole cookie set** for a site. Therefore:

```text
Group cookies belonging to the same site/session
        ↓
Load the COMPLETE cookie set into one isolated browser context
        ↓
Test the session as a unit
        ↓
Save the valid session/cookie set (or discard it)
```

The unit of work — queued, tested, shown in the UI, and (if valid) saved — is the
**session bundle**, keyed by registrable/target domain.

---

## 5. Recommended Stack

### Frontend

- Nuxt 4 · Vue 3 · TypeScript · Tailwind CSS v4
- Native drag/drop file upload
- Realtime progress via SSE (or polling) as bundles are validated

### Backend

Nuxt/Nitro server routes drive the API.

```text
Nuxt 4
├── Vue UI (realtime validation table)
├── Tailwind CSS
└── Nitro API
      │
      ├── Cookie parser
      ├── Expiration analyzer
      ├── Session bundler (group by site)
      ├── Site profiles
      └── Validation queue
                │
                └── Puppeteer (headless Chromium, isolated context per bundle)
                        │
                        └── SQLite  ← only validated sessions
```

### Browser validation

- Puppeteer · headless Chromium
- One isolated `BrowserContext` per **bundle**
- No visible browser window

### Persistence & infrastructure

- **SQLite** for validated results (installed: `better-sqlite3`)
- In-memory queue for the MVP; **BullMQ + Redis** for scale (installed: `bullmq`,
  `ioredis`)

---

## 6. High-Level Architecture

```text
┌───────────────────────────────────────────┐
│                 Nuxt UI                    │
│                                            │
│ Upload TXT files                           │
│ See bundles queue up                       │
│ Watch each bundle: Testing → Valid/Invalid │
│ Only valid sessions remain listed          │
└─────────────────┬──────────────────────────┘
                  │ HTTP + SSE
                  ▼
┌───────────────────────────────────────────┐
│              Nitro Server API              │
│                                            │
│ POST /api/cookies/import                   │
│ POST /api/cookies/validate  (queues work)  │
│ GET  /api/validation/stream (SSE progress) │
│ GET  /api/analysis          (valid records)│
└─────────────────┬──────────────────────────┘
                  │
        ┌─────────┴──────────┐
        ▼                    ▼
┌────────────────┐   ┌──────────────────────┐
│ Parser +       │   │ Validation queue     │
│ Bundler        │   │ (concurrency = 3)     │
│                │   │                      │
│ Netscape TXT   │   │ per bundle:          │
│ normalization  │   │  isolated context    │
│ group by site  │   │  load full cookie set│
└────────────────┘   │  visit auth URL      │
                     │  classify result     │
                     └──────────┬───────────┘
                        VALID   │  INVALID / NOT_TESTABLE
                        ▼       └──────────▶ discard (no DB write)
                ┌──────────────┐
                │   SQLite      │  ← validated sessions only
                └──────────────┘
```

---

## 7. Cookie File Format

The supplied files use the common Netscape/browser-export format. Each line has
approximately:

```text
DOMAIN  INCLUDE_SUBDOMAINS  PATH  SECURE  EXPIRATION  NAME  VALUE
```

Example:

```text
.youtube.com	TRUE	/	TRUE	1732564791	VISITOR_INFO1_LIVE	7fFJPSj2CIQ
```

parsed into:

```ts
interface ParsedCookie {
  domain: string
  includeSubdomains: boolean
  path: string
  secure: boolean
  expires: number | null
  name: string
  value: string
}
```

Do not assume every line is valid. The parser must handle: blank lines, comment
lines, `#HttpOnly_` prefixes, missing expiration values, session cookies, invalid
field counts, tabs and escaped values, very large timestamps, duplicate cookies,
domains beginning with `.`, and internationalized domains. A bad line becomes a
reported issue and is skipped — it never aborts the import.

---

## 8. Expiration Handling (Pre-Filter Only)

Expiration is used to **drop dead bundles cheaply**, not to decide persistence.

Browser exports disagree on timestamp units, so the parser normalizes rather than
blindly doing `new Date(ts * 1000)`:

```text
≤ 11 digits   → Unix seconds        (1767110445)
12–14 digits  → Unix milliseconds   (1767110445000)
15–18 digits  → WebKit microseconds since 1601 (13361487354000000)
""  / "0"     → session cookie
other         → unknown (never guessed)
```

The original string is always preserved:

```ts
interface NormalizedExpiration {
  raw: string
  unit: 'seconds' | 'milliseconds' | 'webkit' | 'none' | null
  timestampMs: number | null
  expiresAt: string | null
  status: 'expires' | 'expired' | 'session' | 'unknown'
}
```

**Bundle-level rule:** a bundle whose cookies are *all* expired has no live session
to test → mark `NO_LIVE_COOKIES` and discard. A bundle with at least one live (or
session) cookie proceeds to validation. Do not silently reinterpret suspicious
timestamps.

---

## 9. Session Bundling (Central Concept)

Before any browser work:

```text
Raw files
   ↓
Parse
   ↓
Normalize
   ↓
De-duplicate by domain|path|name
   ↓
Group by registrable/target domain   ← the bundle
   ↓
Attach a site profile (if one exists)
   ↓
Queue the bundle for validation
```

A **bundle** is:

```ts
interface SessionBundle {
  id: string
  site: string            // registrable domain, e.g. "youtube.com"
  cookies: ParsedCookie[] // the COMPLETE set for the site
  hasLiveCookie: boolean  // at least one not-expired / session cookie
  profile: SiteProfile | null
  status: BundleStatus    // see §13
}
```

Cookies for `.youtube.com`, `youtube.com`, and `www.youtube.com` belong to the same
bundle. Preserve each cookie's source domain; let Chromium enforce normal cookie
rules — do not rewrite domains.

---

## 10. Site Profiles

There is no universal "is this session valid?" URL, so each testable site needs a
profile describing how to check it:

```ts
interface SiteProfile {
  hostname: string
  validationUrl: string
  success: { type: 'url' | 'selector' | 'response' | 'custom'; value?: string }
  failure?: { urls?: string[]; selectors?: string[] }
  timeoutMs?: number
}
```

Example:

```ts
{
  hostname: "example.com",
  validationUrl: "https://example.com/account",
  success: { type: "selector", value: "[data-user-menu]" },
  failure: { urls: ["/login"] },
  timeoutMs: 15000
}
```

If a bundle has **no** profile:

```text
NOT_TESTABLE → discard (never persisted, never labelled valid)
```

The first release does not try to magically support every website. Known profile →
reliable validation; unknown site → discard, not a false positive.

---

## 11. Headless Chromium Validation

Chromium runs headlessly. For **each bundle**:

```ts
const context = await browser.createBrowserContext()
try {
  const page = await context.newPage()
  await context.setCookie(...bundle.cookies)      // the FULL set
  await page.goto(profile.validationUrl, {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  })
  // apply profile.success / profile.failure checks
} finally {
  await context.close()                            // always
}
```

Never reuse a context between unrelated bundles. A fresh context per bundle prevents
cookie, `localStorage`, `IndexedDB`, and service-worker leakage between sessions.

---

## 12. Browser Context Isolation

```text
One Chromium process
        ├── Context A → cookies A, storage A, session A
        ├── Context B → cookies B, storage B, session B
        └── Context C → cookies C, storage C, session C
```

Each bundle gets its own context; the context is destroyed after validation, taking
the raw cookie values with it.

---

## 13. Validation Lifecycle & States

Each bundle moves through a small state machine. These are the exact states the
queue and UI use:

```text
QUEUED
   ↓
PARSING / BUNDLED
   ↓
NO_LIVE_COOKIES ──▶ discard        (all cookies expired)
   ↓ (has live cookie)
NOT_TESTABLE ─────▶ discard        (no site profile)
   ↓ (testable)
TESTING            (isolated context open, page loading)
   ↓
 ┌───────────────┬────────────────┬───────────────┬───────────────┐
 ▼               ▼                ▼               ▼               ▼
VALID          INVALID        LOGIN_REQUIRED   TIMEOUT /       RATE_LIMITED /
 │             │              │                NETWORK_ERROR   BLOCKED
 │             │              │                │               │
save DB      discard        discard          discard         discard (retry later)
```

- **VALID** — the only state that writes to the database.
- **INVALID / LOGIN_REQUIRED / TIMEOUT / NETWORK_ERROR / RATE_LIMITED / BLOCKED /
  NOT_TESTABLE / NO_LIVE_COOKIES** — surfaced in the UI, then discarded. No DB write.
- Transient failures (TIMEOUT, RATE_LIMITED, NETWORK_ERROR) may be **retried** with
  backoff before final discard.

---

## 14. Realtime Queue & Progress

Do not validate hundreds of sessions at once and do not block the request.

```text
POST /api/cookies/validate
   ↓
Bundles enqueued
   ↓
Worker pool (CONCURRENCY = 3) pulls bundles
   ↓
Each bundle: open context → test → emit state change → close context
   ↓
UI receives state changes over SSE (or polling) and updates the row in place
```

- **MVP:** in-memory queue inside Nitro, `CONCURRENCY = 3`, progress over SSE.
- **Scale:** BullMQ + Redis with a dedicated Puppeteer worker; the API only enqueues
  and streams.

A progress frame looks like:

```json
{ "bundleId": "b_12", "site": "usevia.app", "status": "VALID", "finalUrl": "https://usevia.app/app" }
```

> **Interactive vs. batch.** The live pipeline (the dashboard's realtime card)
> processes bundles **one at a time** and streams each real step — basic validation,
> expiration, profile lookup, open isolated browser, load cookies, visit site, check
> auth, save — so the operator sees exactly what runs for each record before it moves
> to the next. Batch/headless runs can raise concurrency to 3+; the per-step contract
> is the same, only interleaved.

---

## 15. Discard Behavior

Discarding is explicit and observable:

- A discarded bundle **emits a UI row** (so the operator sees it was considered and
  why), then is dropped from memory.
- **No discarded bundle is ever written to SQLite.** The database is a record of
  *validated* sessions only.
- Raw cookie values of a discarded bundle are released when its context closes; they
  are never logged.

```text
INVALID / NOT_TESTABLE / NO_LIVE_COOKIES
        ↓
show one row in the UI (status + reason)
        ↓
release cookies, drop bundle
        ↓
next
```

---

## 16. Result Model (Validated Sessions Only)

The persisted unit is a **validated session**, with a metadata-only summary of the
cookies that made it work. Raw values are never stored.

```ts
interface ValidatedSession {
  id: string
  site: string                 // registrable domain
  serverStatus: "VALID"        // only VALID is persisted
  validationUrl: string
  finalUrl?: string
  httpStatus?: number
  checkedAt: string            // ISO
  cookieCount: number          // how many cookies were in the bundle
  earliestExpiry: string | null
  cookies: Array<{             // metadata only — NO value
    domain: string
    name: string
    path: string
    localStatus: "NOT_EXPIRED" | "SESSION" | "UNKNOWN"
    expiresAt: string | null
  }>
}
```

Transient, in-memory results (for the UI) may carry the non-VALID states from §13,
but those are never serialized to the database.

---

## 17. Database Persistence (SQLite)

**Only validated sessions are persisted.** Suggested schema:

```sql
-- One successfully validated session bundle.
CREATE TABLE validated_sessions (
  id            CHAR(36) PRIMARY KEY,
  site          VARCHAR(255) NOT NULL,
  validation_url VARCHAR(1024) NOT NULL,
  final_url     VARCHAR(1024) NULL,
  http_status   INT NULL,
  cookie_count  INT UNSIGNED NOT NULL DEFAULT 0,
  earliest_expiry DATETIME NULL,
  checked_at    DATETIME NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_site (site)
);

-- Metadata for the cookies in a validated session. NO value column.
CREATE TABLE validated_session_cookies (
  id            BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  session_id    CHAR(36) NOT NULL,
  domain        VARCHAR(255) NOT NULL,
  name          VARCHAR(255) NOT NULL,
  path          VARCHAR(255) NOT NULL DEFAULT '/',
  local_status  ENUM('NOT_EXPIRED','SESSION','UNKNOWN') NOT NULL,
  expires_at    DATETIME NULL,
  CONSTRAINT fk_vsc_session FOREIGN KEY (session_id)
    REFERENCES validated_sessions(id) ON DELETE CASCADE,
  INDEX idx_session (session_id)
);

-- Site profiles that describe how to test each site.
CREATE TABLE site_profiles (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  hostname VARCHAR(255) NOT NULL UNIQUE,
  validation_url VARCHAR(1024) NOT NULL,
  success_type ENUM('url','selector','response','custom') NOT NULL DEFAULT 'selector',
  success_value VARCHAR(512) NULL,
  failure_urls TEXT NULL,
  failure_selectors TEXT NULL,
  timeout_ms INT UNSIGNED NOT NULL DEFAULT 15000
);
```

Never add a cookie `value` column. If persistent raw storage is ever required, it
must be encrypted at rest and justified explicitly.

> **Implementation note (current code):** the shipped Phase-1 build persists local
> *analysis* metadata (`analysis_runs` / `cookie_records`) so history works before
> Puppeteer exists. When Phase 2 lands, persistence moves behind the VALID gate and
> these tables are superseded by `validated_sessions` above. Connection details:
> `server/utils/db.ts`, config in `runtimeConfig.db` (env `NUXT_DB_*`).

---

## 18. Realtime UI

The dashboard is operational and updates in place as bundles are validated.

```text
| Domain           | Status    | Result           | Expires      |
| ---------------- | --------- | ---------------- | ------------ |
| youtube.com      | ● Testing | —                | —            |
| usevia.app       | ✓ Valid   | Session accepted | May 29, 2025 |
| active-agent.com | ✕ Invalid | Discarded        | —            |
| furgonetka.pl    | ● Testing | —                | —            |
```

- Rows appear as bundles are formed and stream through TESTING → VALID/INVALID.
- **Valid** rows persist and stay listed (they are in the DB).
- **Invalid / discarded** rows are shown with their reason, then fade out — they are
  not in the DB and will not reappear on reload.
- Cookie **values are never shown in full** — mask by default, reveal only where
  genuinely needed.

Before validation, a lightweight local triage view (expiration/session/unknown
counts, grouped by domain) helps the operator decide what to validate.

---

## 19. API Design

```http
POST /api/cookies/import        # multipart TXT → parsed + bundled (metadata)
POST /api/cookies/validate      # start validation of selected bundles → { jobId }
GET  /api/validation/stream     # SSE stream of bundle state changes
GET  /api/validation/:jobId     # poll fallback: progress snapshot
GET  /api/analysis              # list persisted VALIDATED sessions
GET  /api/analysis/:id          # one validated session + cookie metadata
DELETE /api/analysis/:id        # remove a stored session
```

Progress snapshot:

```json
{
  "status": "running",
  "total": 40,
  "tested": 18,
  "valid": 7,
  "discarded": 11
}
```

---

## 20. Concurrency

```text
100 bundles
     ↓
queue
     ↓
3 isolated contexts at a time
     ↓
results stream to UI; valid → DB
```

Start at `CONCURRENCY = 3`, then measure. Bounded concurrency limits RAM/CPU, avoids
accidental rate-limiting, and keeps Chromium stable.

---

## 21. Security & Privacy

Cookie values are credentials — treat them like passwords.

**Never:** log full values · put values in URLs · send values to the frontend
unnecessarily · store raw values in the database · commit cookie files · include
values in analytics or error reports.

**Lifecycle:**

```text
Upload → parse in server → bundle → load into context for the test → close context
       → keep ONLY validated-session metadata → discard everything else
```

Persisted for a valid session: `site`, cookie `domain` / `name` / `path` /
`local_status` / `expires_at`, and validation metadata. Nothing else.

For the first version: no accounts, no permanent raw-cookie storage, no third-party
cookie API, temporary processing only.

---

## 22. Status Vocabulary

Use precise, distinct terms so a local check is never confused with a server result.

| Colour | Term | Meaning |
| ------ | ---- | ------- |
| Green | **SESSION VALID** | Headless validation succeeded — persisted. |
| Amber | **NOT EXPIRED** | Local timestamp is live; **not** validated, not saved. |
| Red | **EXPIRED** / **INVALID** | Cookie expired, or site rejected the session. |
| Grey | **NOT TESTABLE** | No site profile — discarded. |
| Orange | **UNKNOWN** | No reliable answer — discarded. |

"NOT EXPIRED" is amber, never green. Green is reserved for a validated session.

---

## 23. Phases

### Phase 1 — Local triage (shipped)

Nuxt 4, Tailwind, TXT upload, Netscape parser, timestamp normalization, expiration
analysis, domain grouping, search/filter, masked values, JSON/CSV export. No
Puppeteer. Persists local analysis metadata for history (interim — see §17 note).

### Phase 2 — Validation-first pipeline (primary target)

Session bundling → site profiles → in-memory validation queue (`CONCURRENCY = 3`) →
isolated Puppeteer context per bundle → realtime SSE progress → **persist only VALID
sessions** → discard the rest.

### Phase 3 — Scale

BullMQ + Redis, dedicated Puppeteer worker, concurrent validation, retry policies,
job cancellation, richer validated-session history in SQLite.

Do not start with Redis/BullMQ. First milestone: **upload → parse → bundle →
validate one known site → persist only if valid → show in realtime UI.**

---

## 24. Testing Strategy

**Parser:** normal / secure / domain / host-only / session / expired / future /
invalid / comment / `#HttpOnly_` / large timestamp / duplicate.

**Expiration:** Unix seconds / milliseconds / WebKit microseconds / zero / missing /
invalid.

**Bundling:** cookies across `.site`, `site`, `www.site` collapse to one bundle;
all-expired bundle → `NO_LIVE_COOKIES`; profile-less bundle → `NOT_TESTABLE`.

**Validation:** valid authorized session → VALID → one DB row; invalid session →
discard, zero DB rows; login redirect → LOGIN_REQUIRED → discard; timeout / network
failure / rate limit → discard (with retry). Use only accounts/environments you
control — never real third-party credentials.

---

## 25. Definition of Done

- [ ] Multiple TXT files upload and parse; invalid lines are reported, never fatal.
- [ ] Timestamps normalized safely; suspicious values are not guessed.
- [ ] Cookies de-duplicated and grouped into per-site **session bundles**.
- [ ] All-expired bundles are dropped before any browser work.
- [ ] Bundles without a site profile are marked NOT_TESTABLE and discarded.
- [ ] Each testable bundle is validated in its **own isolated** Chromium context.
- [ ] The **complete** cookie set is loaded before testing — not individual cookies.
- [ ] Validation states stream to the UI in realtime (Testing → Valid/Invalid).
- [ ] **Only VALID sessions are written to SQLite**; invalid/discarded never are.
- [ ] Raw cookie values are never logged, never stored, and masked in the UI.
- [ ] Browser contexts are destroyed after every validation.
- [ ] "Not expired" is never shown or stored as "session valid".

---

## 26. Final Principle

```text
LOCAL COOKIE STATUS      (cheap pre-filter)
        +
SESSION VALIDATION       (the real test, on the whole bundle)
        =
PERSISTENCE DECISION     (save only what validated; discard the rest)
```

Validate sessions, not cookies. Persist proof, not potential. Prefer discarding a
session over falsely claiming it is valid.
