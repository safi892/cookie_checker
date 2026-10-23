---
version: 1
slug: "app-pages-index-vue"
primary_target: "app/pages/index.vue"
related_targets: ["app/layouts/default.vue","app/components/site/Sidebar.vue","app/components/site/Header.vue","app/assets/css/tailwind.css","app/pages/validate.vue","app/pages/platforms.vue"]
---

# Surface brief — app shell and its four routes

Scope: the whole desktop/web app surface (shell + Upload, Current Validation,
Validation History, Platforms). Visitor mode: Operate — a licensed power user at a
desktop, in long sessions, watching a batch run.

Audience and job: power users who hold large inventories of browser cookie exports
and mass-check them. They need to know, at a glance, how a run is going and which
accounts still board.

Action: drop a folder of cookie exports, start a run, read the board, act on the
cancelled departures.

Proof and content: real run counters (threads, tested, valid, rate, elapsed), real
platform breadth, real session rows. No fabricated testimonials, benchmarks or pricing.

Constraints: keep every capability, route and counter the incumbent app has; keep
both themes; keep status meaning distinct (local metadata vs server-tested);
keep the license chip and the theme toggle reachable in the shell.

Unresolved: none blocking the first build.

## Direction contract

THESIS: The app is a departures board for sessions — every cookie set is a departure
with a time, a status lamp and a platform destination. It refuses the category default
for this tool: a neutral dashboard of rounded cards, progress rings and one green
accent over grey.

OWN-WORLD: A deep aviation-blue rail owning the full height, slate-blue tinted ground,
charcoal board cells with warm-white glyphs, signage amber for brand, active state and
primary action, and lamp colours green / amber / vermilion / grey. Signage grotesque,
uppercase tracked micro-labels, tabular mono digits, near-rectangular corners, hairline
rules. Recognizable with all content removed.

STORY: They drop a folder of exports, start a run, and watch the board fill in — cells
flip as each session is tested, lamps settle green or red, cancelled departures gather
where they can be read. They leave knowing which accounts still board.

FIRST VIEWPORT: Rail left (logo lockup, four destinations with lamps, thread and proxy
cells, license cell). Header band across the top with the live run as board cells —
STATUS / THREADS / TESTED / VALID / RATE — in flip digits. Below it a signage page
title and the intake stage, which owns the width and is the primary action. Summary
numbers of the loaded set follow as board cells.

FORM: code-led (Operate surface, no comps by contract). My own grounded list position
1 of 7 (flight-ops departures hall), chosen by the user from the pick card over the
roll's assigned index 4. Intersection: signage grotesque × night-hall blue with amber
signage. SEED: seed:387f5d70e9d75cb7.

Signature interaction: the mechanical flip of a board cell when its value changes during
a live run; hovering a row resolves its readings and fades its neighbours.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish
review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
