# Design direction — WAV Exporter for Suno

Subject: **a mastering console for a batch of takes.** The user is a musician deciding which takes leave the studio, in workspaces of up to hundreds of near-identical titles. So the page has two jobs: find and choose fast, then watch a long export without doubt.

References, and what was taken from each:

- **Linear** — the operating model: one dense list, filters as chips over it, a details panel beside it, and every frequent action on a key. Not its look.
- **iZotope RX / a spectrogram** — the colour. The one vivid thing on the page is the heat ramp people who look at audio already read.

- **Type** — Geist (variable, bundled in `fonts/`, OFL; nothing fetched) with the system CJK face for 繁體中文. 14px base, `tabular-nums` everywhere. One family, weight does the hierarchy. No all-caps labels and no monospace.
- **Colour** — dark first: plum graphite page `#14121C`, panel `#1B1825`, raised `#252131`, rule `#352F47`, text `#F2EEF8`, muted `#A8A1BB`. The spectrum runs `#4B2FB0 → #B52FA0 → #F2555A → #FF9E45 → #FFD97A` and belongs to **the batch**: the wave, the allowance meter, the progress line, the sliders. Amber `#FFC46B` belongs to **the person**: ticks, pressed filters, focus, the Start button. Verdicts come from a level meter: `#4FD6A4` done, `#7DBCFF` working, `#FF7482` failed. Light theme keeps the structure, accent darkened to `#8A5300` to pass on white.
- **Layout** — workspaces left, list centre, details right (only when asked for), the run above a dock that is always there. The dock answers the three questions before Start: how much, how long, what it costs. The list scrolls; the page does not, down to 900px, where it stacks.
- **The signature** — the batch wave (`batch-wave.mjs`). One bar per ticked take, height from its real length, colour from the engine's real verdict. It sits in the dock while choosing and grows into the stage during a run: queued takes are ghosts, a take in transfer moves, a verified take lands with a small overshoot and a flash, and a clean finish sends one pass of light across the whole batch. It never shows a percentage the engine does not report, and the strokes inside a bar are texture, not the audio's waveform.
- **Motion** — everything else stays quiet: ≤ 140 ms on ticks and hovers, a slide for the details panel, a shimmer while a listing is read, the logo beats while anything is working. The wave's loop stops itself when nothing is moving. `prefers-reduced-motion: reduce` turns all of it off and draws end states.
- **Rule** — a filter changes what is shown, never what is exported. Hidden ticks are always counted out loud.
