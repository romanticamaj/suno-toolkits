# Design direction — WAV Exporter for Suno

**The table is the product.** The chrome around it is frosted glass floating on a calm field, sized to its information. Colour appears only where state changes, and big, high-contrast type is kept for the four things that are counted or named. The user is a musician deciding which takes leave the studio, in workspaces of up to hundreds of near-identical titles: find and choose fast, then watch a long export without doubt, and get the screen back afterwards.

## Borrowed, narrowly

- **Linear** — dense rows, a J/K cursor distinct from selection.
- **VS Code / DevTools** — the bottom panel: strip, open, closed, with an ✕.
- **Logic / Ableton** — neutral grey chrome, blue only for selection and motion, mono tabular readouts.
- **Stripe** — status is a glyph *and* a word; numerics right-aligned.
- **macOS Sonoma / Raycast** — frosted panes on a soft field.
- **The earlier contrast rounds** — big stat cards and a big pane title, for legibility at a glance.

## Tokens

`ui.mjs` resolves the theme preference (`dark` / `light` / `system`) to `<html data-mode>`. For `system` it uses `matchMedia`, and a change listener follows the OS live. `data-theme` keeps the raw preference. app.css keys only on `[data-mode]`, never `light-dark()`, because the meter reads custom properties with `getPropertyValue`. Every theme or OS change redraws the meter.

| token | dark | light |
|---|---|---|
| bg (body, solid) | `#111214` | `#F4F5F6` |
| surface (table head, fallback) | `#17181B` | `#FFFFFF` |
| glass (panes) / glass-solid (table area) | `rgba(28,30,35,.62)` / `rgba(23,24,27,.95)` | `rgba(255,255,255,.66)` / `rgba(255,255,255,.94)` |
| glass edge / top highlight | `rgba(255,255,255,.08)` / `.06` | `rgba(15,23,42,.08)` / `rgba(255,255,255,.7)` |
| tile (stat and fact cards, pills) | `rgba(255,255,255,.045)` | `rgba(241,243,246,.78)` |
| hover / selected | `#23262B` / `#1B2A44` | `#F0F1F3` / `#E8F0FE` |
| border / border-strong | `#2A2D33` / `#3A3E46` | `#E2E4E8` / `#C9CDD4` |
| text / muted / faint | `#F1F3F6` / `#A0A4AD` / `#7C818B` | `#0E1116` / `#5A606B` / `#686E79` |
| accent / hover / text-on-accent | `#4C8DFF` / `#6BA1FF` / `#0A1020` | `#1F5FD6` / `#1A52BC` / `#FFFFFF` |
| success / warning / danger | `#3FB950` / `#D9A23B` / `#F26D6D` | `#1A7F37` / `#8A5A00` / `#C62828` |

**The field.** Behind the panes, `body::before` holds three large soft radial colour fields: blue top-left, violet right, teal bottom. They sit at 6–14% alpha, fixed, with `contain: strict`. No images, no URLs.

**Contrast** was computed. Text, muted and accent are AA on every fill. text-faint is AA on surface and bg only, so it is used for table headers and never inside a row's fill.

One accent. No second accent, no glow, no saturated colour, no decoration beyond the field.

## Glass, and the performance rule

- **Panes.** Header, workspaces, clips, details, the run panel and the dock are each one frosted pane: `backdrop-filter: blur(20px) saturate(140%)`, radius 14, a 1px edge with a top highlight, and one soft shadow.
- **Scrolling.** The blur sits on the static pane box. **The scrolling table area is near-opaque (`glass-solid`) and nothing that scrolls sits under a live blur;** rows never carry a backdrop-filter.
- **Fallback.** `@supports not (backdrop-filter…)` turns every glass token into the opaque surface.

## Type

- **Families.** Geist for UI. Geist Mono for ids, file names, bytes, speed, durations and the log line. Both are bundled under the OFL; nothing is fetched. CJK falls back to PingFang TC / Microsoft JhengHei / Noto Sans TC, with letter-spacing 0.
- **Base sizes.**
  - UI 14px. Table body 14 on 36px rows, title 600. Table header 12 in text-faint.
  - Header and dock readout values 15/600.
  - Pane labels ("Workspaces") 12 muted.
- **Big type, only for the four counted or named things:**
  - the workspace title over the list, 32/800, -.03em, one line
  - the dock's take count, 52/800
  - the run's settled count in the open panel, 68/800, with `/total` muted
  - the details title, 23/700

  The length and size cards (34/700) and the details fact tiles (17/600) support the count.

## Layout

- **Frame.** A 10px gutter (12 from 1440px, 8 at 900 and below) shows the field between the panes. The grid is header (52px) over `ws | clips | details`, then the run panel, then the dock. Gutters are margins, so a closed pane leaves no double gap.
- **Radii:** panes 14, stat tiles 14, controls 8, chips and pills 999, thumbs 6, checkboxes 4.
- **Header.** On the left, the logo and title, with "powered by Gary Hsieh" under them. Its link is manifest.json's `homepage_url`, so no address is written in the app's sources. Then the readouts as quiet pills, always in words:
  - **WAV source** says what the route means: "Studio · uncounted" or "Standard · 1 per take".
  - **The allowance.** On the standard route it shows what is left ("57 of 60"): warning at 10 or fewer, danger at 0. On Studio it is muted context ("3/60 used · not used by Studio").
  - Each has an info button with a real tooltip (`role="tooltip"`). It opens on hover and on keyboard focus, closes on Esc, and states only what core/billing.mjs establishes.

  Then language (globe) and theme (sun, moon or monitor) as pill selects, and Doctor (pulse icon), whose rows read "D1 Connection to the suno.com tab" … "D7 Where the bytes came from", with icon + word.
- **Selects.** Native popups follow the theme through `color-scheme`. Where Chrome supports `appearance: base-select`, the popup is a raised popover of 32px rows with a check on the chosen one.
- **Workspaces.**
  - The open one is a light card that lights up: `#F1F3F6` with dark ink in the dark theme, white with an accent edge in the light one.
  - The column is resizable through the divider in the gutter, a `role="separator"`. Drag it, use the arrows (16px, Shift 64px), or double-click to reset. The width is remembered.
  - A long name shows in full on hover.
- **Clips.** The big workspace title with a muted mono count beside it, then search, Filters and Sort. Under that the selection bar (ghost actions, 14px), then the table:
  - Columns: check, 52px cover (rows 60px; Listen on Suno lies over it), title, style, model, length (right-aligned, mono), status, file (mono), export.
  - Style hides below 1100, file below 1280. There is never a horizontal scroll.
- **Details.** Pushes the table from 1280px; below that it lies over the table's right edge, near-opaque, with a shadow. It holds a 96px cover, the title, the fact tiles, slider tracks, and the prompt and lyrics.
- **The dock** is a deck of three stat cards, then the controls:
  - the take count on the accent (the one filled card)
  - length and size on tiles
  - the cost sentence (muted, ellipsis, full text in its tooltip)
  - four actions in one row, all 44px: the folder ("Save to" over the folder name, always in words, warning when none is chosen), the wait option ("Wait ≤20 min" or "Don't wait"), Preview (eye) and Start (download)

  The folder and wait buttons open a popover above them with the full state and the controls; Esc or a click outside closes it, and only one is open at a time. The stat cards are equal widths with their content centred.

  Below 1280 the folder row wraps under the deck; below 1100 the numbers shrink to 24px.

## Components

- **Buttons.**
  - Primary (Start) is the accent fill.
  - Secondary is a control fill with a strong border; pressed or expanded takes the selected fill and an accent border.
  - Ghost (selection actions) is muted text.
  - Danger (Stop) is an outline.
  - Icon buttons are 24px.
  - Disabled is 45% opacity and keeps its reason in the title.
- **Icons** come from one inline `<symbol>` sprite, at 16px (14px in rows), stroke 1.5–1.75. It covers status, info, external, folder, clock, globe, theme, pulse, eye, download, stop, rotate, copy, filter, sort and thumbs. They are always next to their words, never instead of them. It has no namespace attribute, because the URL guard forbids one. Runtime icons are inserted by `innerHTML` with a constant name.
- **Rows.** Picked rows read in full; unpicked titles recede. The keyboard: K moves down, J moves up, the arrows keep their own directions. The cursor is the hover fill plus a 2px accent bar. The inspected row takes the selected fill. Listen on Suno is an external-link icon over the cover.
- **Status: glyph + word, always.**
  - queued ○
  - waiting for a render ◌ warning
  - downloading, a turning arc in accent (no percentage: the engine reports none)
  - saved ✓ success, drawn rather than typed
  - failed ✕ danger, reason in the title and the report
  - skipped –
  - not run: nothing
- **The run panel.**
  - A run opens it as a one-line **strip**: glyph, phase, count, bar, bytes · speed · time left.
  - The chevron **opens** it, up to min(250px, 32vh): the big count beside the per-take meter, every readout, the report and the mono log line.
  - **✕ and Esc close it**, but only once nothing is running.
  - A finished run with something to act on opens by itself; a clean one stays a strip with its sentence.
  - A **Preview** is not a run: it opens a modal report that stays until “Got it” (Esc does not close it). The report is built only from the dry run’s own data:
    - the count (on the accent), length, size and destination as contrast tiles
    - what the route means for the allowance (warning when low; danger, and Start refused, when it would not fit)
    - notes, each only when non-zero: takes still rendering (and the wait setting), ticks hidden by filters, titles with several takes, names losing the prefix
    - the files it would write (first 50)
    - that a preview writes nothing, not even the result file

    “Start export” in the report runs the same selection when Start would be allowed.
- **Notes** are 12–13px with a leading glyph. `#run-note` is the only toast.

## Motion

- The panel's height and the details width take 160ms `cubic-bezier(.2,0,0,1)`.
- The progress fill takes 200ms linear.
- The downloading arc turns every 800ms.
- The toast fades in 120ms.

Nothing else moves, and the meter's bars are flat. Under `prefers-reduced-motion` every duration is 0 and the arc becomes a static ◐.

## The table's columns

- **Resizing.** Every column after the cover has a divider on its header's right edge (`role="separator"`). Drag it; double-click auto-fits the column to its widest shown cell, capped at 800px; the arrows move it 16px (Shift 64px) and Home puts it back. Minimum widths and the validation of stored widths live in `columns.mjs`.
- **Layout.** Until the first resize the table stays fluid and fits the pane. After it, every shown column has a px width, and when they add up to more than the pane, **the table area scrolls sideways** with a thin theme-coloured scrollbar. The page itself never scrolls sideways.
- **Pinned columns.** Check, cover and **title** stay pinned on the left, so the take is still identifiable while you read a long file name.
- **Remembered.** Widths are remembered; "Reset column widths" in the selection bar appears once anything was resized. The Saves-as cell shows the full file name on hover.
- **Selection bar.** The count, a short vertical rule, then the actions, all from the left; hidden-tick notices follow the actions.

## Selection helpers

- **One per title** cycles. Each press takes the next take of every title: 1st, 2nd, … up to the most takes any title has, then all of them, then the 1st again. A title with fewer takes keeps its last. The button says which step it is on. A new filter, sort, workspace or manual tick starts the cycle over. filters.mjs `nthPerTitle` does the choosing.
- **Reaction** is a facet group (Liked, Disliked, with thumb icons) and a fact in the details panel. Liked is `is_liked` or `reaction_type 'L'`, as seen on real data. Disliked as `'D'` is assumed until a real disliked clip is seen.

## Rule

A filter changes what is shown, never what is exported. Hidden ticks are always counted out loud. No transient result takes permanent space without a close control.
