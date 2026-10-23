---
name: Cookie Session Validator
description: A local cookie-file validator for power users, designed as a departures hall.
colors:
  # Identity field — constant in both themes
  rail-blue: "#0d2242"
  rail-blue-cell: "#123156"
  rail-ink: "#dce7f7"
  rail-quiet: "#93a9c9"
  rail-hairline: "#1e3c68"
  # The board — constant in both themes
  board-charcoal: "#0a0f16"
  board-well: "#05080d"
  board-ink: "#f4f6f2"
  board-hairline: "#1b2530"
  # The one accent — constant
  signage-amber: "#f5b942"
  signage-ink: "#201400"
  # Ground and surfaces, light theme
  cool-concrete: "#eceff4"
  tinted-panel: "#e0e6ee"
  recessed-surface: "#e6ebf1"
  panel-light: "#ffffff"
  field-light: "#f4f6fa"
  # Ground and surfaces, dark theme
  night-hall: "#0b1523"
  tinted-panel-night: "#12233b"
  recessed-surface-night: "#07101c"
  panel-night: "#101b2c"
  # Ink, light theme
  ink-primary: "#0c1a2c"
  ink-secondary: "#21334a"
  ink-body: "#4c5f78"
  ink-meta: "#64748b"
  # Ink, dark theme
  ink-primary-night: "#e7eef8"
  ink-body-night: "#9dadc4"
  ink-meta-night: "#7b8ea6"
  # Action and hairlines, light theme
  action-amber: "#8a5a0b"
  action-amber-hover: "#b0311a"
  hairline: "#d8dfe9"
  hairline-strong: "#c2ccda"
  # Status inks — each pairs with a tile of the same family
  status-ok: "#0b5f4f"
  status-warn: "#7a5510"
  status-danger: "#9c3013"
  status-unknown: "#8a5a12"
  status-neutral: "#55657d"
typography:
  display:
    fontFamily: "Archivo Narrow, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(34px, 5.2vw, 54px)"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.005em"
  headline:
    fontFamily: "Archivo Narrow, Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.1
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.25
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.14em"
  digits:
    fontFamily: "Spline Sans Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.35
    fontFeature: "tabular-nums"
rounded:
  cell: "3px"
  field: "4px"
  card: "8px"
  panel: "10px"
spacing:
  x1: "4px"
  x2: "8px"
  x3: "12px"
  x5: "20px"
  x8: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action-amber}"
    textColor: "{colors.cool-concrete}"
    rounded: "{rounded.field}"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.action-amber-hover}"
  button-primary-disabled:
    backgroundColor: "{colors.tinted-panel}"
    textColor: "{colors.status-neutral}"
  button-quiet:
    backgroundColor: "{colors.panel-light}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.field}"
    padding: "8px 14px"
  field:
    backgroundColor: "{colors.field-light}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.field}"
    padding: "8px 12px"
  board:
    backgroundColor: "{colors.board-charcoal}"
    textColor: "{colors.board-ink}"
    rounded: "{rounded.card}"
    padding: "8px"
  board-cell:
    backgroundColor: "{colors.board-well}"
    textColor: "{colors.board-ink}"
    rounded: "{rounded.cell}"
    padding: "1px 2px"
  chip-selected:
    backgroundColor: "{colors.signage-amber}"
    textColor: "{colors.signage-ink}"
    rounded: "{rounded.cell}"
    padding: "4px 10px"
  chip-quiet:
    backgroundColor: "{colors.tinted-panel}"
    textColor: "{colors.ink-body}"
    rounded: "{rounded.cell}"
    padding: "4px 10px"
---

# Design System: Cookie Session Validator

## Overview

**Creative North Star: "The Departure Board"**

The app is a departures hall. Every cookie set is a departure: it has a time, a status lamp and a
platform destination, and the job of the screen is to clear the hall as fast as possible. That
metaphor decides the whole system. The product's own object — a split-flap board — is the thing the
interface is built from, not a picture of one: readings change in place, glyphs flip when the value
changes, and a quiet band at the top of the hall carries the run.

The hall has two times of day and the board looks the same in both. The dark theme is a night hall
lit by the board: cool slate, never pure black. The light theme is the same hall at noon: cool
concrete, never warm paper. The rail keeps one saturated aviation blue at full height in both, so
the app is recognizable with all content removed, and the board keeps its charcoal whenever it
appears. Only the surfaces and the ink around the board flip.

Density is high on purpose — the user is a power user mass-checking accounts, and the hall should
read like instrumentation, not a dashboard. The atmosphere is calm, mechanical and legible: nothing
glows, nothing floats, nothing is decorative. Where the system spends its personality is in three
places only — the flap, the lamp and the signage lettering.

**Key Characteristics:**
- One object (the board) and one accent (signage amber); everything else is ground, hairline and ink.
- Two constant zones (rail, board) that never theme-flip, and two that do (ground, panel).
- Split-flap glyphs for anything the user compares; lamps with labels for anything the user judges.
- Condensed signage lettering for headings, one grotesque for UI, one mono for digits.
- Near-rectangular geometry: 3 / 4 / 8 / 10px, nothing rounder.
- Flat surfaces, 1px hairlines, depth only where a physical object needs it.

## Colors

Cool, blue-cast neutrals around one amber accent, with the rail and the board held constant so the
identity never depends on the theme.

### Primary
- **Signage Amber** (#f5b942): the single accent, and it is a signage colour, not a status colour.
  It appears on the signage rule under the header, on "selected / current" markers, and on the
  primary action of a page. In the light theme the same role is inked down to **Action Amber**
  (#8a5a0b) so amber text clears AA on a light ground; the amber field itself is constant.

### Secondary
- **Rail Blue** (#0d2242) with its cell tone (**#123156**): the rail's field, its active rows and its
  block backgrounds. Also the licence/premium family, so premium never introduces a second accent.

### Tertiary
- **Board Charcoal** (#0a0f16) and the recessed **well** (#05080d): the split-flap cells and the
  board strips. Constant in both themes — a board looks the same at noon and at night.
- **Status inks** — **Status Ok** (#0b5f4f), **Status Warn** (#7a5510), **Status Danger** (#9c3013),
  **Status Unknown** (#8a5a12), **Status Neutral** (#55657d): each is documented as a pair with a
  light tile of the same family, and only ever used for the cookie status it names.

### Neutral
- **Cool Concrete** (#eceff4) / **Night Hall** (#0b1523): the page ground, light and dark.
- **Tinted Panel** (#e0e6ee / #12233b): secondary panels, hover fills, chips.
- **Recessed Surface** (#e6ebf1 / #07101c): code blocks and switch tracks, one step below the panel.
- **Panel** (#ffffff / #101b2c): board rows and cards.
- **Field** (#f4f6fa / #0b1523): form fields, one step sunken below the panel they sit on.
- **Ink Primary** (#0c1a2c / #e7eef8), **Ink Secondary** (#21334a / #c2cfe2), **Ink Body**
  (#4c5f78 / #9dadc4), **Ink Meta** (#64748b / #7b8ea6).
- **Hairline** (#d8dfe9 / #223550) and **Hairline Strong** (#c2ccda / #33486a).

### Named Rules
**The One Accent Rule.** Signage amber carries brand, selection and the primary action, and nothing
else. If a new element wants a colour that is not status, it is asking for amber, rail blue, or ink.

**The Two-Truths Rule.** Status colour describes the cookie's state, never the interface's. Green
means the site accepted the session; amber means the local clock says not-expired; vermilion means
expired; grey means untested. A selected tab, a hovered row or an active nav item never wears a
status colour.

**The Constant Board Rule.** The rail and the board do not participate in theming. Only ground,
panel, ink and hairlines flip, which is why the app still reads as itself in either theme.

## Typography

**Display Font:** Archivo Narrow (with Archivo, ui-sans-serif, system-ui, sans-serif)
**Body Font:** Archivo (with ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** Spline Sans Mono (with ui-monospace, SFMono-Regular, Menlo, monospace)

**Character:** Condensed heavy signage for the words the hall shouts, a plain grotesque for
everything the user reads, and a tabular mono for every number the user compares. The pairing is
mechanical rather than editorial: the display face looks like it was cut for a sign, the body face
stays out of the way, and the mono makes columns of digits line up.

### Hierarchy
- **Display** (700, clamp(34px, 5.2vw, 54px), line-height 1, uppercase): the page's own name, once
  per route. Uppercase, tight, and never above 54px — signage, not a hero.
- **Headline** (700, 22px, 1.1): panel and modal headings.
- **Title** (700, 17px, 1.25): the heading of a block inside a panel.
- **Body** (400, 14px, 1.6): descriptions, capped at 68ch (68 characters) in panels so a wide window
  does not produce unreadable lines.
- **Label** (700, 11px, 0.14em, uppercase): the micro-label above a group of cells — board cells,
  rail blocks, table headers. 11px is the floor for content-bearing text; nothing in the UI is
  smaller.
- **Digits** (600, 15px, tabular-nums): every comparable number — flap glyphs, counters, day counts,
  hex IDs. Bodily separate from the text face so a reading can be scanned.

### Named Rules
**The Floor Rule.** No content-bearing text below 11px, and no description paragraph below 12px.
Micro-labels are 11px uppercase; they are labels, not body copy.

**The Tabular Rule.** Any number that can change while the user watches uses the mono face with
`tabular-nums`, so digits do not reflow as the value ticks.

## Layout

The shell is a full-height navy rail beside a content column, with a single header strip across the
column and a footer note under it. The rail owns the full viewport height and holds the four
destinations, the worker dial and the protection blocks; it is fixed-height and scrolls internally
rather than pushing the page.

Content sits in one column, `1240px` maximum, with a 16–24px gutter, and every route is built from
the same shape: a signage page name, its own line of description, then the board and panels. Panels
are stacked with a 32px section rhythm; inside a panel the rhythm is 4 / 8 / 12px.

The rail stays visible from 768px up and collapses into a drawer below that, both driven by one
hamburger in the header. Because the rail costs 257px, the strip has only 392px left for the board at
the product's own 1280px window, which fits the compact readout (389px) and not the full six-cell one
(572px): so the header carries the compact band from 1280 up, and below 1280 the full band sits
directly above the page title — the run is read first at every width. That band is a grid (2 columns
at 390, 3 at 640, 6 at 1024) and a single flex row with dividers at 1280, so its rows are always flush
and its labels never clip.

## Elevation & Depth

The system is flat by default and conveys depth tonally: a surface is one step of lightness away from
the ground under it, separated by a 1px hairline. There is no ambient glow anywhere, and no panel is
lifted off the page to look important.

Shadows exist in exactly four jobs, all of which describe a physical object or a real overlay:

### Shadow Vocabulary
- **Flap cell** (`inset 0 1px 0 rgba(255,255,255,0.06), 0 2px 4px rgba(0,0,0,0.45)`): the upper half
  of a split-flap tile catching light, plus its contact shadow on the board.
- **Lamp** (`0 1px 2px rgba(0,0,0,0.45)`): a physical indicator sitting proud of its panel.
- **Modal / drawer** (`0 8px 24px rgba(0,0,0,0.35)`): a real overlay above the page.
- **Hairline only**: everything else. Cards, panels, chips and buttons are flat.

### Named Rules
**The Real-Object Rule.** A shadow is allowed when the element is pretending to be a physical thing
(a flap, a lamp) or is genuinely floating above the page (a modal). A card that wants one is a card
that wants a hairline instead.

**The No-Left-Stripe Rule.** Status and emphasis never come from a coloured bar on the edge of a
card. Colour lives in a lamp, a badge, or the surface itself.

## Shapes

Signage is rectangular. The radius ladder is 3px for board and flap cells, 4px for fields and
buttons, 8px for cards and board strips, 10px for the largest panel surface — and nothing rounds
past 10px. Pills that carry a word in them are 3px, never round: a chip is a sign, not a lozenge.
Circles are reserved for lamps, status dots, spinners, the theme toggle and avatar or icon medals,
because a circle in this world means "indicator light".

Borders are 1px hairlines, never thicker, and the only heavy horizontal rule is the 3px signage bar
across the top of the header. Split-flap cells are near-square with a 1px split line across the
middle; chips are small near-rectangles, not pills.

## Motion

Motion here is mechanical and downward: a reading falls into place and settles, the way a flap
does. Nothing bounces, nothing glows, nothing floats, and no element animates merely because it
exists. Four moves carry the whole system, and all of them explain a state change.

### The Four Moves
- **The flap** (`cc-flap-flip`, 320ms, `--ease-flap`): a board cell's glyph falls from its top
  edge when its own value changes — counters, masks, elapsed time. The theme toggle's day/night
  glyph uses it too, because day and night are values on the same board.
- **The settle** (`translate: 0 1px` on `:active`, every enabled button and chip): a control goes
  down onto its surface on the press and returns when released, like a key on a panel.
- **The ignition** (200ms on `.lamp`): a lamp's fill ramps when its state changes, so a session
  clearing from grey to green lights rather than snapping. Selection lamps ignite with it.
- **The arrival** (`cc-overlay-in` 180ms, `cc-panel-in` 260ms): a dialog's scrim resolves while
  its panel drops 8px and settles. Overlays and the rail's own open/close gesture only — the page
  itself never choreographs, and the rail slides shut like a blind at the same beat.

### Named Rules
**The Downward Rule.** Every move settles downward: the flap falls from the top, the busy control
dips on the beat, the panel drops into place. Nothing rises, springs or bounces.

**The Reduced-Motion Rule.** One global `prefers-reduced-motion` rule caps every animation and
transition in the app. Motion is removed; the state change it carried — a lamp's colour, a
panel's presence, a pressed control, a resolved row — stays legible.

## Components

### Buttons
- **Shape:** near-rectangular (4px radius), 8px/14–16px padding, 13px bold label.
- **Primary:** the amber field with signage ink on it — one per page, and it is the page's action
  (Scan Folder, Validate sessions, Add Domain).
- **Disabled:** switched off rather than faded — tinted panel fill with neutral ink, so a disabled
  primary is still legible in both themes.
- **Quiet:** panel fill with a hairline, for equal-weight alternatives beside a primary.
- **Hover / Focus:** background darkens one step; focus is a 2px amber outline with a 2px offset on
  every interactive element (keyboard only, via `:focus-visible`).

### Chips
- **Style:** 3px radius, 11px bold, a 1.5px lamp dot on the left; selected chips are amber-tinted
  with amber ink, unselected are tinted-panel with body ink.
- **State:** selected means "in the run", never a status; platform chips, category filters and tab
  strips all use this one treatment.

### Cards / Containers
- **Corner Style:** 8px for cards and board strips, 10px for the largest panel.
- **Background:** panel white/`#101b2c`; the board strip is charcoal in both themes.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** 1px hairline, no coloured edges.
- **Internal Padding:** 20px on a panel, 12px inside a board strip, 8px between cells.

### Inputs / Fields
- **Style:** field fill one step below the panel, 1px hairline, 4px radius, mono for values the user
  will copy or type as data (paths, tokens, keys).
- **Focus:** border turns amber, plus the amber outline for keyboard focus.
- **Placeholder:** meta ink at full token strength — a placeholder is still text and still has to
  clear AA.
- **Disabled:** the panel fill and neutral ink, never a faded primary colour.

### Navigation
- **Style:** the rail, full height, rail-ink labels with Lucide glyphs; the active destination takes
  the amber ink and a rail-cell background. Block labels inside the rail are 11px uppercase in
  rail-quiet. Below 768px the same component slides in as a drawer over a scrim.

### Board (signature component)
The departures board is the system's identity and is reused as four things: the live run band (status
lamp plus THREADS / TESTED / VALID / IN QUEUE / PER MIN / ELAPSED), the stat cells on the summary
strip, the platform/platforms readout, and the status chips' lamp vocabulary. A board cell is a 11px
uppercase label above a row of flap tiles; a flap is a charcoal tile with a 1px split line, a warm
white mono glyph, and a flip animation on the upper half whenever its value changes. Readouts keep
the last run's numbers when idle rather than blanking, exactly like a real board.

## Do's and Don'ts

### Do:
- **Do** keep the rail and the board constant across themes; flip only ground, panel, ink and hairlines.
- **Do** hold every lamp at 6–9px with a label or icon beside it; colour never carries status alone.
- **Do** set comparable numbers in Spline Sans Mono with `tabular-nums`.
- **Do** use the 11px uppercase micro-label for groups of cells, and 12px or more for any sentence.
- **Do** keep the largest radius at 10px and circles only for indicator lights.
- **Do** keep exactly one primary amber action per page.

### Don't:
- **Don't** put an eyebrow or kicker above a heading — the page name is the heading.
- **Don't** use gradient text, glass, blur, or a translucent header; surfaces are opaque.
- **Don't** give a card a coloured left stripe, a coloured top border, or a hard offset shadow.
- **Don't** reach for a status colour (green/amber/vermilion) to mean "selected", "active" or "new".
- **Don't** fade a disabled primary with opacity; switch it to the neutral fill instead.
- **Don't** invent a second accent for premium, licence or "pro" surfaces — that family wears the
  rail blue.
- **Don't** let a shadow do a hairline's job.
- **Don't** use a character or emoji as an icon; the icon set is Lucide throughout.
- **Don't** put functional or content-bearing text below 11px.
