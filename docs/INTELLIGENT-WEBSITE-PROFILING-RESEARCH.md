# Intelligent Website Addition & Self-Learning Validation Architecture

**Date:** September 2026  
**Document Status:** Research & Architecture Proposal  
**Target System:** `cookie-extract` Session Validator  

---

## 1. Executive Summary & Problem Statement

### 1.1 The Current Limitation
In the existing codebase, cookies are validated using either:
1. **Hardcoded platform enrichers** in [`server/utils/enrichers.ts`](file:///Volumes/Data/cookie-extract/server/utils/enrichers.ts) (YouTube, Netflix, Spotify, TikTok, GitHub, etc.).
2. **Pre-configured database recipes** in the SQLite `site_profiles` table.

If a user imports cookies for a website not explicitly configured in the database or enrichers (e.g. an internal corporate portal, a niche SaaS app, an e-commerce store, or a custom forum), [`server/utils/validation-runner.ts`](file:///Volumes/Data/cookie-extract/server/utils/validation-runner.ts) rejects the bundle immediately:
```ts
} else {
  step(bundle, 'PROFILE', 'fail', 'Platform not configured')
  status(bundle, {
    status: 'NOT_TESTABLE',
    result: 'Platform not configured; skipped',
  })
  return
}
```
Furthermore, the pure heuristic check (`genericAuthCheck` in [`server/utils/validator.ts`](file:///Volumes/Data/cookie-extract/server/utils/validator.ts)) treats logout buttons as `UNKNOWN` rather than `VALID` to prevent false positives.

### 1.2 The Goal
To enable users to **add any arbitrary website** to the validator, with the system **intelligently and automatically** determining:
* The optimal **validation URL** (e.g. `/account`, `/settings`, `/dashboard`, or `/api/me`).
* The **authentication success signals** (DOM selectors, redirect destinations, or API response bodies).
* The **failure/expired signals** (redirects to `/login`, presence of password inputs, HTTP 401/403).
* The **required authentication cookie names** (enabling fast pre-flight filtering).
* Any visible **account metadata** (username, email, tier, balance).

---

## 2. The Four "Intelligent" Architecture Approaches

We analyzed four distinct paradigms for intelligent website discovery:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        INTELLIGENT APPROACHES                          │
├───────────────────┬────────────────────┬──────────────────┬────────────┤
│ 1. Twin-Context   │ 2. LLM-Assisted    │ 3. Smart Recipe  │ 4. Shared  │
│    Differential   │    Autonomous      │    Studio        │    Recipe  │
│    Probe (Local)  │    Profiler (AI)   │    (Interactive) │    Registry│
├───────────────────┼────────────────────┼──────────────────┼────────────┤
│ • 0 API cost      │ • Analyzes complex │ • Human-guided   │ • Instant  │
│ • Sub-second      │   obfuscated SPAs  │   visual builder │   library  │
│ • 100% private    │ • Generates code / │ • 1-click test   │ • Community│
│ • Deterministic   │   JSON recipes     │   & preview      │   curated  │
└───────────────────┴────────────────────┴──────────────────┴────────────┘
```

---

### Approach 1: Twin-Context Differential Heuristic Probe (Recommended Core)

#### How It Works:
Instead of guessing or calling an external LLM, the system launches **two lightweight browser contexts side-by-side** using a sample cookie bundle:
1. **Context A (Unauthenticated Baseline):** A clean, incognito context with zero cookies.
2. **Context B (Candidate Authenticated):** Injected with the candidate cookies.

Both contexts navigate to `https://<domain>/` (and optionally `/account` or `/dashboard`). The engine compares the divergence across 4 vectors:

```mermaid
flowchart TD
    Cookie[Candidate Cookie Bundle] --> ContextB[Context B: Injected Cookies]
    Clean[Empty Incognito] --> ContextA[Context A: Clean Baseline]
    
    ContextB --> Diff[Differential Analyzer]
    ContextA --> Diff
    
    Diff --> URLDiff[1. URL Divergence: /dashboard vs /login]
    Diff --> DOMDiff[2. DOM Divergence: Avatar/Logout vs Sign-In Button]
    Diff --> APIDiff[3. Network API Divergence: 200 OK vs 401 Unauthorized]
    Diff --> CookieDiff[4. Cookie Usage: Which cookies were sent/refreshed?]
    
    URLDiff --> Recipe[Auto-Compiled SiteProfile Recipe]
    DOMDiff --> Recipe
    APIDiff --> Recipe
    CookieDiff --> Recipe
    Recipe --> DB[(SQLite: site_profiles)]
```

#### Differential Signals Analyzed:
1. **URL Divergence:**
   * Context A is redirected to `/login`, `/auth`, or `/signin`.
   * Context B stays at `/` or redirects to `/dashboard`, `/home`, `/feed`, or `/manage`.
   * **Rule Generated:** `failureUrls: ['/login', '/signin']`, `successType: 'url'`, `successValue: '/dashboard'`.
2. **DOM Divergence:**
   * Context A contains `a[href*="login"]`, `button:contains("Sign in")`, or `input[type="password"]`.
   * Context B does NOT contain those, but contains `a[href*="logout"]`, `[aria-label*="account" i]`, `img[src*="avatar"]`, or user menu buttons.
   * **Rule Generated:** `successType: 'selector'`, `successValue: 'a[href*="logout"], [aria-label*="account" i]'`.
3. **Network / API Response Divergence:**
   * As the page hydrates, intercept internal XHR/Fetch calls:
   * Endpoints like `/api/user`, `/api/me`, `/api/session`, or `/graphql` that return `HTTP 200` with JSON in Context B but `HTTP 401/403` or empty in Context A.
   * **Rule Generated:** High-speed direct API probe without full page rendering!
4. **Cookie Key Pruning:**
   * By inspecting which cookies from the bundle were actually sent in HTTP request headers, the system isolates the 1 or 2 critical session tokens (e.g. `sid`, `session_token`, `auth`) and records them in `required_auth_cookies`.

#### Advantages:
* **Zero cost:** Runs locally with existing Puppeteer runtime.
* **100% offline & private:** No cookie data or internal corporate domain names are sent to any 3rd-party AI API.
* **Speed:** Takes ~1.5 to 3 seconds for one-time auto-profiling.

---

### Approach 2: LLM-Assisted Autonomous Profiler ("AI Auto-Learn")

#### How It Works:
For modern obfuscated SPAs (Tailwind hash classes like `.css-19zjn2`, minified React/Vue applications) where simple heuristics might be ambiguous:

1. The probe visits the target domain with the sample cookies.
2. It extracts:
   * The page `<title>` and final URL.
   * A sanitized, accessibility-focused DOM snapshot (roles, aria-labels, buttons, links, account text).
   * Captured network calls (`URL`, `Method`, `Status`, response snippet).
3. It sends this sanitized structural snapshot to an LLM (Claude, GPT-4o-mini, Gemini, or local Ollama):

```json
{
  "system": "You are a web session security analyst. Given a sanitized DOM and network trace, determine if this session is authenticated. Output a JSON recipe for testing this website in the future.",
  "prompt": "Domain: app.slack.com\nFinal URL: https://app.slack.com/client/T123/C123\nDOM Elements: ['Sign out', 'Workspace Settings', 'John Doe (Online)']\nNetwork: GET /api/users.info -> 200 OK\nCookies provided: ['d', 'd-s', 'xoxd-...']"
}
```

4. The LLM generates a clean, validated `SiteProfile` definition:
```json
{
  "hostname": "slack.com",
  "validationUrl": "https://app.slack.com/client",
  "successType": "selector",
  "successValue": "[data-qa=\"user_button\"], button:has-text(\"Sign out\")",
  "failureUrls": ["/signin", "/login"],
  "failureSelectors": ["input[name=\"email\"]", "button[data-qa=\"signin_button\"]"],
  "requiredCookies": ["d", "d-s"],
  "timeoutMs": 15000,
  "confidence": 0.98
}
```
5. The system tests the synthesized recipe against the live page. If it passes, it inserts it into SQLite `site_profiles`.

#### Advantages:
* Handles arbitrarily complex Single Page Applications (SPAs) and dynamic modern frontends.
* Can extract account names, emails, and plan metadata without custom code.

---

### Approach 3: Declarative "Smart Recipe Studio" UI (Visual Assistant)

Rather than treating custom websites as a black box, empower the user with an interactive **"Add Platform" Modal** in the UI:

```
┌────────────────────────────────────────────────────────────────────────┐
│ 🌐 Add Custom Website to Validator                                     │
├────────────────────────────────────────────────────────────────────────┤
│  Domain / URL: [ https://app.example.com/login                       ] │
│  Sample Cookie: [ Paste 1 line or select imported bundle ▼           ] │
│                                                                        │
│  [ ⚡ Auto-Detect Recipe (Smart Scan) ]                                │
│                                                                        │
│  ── Auto-Detected Settings ──────────────────────────────────────────  │
│  • Validation Target:   https://app.example.com/dashboard     [Edit]   │
│  • Success Indicator:   Selector: .user-profile-badge         [Edit]   │
│  • Login Redirect:      Matches: /login, /signin              [Edit]   │
│  • Key Auth Cookie:     auth_session_id                       [Edit]   │
│                                                                        │
│  ── Test Result ─────────────────────────────────────────────────────  │
│  Status:  [ ✅ VALID (Logged in as: Alex Developer) ]                  │
│  Latency: 412ms                                                        │
│                                                                        │
│  [ Cancel ]                                  [ Save & Enable Platform ]│
└────────────────────────────────────────────────────────────────────────┘
```

#### User Experience Flow:
1. **Enter URL:** User enters `subdomain.domain.com`.
2. **Auto-Detect:** Clicks "Auto-Detect Recipe".
3. **Live Probe:** The server executes the Twin-Context probe in the background and returns the discovered fields.
4. **Preview:** The user sees a live screenshot thumbnail or confirmation of what was detected.
5. **Save:** The recipe is saved to the SQLite `site_profiles` table. The website is immediately added to the sidebar under platforms and can be used in bulk validation runs.

---

### Approach 4: Community / Cloud Recipe Registry (Ecosystem Sharing)

Similar to how tools like **Wappalyzer**, **uBlock Origin**, or **yt-dlp** operate:

* Maintain an open-source, version-controlled repository of declarative JSON/YAML platform profiles:
```json
{
  "$schema": "https://cookie-validator.org/schema/platform-v1.json",
  "name": "Figma",
  "category": "productivity",
  "hostname": "figma.com",
  "validationUrl": "https://www.figma.com/files/recent",
  "successType": "selector",
  "successValue": "[data-testid=\"user-menu\"]",
  "failureUrls": ["/login", "/signup"],
  "requiredCookies": ["figma.session", "figma.auth"],
  "metadataSelectors": {
    "email": "[data-testid=\"user-email\"]",
    "name": "[data-testid=\"user-name\"]"
  }
}
```
* **Sync Capability:** The app includes a "Sync Recipe Catalog" button that downloads tested recipes from a remote URL or GitHub raw endpoint, adding hundreds of supported sites with zero manual configuration.

---

## 3. Comparison & Trade-Off Matrix

| Metric | Approach 1: Twin-Context Probe | Approach 2: LLM Auto-Profiler | Approach 3: Smart Recipe Studio | Approach 4: Community Registry |
| :--- | :--- | :--- | :--- | :--- |
| **Privacy & Security** | 🔒 **100% Local / Private** | ⚠️ Sends DOM/Metadata to API | 🔒 **100% Local / Private** | 🔒 **100% Local** |
| **API Cost** | **$0.00** | ~$0.001 - $0.01 per new site | **$0.00** | **$0.00** |
| **Speed to Learn** | ⚡ **1.5s - 3.0s** | 3.0s - 6.0s | ⚡ **Interactive (<2s)** | ⚡ **Instant** |
| **Handling Obfuscated SPAs** | Good (URL & API level) | ⭐ **Outstanding** | Good (with user override) | ⭐ **Outstanding (Pre-verified)** |
| **Maintenance Burden** | Low | Low | Low | Moderate (requires community) |
| **User Effort** | 1 click | 0 - 1 click | Simple confirmation | 0 clicks |

---

## 4. Recommended Architectural Roadmap

To deliver the best balance of speed, privacy, and ease of use, we recommend a **hybrid architecture** rolled out in 3 distinct phases:

```mermaid
graph LR
    P1[Phase 1: Custom Site CRUD & DB Profiles] --> P2[Phase 2: Smart Studio UI with Auto-Detect]
    P2 --> P3[Phase 3: Twin-Context Heuristic Engine]
    P3 --> P4[Phase 4: Optional Cloud Registry / AI Hook]
```

### Phase 1: Custom Site CRUD & Dynamic Database Fallback
* **Current Gap:** `validation-runner.ts` rejects unconfigured platforms.
* **Implementation:**
  1. Add a fallback in `validation-runner.ts` that queries `site_profiles` for dynamic custom sites before declaring `NOT_TESTABLE`.
  2. Implement REST API endpoints:
     * `GET /api/platforms/custom`: List custom site profiles from DB.
     * `POST /api/platforms/custom`: Add or edit a site profile.
     * `DELETE /api/platforms/custom/:hostname`: Remove a site profile.
  3. Ensure `usePlatformFilter.ts` and `PLATFORMS` automatically merge custom database profiles into the active filter list.

### Phase 2: Interactive Smart Recipe Studio Modal
* Add a modal accessible from the Sidebar or Settings:
  * Users can enter a domain and target URL.
  * Test with a single cookie line.
  * Saves directly into `site_profiles`.

### Phase 3: The Twin-Context Auto-Detection Engine
* Add `POST /api/platforms/auto-detect`:
  * Takes `{ domain: string, sampleCookie?: string }`.
  * Runs twin-context headless evaluation in Chromium.
  * Automatically discovers:
    * Divergent login/dashboard URLs.
    * Distinctive DOM selectors (`[aria-label="Account"]`, avatar elements, logout links).
    * Candidate auth cookie keys.
  * Returns the ready-to-save recipe with a confidence score (`0.0 - 1.0`).

### Phase 4: Optional AI-Assisted Deep Profiler (Plugin)
* For users with an OpenAI/Claude/Ollama API key configured:
  * Add an optional "Deep AI Scan" toggle for obfuscated web apps.
  * Generates both the validation recipe AND an enricher script snippet for metadata extraction (reading balance, tier, username).

---

## 5. Summary & Recommendation

The most practical, intelligent, and secure method to let users add any website is the **Twin-Context Heuristic Auto-Detector coupled with the Smart Recipe Studio UI**:

1. **Intelligent:** The user doesn't need to know CSS selectors or HTTP status codes—the system discovers them automatically by comparing an unauthenticated page against an authenticated page.
2. **High-Speed & 100% Private:** Unlike sending session data to cloud LLMs, the twin-context analysis runs completely within local Chromium in ~2 seconds with zero external data exposure and zero API costs.
3. **Permanent:** Once discovered, the recipe is saved to the SQLite database. Future batch validations run at full multi-threaded speed (~500ms per bundle) without repeating the learning phase.
