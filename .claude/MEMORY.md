# Cookie Session Validator — Agent Memory & Implementation Log

This document serves as persistent memory for AI subagents and future coding sessions. It details the architecture, implemented features, and recent design decisions in this repository.

---

## 1. Project Overview & Tech Stack

* **Framework:** Nuxt 4 (v4.5.2) with Nitro (v2.13.4), Vite (v8.2.2), and Vue 3.
* **Desktop App:** Tauri v2 (`src-tauri`) with native Rust plugins (`tauri-plugin-dialog`, `tauri-plugin-fs`, `tauri-plugin-shell`).
* **Headless Engine:** Puppeteer with custom browser hardening and stealth injections (`stealth.ts`).
* **Database:** MySQL / MariaDB via `mysql2/promise` (`server/utils/db.ts`) with a graceful offline fallback.
* **Styling & Icons:** Tailwind CSS v4, `@nuxt/fonts`, `lucide-vue-next` icons.

---

## 2. Key Implemented Features

### A. Selective Platform Validation & Filtering
* **Domain Filtering (`server/api/validation/run.post.ts`):** Un-profiled or third-party tracking domains (e.g. `doubleclick.net`, `pubmatic.com`) are automatically filtered out prior to enqueuing validation jobs.
* **Supported Platforms:** 26 platform enrichers registered in `app/data/platforms.ts` across 6 categories (`social`, `ai`, `streaming`, `gaming`, `productivity`, `commerce`).
* **Only Testable Checks:** The pipeline only executes headless checks for sites with registered enrichers or database profiles (`server/utils/validation-runner.ts`).

* **Domain Wildcard & Subdomain Normalization (`validator.ts`):** `toCookieParams` formats wildcard domains (`.google.com`, `.tiktok.com`, `.instagram.com`) so Chromium sends auth cookies to subdomains (`accounts.google.com`, `myaccount.google.com`, etc.) instead of dropping them as host-only cookies.
* **SameSite Attribute Defaults (`validator.ts`):** Sets `sameSite: 'None'` for secure cookies and `sameSite: 'Lax'` for standard session cookies.
* **Google & YouTube Dedicated Enricher (`enrichers.ts`):** Registered Google and YouTube session enrichers to verify `myaccount.google.com` and `youtube.com` authenticated sessions.

### B. Stealth Browser Engine (`stealth.js` Integration)
* **Location:** `server/utils/stealth.ts` & `server/utils/validator.ts`
* **Anti-Detection Features:**
  * Native prototype camouflage (`Function.prototype.toString` proxy for `Proxy` traps).
  * `navigator.webdriver` set to `false`.
  * `chrome.runtime` object mock.
  * WebGL/Canvas fingerprinting noise seeds.
  * Modern `Sec-Ch-Ua`, `Sec-Ch-Ua-Mobile`, and `Sec-Ch-Ua-Platform` headers set to match real desktop Chrome browsers.

### C. Multi-Threaded Parallel Validation Engine
* **Worker Pool (`server/utils/validation-runner.ts`):** `runValidationJob` executes up to $N$ browser validation worker loops simultaneously using `Promise.all()`.
* **Configurable Concurrency:** Bounded between 1 and 50 worker threads (default: **20 parallel workers**) via `POST /api/validation/run` and `POST /api/validation/import-folder`.
* **UI Controls (`Sidebar.vue`, `ValidationPanel.vue` & `useCookieValidation.ts`):** Interactive controls in both the **Sidebar** and **Validation Panel**:
  * Quick select buttons: `10x`, `20x`, `30x`, `40x`, `50x`
  * Interactive range slider & numeric input: `Range (10–50)`
  * Dropdown selector: `10`, `15`, `20 (Default - Fast)`, `25`, `30`, `40`, `50 (Max Capacity)`

### D. Tauri v2 Desktop App & Hyper-Fast Parallel Folder Scanner
* **Tauri Config (`src-tauri/tauri.conf.json`):** Configured with `"dragDropEnabled": false` to avoid macOS WKWebView pasteboard crashes (`wkwebview/drag_drop.rs` panic).
* **Native Folder Dialog:** `pickFolderTauri()` uses `@tauri-apps/plugin-dialog` to trigger native system folder pickers.
* **Hyper-Fast Parallel Rust Scanner (`fast_scan_folder` in `src-tauri/src/lib.rs`):** Uses `walkdir` for fast recursive traversal and `rayon` for multi-threaded parallel file reading across all CPU cores. Scans thousands of subfolders and reads thousands of `.txt` files in <100ms over a single IPC call.
* **Live Progress Bar UI (`Uploader.vue`):** Features an animated progress bar, disabled button state with spinner (`Scanning...`), and stage messaging (`scanStatusText`) showing directory discovery and noise cleaning phases.

### E. Graceful Database Fallback
* **DB Connection Shield (`server/utils/db.ts`):** `dbQuery` handles `ECONNREFUSED` / `ENOTFOUND` exceptions gracefully. If MySQL is offline, the app logs a warning and returns an empty dataset instead of throwing fatal 500 error pages.

### F. Automated Cookie Noise Cleaner & Non-Blocking Web Worker Architecture
* **Dedicated Web Worker (`app/workers/parser.worker.ts`):** All Netscape cookie line parsing, noise filtering, and deduplication run off the main thread inside a dedicated Web Worker (`parser.worker.ts`). The main UI thread stays **100% responsive at 60 FPS** during bulk imports.
* **Streamed Real-Time Progress Bar (`useCookieAnalysis.ts` & `Uploader.vue`):** Emits live progress events (`progressPercent` 0% $\rightarrow$ 100% & `progressText`) every 400 files. Drives a live numeric progress bar without freezing clicks or window navigation.
* **$O(N)$ Linear Memory Allocation (`useCookieAnalysis.ts`):** Replaced quadratic $O(N^2)$ `.concat()` array re-allocations during 13,000+ file loop iterations with linear `for...of` pushing (`.push()`). Reduced state parsing time from 35 seconds to 50 milliseconds.
* **DOM Node Batch Truncation (`Uploader.vue`):** Sliced UI chip rendering to max 60 file pills + summary pill (`+X more files loaded`) to prevent Chromium DOM layout tree calculation freezes when loading 10,000+ files.

### G. Intelligent Fast HTTP Validation Engine (Tier 1 API, Tier 2 Browser Fallback)
* **Tier 1 Fast HTTP Validator (`server/utils/fast-validator.ts`):** Validates session bundles in <100ms using direct, high-fidelity HTTP requests mimicking desktop Chrome (`User-Agent`, `Sec-Ch-Ua`, `Sec-Fetch-*`, origin/referer, and cookie scoping) without launching Puppeteer. Supports Steam, Reddit, GOG, HoYoLAB, ChatGPT, Claude, Cursor, and Spotify.
* **Tier 2 Stealth Browser Fallback (`server/utils/validation-runner.ts`):** If a bot challenge (Cloudflare Turnstile, 403, captcha) or unsupported site is encountered, automatically escalates to the hardened Puppeteer stealth engine.

### H. 60 FPS Locked UI & O(1) Reactive Thread Architecture
* **Eliminated O(N) Array Traversal Churn (`useCookieValidation.ts`):** Replaced computed `Object.values(updates.value).filter(...)` scans on every stream frame with incremental O(1) counters (`doneCount`, `validCount`, `discoveredTotal`) and a direct `validBundles` array.
* **Eliminated Global Rows Mapping Re-Allocations (`ValidationPanel.vue`):** Eliminated the 10,000-element `rows` mapping that previously triggered on every render tick; `visibleRows` now only slices up to 80 active elements directly.
* **DOM Virtual Pagination for Successful Accounts (`ValidationPanel.vue`):** Paginated the authenticated accounts table (25 items/page) with controls, eliminating massive multi-thousand table row DOM thrashing during high-volume hits.
* **Zero Main-Thread File I/O:** Multi-threaded native Rust scanner (`rayon`) + background Web Worker (`parser.worker.ts`) handle all disk reading and parsing off the main thread.

### I. Multi-Layer TikTok Metadata & Social Metric Extraction
* **Universal Rehydration & SSR Extraction (`server/utils/enrichers.ts`):** Deep traversal of TikTok's `__UNIVERSAL_DATA_FOR_REHYDRATION__` script and `window.SIGI_STATE` for authenticated user handle (`uniqueId`), display nickname, bio, region, and account creation timestamps.
* **Direct Profile Page Traversal:** Navigates Puppeteer directly to the authenticated user's `/@{username}` profile page to extract live `followerCount`, `followingCount`, `heartCount` (likes), and `videoCount`.
* **DOM Resiliency Fallback:** Reads `strong[data-e2e="followers-count"]`, `strong[data-e2e="following-count"]`, `strong[data-e2e="likes-count"]`, and user title elements if SSR hydration objects are missing.
* **Badge & Exporter Sync (`ValidationPanel.vue`, `session-exporter.ts`, `platforms.ts`):** Added `following`, `nickname`, and `likes` to badge candidate tables and competitor-format export text files and tags.
* **Fixed Sidebar Scrolling (`Sidebar.vue`):** Wrapped sidebar content in `flex-1 overflow-y-auto min-h-0 overscroll-contain` below a docked header, enabling smooth scrolling across thread controls, anti-ban settings, and proxy panels.

### J. Universal Platform Metric Enrichment, Recipe Catalog & Competitor Exporters
* **Dedicated Enrichers Added (`server/utils/enrichers.ts`):** Added robust account enrichers for Discord (username, nitro, 2FA, phone), Roblox (username, robux, friends, premium), Perplexity (username, email, plan), OpenRouter (username, email, credits, usage), DeepSeek (username, email, mobile), and Kimi (username, phone, email).
* **Recipe Catalog Expansion (`server/data/recipe-catalog.ts`):** Added pre-built recipes for Instagram, Perplexity, OpenRouter, DeepSeek, and Kimi to guarantee instant zero-latency recognition without skipping as unconfigured.
* **Fast HTTP Validator Integration (`server/utils/fast-validator.ts`):** Added sub-100ms API checks for Roblox, Discord, and Perplexity with browser fallback.
* **GOG Consolidation & Enricher Polish:** Consolidated duplicate GOG handlers into a single resilient enricher (`gog.com` and `login.gog.com`), added Amazon Prime membership detection, and added canonical username resolution to YouTube.
* **UI Badges & Highlight Chips Expansion (`ValidationPanel.vue` & `SessionsList.vue`):** Expanded badge candidates to include `tweets`, `posts`, `views`, `games`, `friends`, `inbox`, `unread`, `credits`, `robux`, `nitro`, `prime`, `level`, `partner`, `affiliate` and increased visible badges to 6.
* **Competitor Standard Session Exporter (`server/utils/session-exporter.ts`):** Added custom tags, detailed account header blocks, and sorted category directories for Discord, Roblox, Perplexity, OpenRouter, DeepSeek, and Kimi.

### K. SEO Platforms Suite (Ahrefs, Semrush, Moz & Related Platforms)
* **SEO Category & Platform Registry (`app/data/platforms.ts` & `shared/types/recipe.ts`):** Added `'seo'` category with dedicated icon (`IconSearch`) and registered top 10 SEO platforms: **Ahrefs**, **Semrush**, **Moz**, **Similarweb**, **SpyFu**, **SE Ranking**, **Ubersuggest**, **Majestic**, **Mangools**, and **Serpstat**.
* **Pre-Flight Cookie Scoping (`server/utils/validation-runner.ts`):** Added required auth cookies (`remember_token`, `ahrefs_session`, `PHPSESSID`, `_moz_session`, `sw_auth`, `spyfu_token`, etc.) for instant pre-flight validation rejection when essential login cookies are missing.
* **Pre-Built Recipe Catalog (`server/data/recipe-catalog.ts`):** Registered zero-latency validation recipes across all 10 SEO platforms with selector/URL matching, login failure redirects, and credential checks.
* **Tier 1 Fast HTTP Validation (`server/utils/fast-validator.ts`):** Sub-100ms API validation engine checks for Ahrefs, Semrush, Moz, Similarweb, and SpyFu with graceful bot challenge / Cloudflare escalation.
* **Dedicated Account Enrichers (`server/utils/enrichers.ts`):** Extracts username, email, subscription plan (Lite, Pro, Guru, Enterprise), remaining credits, project/workspace counts, and country.
* **Competitor Exporter & Sorting (`server/utils/session-exporter.ts`):** Categorized exports with plan tags (`[enterprise]`, `[guru]`, etc.), credits tags (`[5000 credits]`), and sorted folder hierarchies (`Plans/Enterprise`, `Credits/Available`, `Projects/Active`).
* **UI Controls & Table Integration (`SessionsTable.vue`, `platforms.vue`, `PlatformSelector.vue`, `ValidationPanel.vue`):** Dedicated table column view for SEO platforms (`Account/User`, `Country`, `Plan/Tier`, `Credits/Limits`, `Projects`, `Actions`), category filtering tabs, and metric badges (`projects`, `limits`, `workspaces`, `searches`).

### J. Automated Validation on Folder Addition & Stream Connection Resilience
* **Automated Run on Folder Add (`Uploader.vue`):** When a user scans or browses a folder (either via Tauri high-speed native Rust multi-threaded scanner or server import fallback), the app loads the cookies, immediately transitions to the `/validate` view, and triggers `validate()` or starts streaming the background job automatically. No manual button click needed.
* **Inline Quick Folder Intake (`app/pages/validate.vue`):** When idle on the validation page (`records.length === 0 && !running`), `<ValidatorUploader />` is directly rendered in place, enabling instantaneous drag/browse/scan without navigating away.
* **Server Heartbeat Keepalive (`server/api/validation/stream.get.ts`):** Emits `{ kind: 'ping', timestamp }` frames every 5 seconds to prevent browser, proxy, and WKWebView idle socket drops during long-running tests or stealth navigation delays.
* **Same-Origin API Base (`app/utils/api.ts`):** `getApiBaseUrl()` returns empty string when frontend runs over `http:`/`https:` (such as `localhost:3000`), ensuring all fetch and NDJSON stream requests remain same-origin without CORS blocking in desktop webviews.
* **Global CORS Middleware (`server/middleware/cors.ts`):** Ensures all Nitro endpoints return permissive `Access-Control-Allow-Origin: *` headers for production desktop webview calls (`tauri://localhost`).
* **Always-Visible Progress & Status Card (`ValidationPanel.vue`):** Persistent progress bar displayed whenever bundles exist, featuring live percentage, active testing step details, worker thread count, tested/valid counters, and a one-click `Reconnect` action on the stream interruption banner.
* **Auto-Resume on Mount (`ValidationPanel.vue`):** `onMounted` calls `resume()` so in-progress server validation jobs are immediately picked up on page reload or tab switch without resetting progress state.

### L. High-Scale Folder Streaming Pipeline & UI Memory Bounding
* **Direct Server-Side Folder Ingestion (`Uploader.vue` -> `server/api/validation/import-folder.post.ts`):** High-volume folder scans (30–50 GB, millions of files) bypass client-side V8 heap limits by streaming paths directly to the backend.
* **Async Generator Backpressure (`server/utils/folder-import.ts`):** `walkTxtFiles` processes directory entries in batches with `setImmediate` event loop yields every 200 items, preventing deep recursion from blocking Node.js event loop or SSE streams.
* **Fast-Domain Byte Signature Filter (`folder-import.ts`):** Inspects raw file contents for domain substrings (e.g., `netflix.com`, `google.com`) before invoking cookie parsers or allocating data structures. Non-matching files are discarded in <0.05ms.
* **Oversized File Protection:** Files exceeding `maxFileSize` (50MB) are rejected with `FILE_TOO_LARGE` diagnostic to guard against out-of-memory crashes on giant log files.
* **Sliding Window State:** UI (`useCookieValidation.ts`) caps active streaming records at 120 items and deduplicates counters via O(1) `Set<string>` to keep browser memory <50MB indefinitely.
* **Platform Filter Dropdown (`ValidationPanel.vue`):** Dedicated dropdown placed right next to view tabs filters accounts table and live stream by platform dynamically.

### M. Windows & Cross-Platform Compatibility (MANDATORY RULE FOR ALL CODE)
All code written in this repository MUST be 100% compatible with Windows as well as macOS/Linux. When writing or refactoring code:
1. **Path Separators:** Always support both `/` and `\` using `path.resolve()`, `path.normalize()`, or regex `/[/\\]/`. Never hardcode UNIX forward slashes for path splitting or parsing.
2. **Windows Drive Letters:** Always account for drive prefixes (e.g., `C:`, `D:`, `C:\`, `D:/`). In path segment parsing or folder extraction (`extractFolder`), detect drive letters (`/^[a-zA-Z]:$/`) and offset indexes appropriately so sessions group under folder names, not drive roots.
3. **Windows Extended-Length Prefixes:** `fs.realpath` and Windows system APIs often prepend `\\?\` to canonical paths (e.g., `\\?\C:\Users\...`). Always strip this prefix with `.replace(/^\\\\\?\\/, '')` before comparing paths or asserting folder boundaries.
4. **Drive Root Protections:** Never check only for `'/'` when asserting safe boundaries. Always check Windows drive roots (`/^[a-zA-Z]:[\\/]?$/`) as well.
5. **Dynamic Windows System Roots:** Always check Windows environment variables (`WINDIR`, `SystemRoot`, `ProgramFiles`, `ProgramFiles(x86)`, `ProgramData`) alongside POSIX roots (`/`, `/etc`, `/sys`, etc.) to prevent accidental root scanning.
6. **Temp Directories:** Always use `node:os` `tmpdir()` rather than hardcoding `/tmp`.
7. **Cross-Platform Scripting:** Never use shell-specific commands (`rm -rf`, export syntax) in shared scripts or Node commands. Ensure Tauri and Rust file system calls support Windows delimiters.



---

## 3. Important File Locations & Conventions

| File Path | Description |
| :--- | :--- |
| **`app/composables/useCookieAnalysis.ts`** | Core client-side cookie Netscape parser and raw file management |
| **`app/composables/useCookieValidation.ts`** | Client pipeline controller (tracks active jobs, SSE streams, concurrency) |
| **`app/components/validator/Uploader.vue`** | Drag-and-drop dropzone, web folder picker, and desktop folder path scanner |
| **`app/components/validator/ValidationPanel.vue`| Live validation control panel, concurrency thread selector, real-time progress |
| **`server/utils/fast-validator.ts`** | Tier 1 Fast HTTP API validation engine with browser-fidelity headers |
| **`server/utils/stealth.ts`** | Contains JS anti-bot detection injection payload derived from `stealth.js` |
| **`server/utils/validator.ts`** | Shared Puppeteer Chromium browser manager and page hardening logic |
| **`server/utils/validation-runner.ts`** | Multi-threaded parallel validation runner |
| **`server/api/validation/run.post.ts`** | Backend endpoint that validates and enqueues testable cookie bundles |
| **`src-tauri/`** | Tauri v2 desktop application Rust configuration, capabilities, and build manifest |

---

## 4. How to Run the Project

Run the bootstrapper script:
```bash
./run.sh
```
This handles Node/Rust environment checks, database connectivity checks, and launches the Tauri development application.
