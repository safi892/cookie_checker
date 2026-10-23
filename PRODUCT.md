# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Power users who hold large inventories of browser cookie exports and mass-check them: dozens to hundreds of logged-in sessions per run, as a routine batch job rather than a one-off. They work at a desktop, in long uninterrupted sessions, usually with a proxy pool configured, and they watch the run rather than leaving it.

## Product Purpose

Import Netscape-format cookie `.txt` exports and determine what is still alive — per cookie (expiration, session-cookie status, unreadable timestamps) and per account (does the session still authenticate, via the headless-browser pipeline). Success means a whole batch classified correctly in as few runs as possible, with the accounts that need attention surfaced before the ones that passed.

## Positioning

Breadth plus throughput: 50+ named platforms (85 domains) validated in parallel — up to 50 workers — with a per-domain rate guard and optional proxy rotation, run from the user's own machine. Nothing adjacent combines that platform coverage with that parallel throughput.

## Operating Context

- Inputs arrive as `.txt` cookie exports, often as folders of them, sometimes large; scanning is recursive.
- Runs are long and are watched live: testing stream, per-thread progress, domain rate guard.
- A proxy pool is normal setup for large batches, not an advanced option.
- Results persist: session history is kept in a local SQLite database and revisited later.
- Platform scope is decided before a run (only added platforms vs. all) and revisited between runs.
- Ships as a Windows desktop app (Tauri/WebView2) with the same dashboard available in a browser.

## Capabilities and Constraints

- Parsing and analysis run locally on the user's machine; the app is a desktop tool first.
- Cookie expiration and session validity are different facts and must stay visually distinct; local status and server-tested status are never merged.
- Headless-browser validation with parallel workers (10–50), a per-domain rate limit, and anti-ban jitter.
- Proxy pool with file import and rotation, plus outbound proxy setup.
- 51 of 85 platform domains active; platform management and an add-website flow.
- Session history and results stored locally; runs can be filtered to valid/rejected.
- Licensing: a CK-PRO token bound to the machine's HWID, with remaining days shown in the shell, and an activation gate that blocks the app until it is licensed. Activation talks to a license server, so any UI copy claiming zero network activity must stay accurate.
- Vocabulary the UI already uses and should keep: Valid / Expired / Session, Parallel Workers, Domain Rate Guard, Only Added Platforms.

## Evidence on Hand

- A working implemented UI in `app/` (components, tokens, layouts) and real captures of it.
- No customers, testimonials, benchmarks, pricing pages or press exist. Do not fabricate any.

## Product Principles

1. Throughput is the product: run scale, thread count and per-domain safety must be legible at a glance.
2. A run is watched: live state is readable without hunting, and failures rise above passes.
3. Breadth is a feature: 50+ platforms should feel deliberate and inspectable, not a wall of chips.
4. Two kinds of truth stay separate: local cookie metadata vs. what the site actually returned.
5. Dense but calm: a power tool at high density, never a cluttered one.
