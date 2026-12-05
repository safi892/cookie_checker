# Cookie Session Validator

A Nuxt 4 dashboard for importing browser cookie exports and checking, **entirely in
your browser**, whether each cookie is expired, a session cookie, or has an
unreadable timestamp. Files are parsed with the FileReader API and never uploaded.

This is **Phase 1** of [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): local parsing,
timestamp normalization, expiration analysis, domain grouping, masked values, and
JSON/CSV export. The distinction the whole tool is built around —
**cookie expiration ≠ session validity** — is enforced in the UI: local status and
server status are always separate, and server status stays `NOT_TESTED` until the
Phase 2 headless-browser check exists.

## Stack

- Nuxt 4 · Vue 3 · TypeScript
- Tailwind CSS v4 (design tokens in `app/assets/css/tailwind.css`)
- `@nuxt/fonts` (self-hosted) · `nuxt-lucide-icons`

## Structure

```
app/
  components/
    ui/          Container, Logo, Skeleton
    site/        Header, Footer (dashboard shell)
    validator/   Uploader, Summary, StatCard, Toolbar, Table,
                 CookieRow, CookieValue, StatusBadge, IssuesPanel
  composables/   useCookieAnalysis  (single source of truth)
  pages/index.vue
shared/
  types/cookies.ts
  utils/         cookie-parser, timestamp, analyze, domain, mask,
                 export, status-display   (pure, reusable server-side later)
```

## Develop

```bash
npm install
npm run dev        # http://localhost:3000
npm run typecheck
npm run build      # or: npm run generate (fully static)
./run.sh           # bootstrapper for Tauri desktop app
```

## Release the desktop app

See [`docs/RELEASING.md`](docs/RELEASING.md) for the complete release guide, including version-tag releases, manual GitHub Actions runs, and Windows installer builds.

## Features & Implementation Memory

- **Selective Platform Validation:** Automatically filters out non-testable third-party tracking/analytics cookies and tests only registered platform profiles.
- **Stealth Browser Injections:** Integrates `stealth.js` anti-bot evasion (`server/utils/stealth.ts`) into Puppeteer contexts (`navigator.webdriver` removal, `Function.prototype.toString` proxy, WebGL/Canvas seeds, modern Client-Hint headers).
- **Multi-Threaded Parallel Execution:** Worker queue pool supporting configurable parallel threads (1 to 20 workers, selectable via UI dropdown).
- **Tauri v2 Desktop App:** Supports native folder selection and recursive scanning of absolute local directory paths.
- **Zero-service DB:** Stores validated-session metadata in a local SQLite file; no database server required.

For complete architectural details and memory logs for AI subagents, see [.claude/MEMORY.md](.claude/MEMORY.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
