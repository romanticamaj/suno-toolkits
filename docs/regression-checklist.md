# Regression checklist — Chrome extension

What must keep working, feature by feature, and what proves it. Run this before every release zip
(`npm run release:ext`) and after any repair made with the `suno-api-repair` skill.

Started 2026-12-01 with the features that went into **1.0.1**. Add a row whenever a feature
ships: name the automated tests that pin it, and say what only a live run can show.

## How to run

| Gate | Command | Cost | What it proves |
|---|---|---|---|
| Unit | `npm test` | ~15 s, nothing spent | Pure logic, engine timing on a fake clock, strings, manifest, store docs |
| Package | `npm run check:ext` | ~1 s | Declared permissions exactly as reviewed, core purity, locale parity, zip contents |
| E2E | `npm run test:e2e` | ~2 min, nothing spent (Suno is mocked) | The unpacked extension in real Chromium against the mock; re-run a lone timeout with `--test-concurrency=1` |
| API drift | `node scripts/api-probe.mjs` | ~30 s, read-only, real account | Every field the code reads is still in Suno's live responses (exit 0) |
| Live | the **L-** rows below | the owner's account | What no mock can: Chrome UI, OS notifications, real files |

All four automated gates green, then the L- rows that the release touched.

---

## Features in 1.0.1

### R-1 · Header and run dock do not overlap at 1280 px (96d11f9)
- **Automated:** `test/e2e/screenshots.e2e.mjs` E-9 renders the three listing screenshots at
  1280×800. It proves they render, **not** that nothing overlaps; there is no overlap assertion
  yet (known gap).
- **Live / visual (L-R1):** at a 1280-px-wide window, open a workspace, then start a run. The
  allowance ⓘ must not touch the language select, the version must not crowd the name, and no dock
  button may overlap another. Re-check the store screenshots in `extension/store/screenshots/` (real-account captures since 2026-12-03; see `extension/store/README.md`).

### R-2 · Spaced WAV requests ("don't get the user banned")
- **Rule:** conversion requests start one at a time, `KICK_GAP_MS` (1500) + up to
  `KICK_JITTER_MS` (1000) apart; at most `API_POOL` (5) outstanding. Stop sends nothing more and
  does not throw.
- **Automated:**
  - `test/wav-source.test.mjs`: "kickOff spaces the conversion requests…", "kickOff after Stop
    sends no further conversion requests…", "the engine hands kickOff its clock and the Stop signal"
  - `test/engine.test.mjs`: "a clip whose conversion is refused…" asserts `kickGaps.length === 3`
    for four takes
- **Live (L-R2):** export ≥ 5 takes; the log says `requesting N conversions, about 2 s apart`, and
  the run reaches "Downloading" roughly 2 s × N later.

### R-3 · Progress and verdict outside the tab (badge, title, notification)
- **Rule:**
  - **Badge:** `…` before files move, then the settled % (the same count as the in-app bar). At the
    end: ✓ all saved, ! something needs the user, ‖ the user's own Stop.
  - **Title:** `12/40 exported · <app name>` while running.
  - **Notification:** exactly one, at the end, only if the tab is not watched; none for the user's
    own Stop. Clicking it focuses the tab.
  - **Coming back to the tab** clears the badge.
- **Automated:**
  - `test/attention.test.mjs` (10 tests)
  - `test/e2e/run.e2e.mjs`: "E-5: a real export lands…" (badge ✓, title, no notification while
    watched); "a run that ends while the user is on another tab says so in one notification…"
- **Permission:** `notifications` in `manifest.json`, `scripts/build-extension.mjs`
  `EXPECTED_PERMISSIONS`, `test/extension-manifest.test.mjs`, and its justification in
  `extension/store/permissions.md`. All four move together.
- **Live (L-R3):**
  1. Start an export, then switch to another window. When it ends, one Windows/macOS notification
     appears in the UI language. Clicking it brings the exporter tab to the front.
  2. During the run the toolbar icon shows a % and the tab title shows the count.
  3. Press Stop yourself: no notification.

### R-4 · One folder per workspace (project folder)
- **Rule:** a new run writes into `<picked folder>/<sanitized workspace name>/`: WAVs, sidecars,
  notes and `_download_result.json`. A preview creates nothing. A job saved by an older build
  (no `folder`) resumes in the picked folder itself, so files it already saved are found (C7) and
  not downloaded again. A job with a `folder` resumes into that folder.
- **Automated:**
  - `test/engine.test.mjs`: "a job with a folder writes every file…", "a preview with a folder
    creates nothing…", "a job from before project folders resumes in the folder it began in…"
  - `test/e2e/run.e2e.mjs` E-5 real export: the picked folder holds only `directory:Lakeside Nocturne`
  - `test/e2e/resume.e2e.mjs`: "E-6: a job started with a project folder resumes into that same
    folder", and "E-6: an unfinished job from a previous session…" (old job → picked folder, no
    project folder made)
- **Live (L-R4):** export into a real folder; check the workspace subfolder exists and nothing is
  loose beside it. Export the same workspace again: everything is "Already on disk", nothing is
  downloaded twice.

### R-5 · Human-readable note per take (`<name>.txt`)
- **Rule:** beside every `.wav` / `.json`, a `.txt` in the UI language, holding:
  - title, the exporter version and the time (UTC)
  - take, Clip ID, created (UTC), model, length, voice, Suno type, sliders as %
  - the style prompt, excluded styles, song description and lyrics
  - the file list

  Absent fields are omitted, never `undefined`. A take skipped as already saved still gets its note.
  A note that cannot be written is a log warning, never a failed take.
- **Automated:**
  - `test/song-notes.test.mjs` (3 tests)
  - `test/engine.test.mjs`: "a take already on disk gets its note too, and a note that cannot be
    written fails nothing"
  - `test/e2e/run.e2e.mjs` E-5: three `.txt`, content starts `Night Air\nExported by …`
- **Live (L-R5):** open one `.txt` from a real export in Notepad: the Chinese reads correctly
  (UTF-8), and the style, lyrics and sliders match the details panel for that take.

### R-6 · Found by the live run of 2026-12-03 (19 real takes, Studio route)
The first full signed-in run of the 1.0.1 build: 19/19 saved, 48 kHz / 16-bit stereo verified,
allowance 0/60 → 0/60, one notification while away, the second export entirely "Already saved".
It also found four defects no mock had shown. Each is now pinned:

| Defect | Test that pins it |
|---|---|
| Doctor pressed during boot tore the bridge port down; the in-flight billing read died and the header said "—" all session | `test/suno-client.test.mjs` "connect() again while a call is in flight lets that call finish…" |
| Header route/allowance never refreshed from a run's own billing reads | `test/e2e/run.e2e.mjs` "a header that lost its first billing read shows the run's own reading…" |
| "Downloaded 555.3 MB" (and speed) counted takes already on disk | `test/e2e/run.e2e.mjs` "exporting the same workspace again downloads nothing…" |
| Tab title "0/0 exported" before the listing | `test/attention.test.mjs` "title: …" (billing / listing phases) |

- **Live (L-R6):** open the app and press Doctor at once, before the workspace list appears; the
  header must still fill in route and allowance.

---

## Standing contracts (any release)

| ID | What | Proved by |
|---|---|---|
| C-API | Every `hard` field in `scripts/api-probe.mjs` CONTRACT is present live | `node scripts/api-probe.mjs` exit 0 |
| C-PERM | Manifest permissions exactly as justified | `npm run check:ext`, `test/extension-manifest.test.mjs` |
| C-NODE | Node CLI output unchanged when only `extension/src/app/**` changed | `git diff --stat` shows no `core/`, `lib/`, `skills/` change; if one does, bump `.claude-plugin/plugin.json` and re-check `download.mjs` (CLAUDE.md) |
| C-RESULT | `_download_result.json` field order (I-14) | `test/engine.test.mjs` I-14 |
| C-VER | `extension/manifest.json` version bumped for every shipped change after a release | review before `release:ext` |
