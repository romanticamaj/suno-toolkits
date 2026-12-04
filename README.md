<div align="center">

# suno-toolkits

**Export your Suno songs as lossless WAV — from a Chrome extension or from Claude Code.**

English · [繁體中文](README.zh-TW.md)

On suno.com a WAV comes out one song at a time, and the style prompt, lyrics and slider settings
that made it stay behind on the site. This exports a whole workspace in one go — 48 kHz / 16-bit
WAV, verified, with every prompt, lyric and setting saved beside each file. No API keys, no
servers, no anti-bot tricks: it works through the Suno session you are already signed in with.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/jhaellkdpkjjhehlkbnkngmdkeahpnne?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white&color=4c8dff)](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne)
[![Claude Code plugin](https://img.shields.io/badge/Claude_Code_plugin-0.14.0-d97757)](#-claude-code-skills)
![No telemetry](https://img.shields.io/badge/telemetry-none-2ea043)

<img src="docs/images/hero-dark.png" alt="WAV Exporter for Suno: a workspace open, takes ticked, ready to export" width="900">

**▶ [Watch the 40-second demo](https://www.youtube.com/watch?v=JjcYutUrbYs)** ·
[Add to Chrome](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne) ·
[Project page](https://www.garyhsieh.com/suno-toolkits)

</div>

---

## Two ways to use it

| | 🧩 **Chrome extension** | 🤖 **Claude Code skills** |
|---|---|---|
| **For** | Anyone with Chrome | Claude Code users who batch-produce |
| **Install** | Chrome Web Store, or load unpacked | `/plugin install` + `npm install` |
| **Download WAV + metadata** | ✅ point and click | ✅ `/suno-download <workspace>` |
| **Batch-submit prompts** | — | ✅ `/suno-submit <folder>` |
| **Needs Node / Claude Code** | No | Yes |
| **Interface** | Full app in a browser tab | One command, one result file |

Both share one core: the naming, take selection, WAV resolution, verification and allowance logic
live in [`extension/src/core/`](extension/src/core) and the Node scripts import exactly those files,
so a song exported either way gets the same file name and the same checks.

A **paid Suno plan is required** for WAV export — that is a Suno feature, and nothing here can
change it.

---

## 🧩 Chrome extension

**WAV Exporter for Suno** — pick a workspace, tick the takes, export.

> **New in 1.0.1** (in review): a folder per workspace · a readable `.txt` note beside every take ·
> progress on the toolbar icon and one notification when it ends · gentler pacing toward Suno.
> See the [changelog](CHANGELOG.md).

<table>
<tr>
<td width="50%"><img src="docs/images/preview-dialog.png" alt="Preview dialog listing every file that would be written"><br><b>Preview before you spend anything.</b> Every file name, the total length, the estimated size, and what your download allowance will look like after.</td>
<td width="50%"><img src="docs/images/run-progress.png" alt="An export in progress with per-take status"><br><b>Watch it land.</b> Per-take status as glyph + word, live bytes and speed, a closable run panel, and Resume if the tab closes mid-run.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/light-filters.png" alt="Light theme with filters open"><br><b>Find the takes you want.</b> Search titles, styles and lyrics; filter by length, style, model or reaction; "one per title" cycles take 1, 2 … all.</td>
<td width="50%"><img src="docs/images/details.png" alt="Details panel for one take"><br><b>Everything Suno knows about a take.</b> Style prompt, lyrics, model, sliders — and a link to hear it in Suno's own player.</td>
</tr>
</table>

### What you get

- **Lossless WAV**, 48 kHz / 16-bit stereo, exactly as Suno renders it, verified by size and by
  the clip id embedded in the file.
- **One folder per workspace** inside the folder you pick, so projects never mix.
- **A `.json` beside every `.wav`** with the song's full metadata as Suno returned it, **and a
  `.txt`** a person can read: style prompt, excluded styles, sliders, model, length and lyrics.
  Plus one `_download_result.json` per run.

  A real export, six takes from one workspace:

  ```
  Music/Suno/                                                  ← the folder you pick
  └─ Jazzhop Cafe 20260824/                                    ← one per workspace
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_111 淡水 慢板_a.wav   ← 32 MB, lossless, verified
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_111 淡水 慢板_a.json  ← everything Suno returned
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_111 淡水 慢板_a.txt   ← the producer's note: style, sliders, lyrics
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_110 竹圍 慢板_a.wav
     ├─ …
     └─ _download_result.json                                  ← what this run did, take by take
  ```

  File names are `<workspace> - <title>_<take>`; `_a`, `_b` tell apart the takes Suno makes from one
  prompt.
- **Progress outside the tab.** The toolbar icon shows how far the run is, the tab title shows the
  count, and one system notification says how it ended if you were busy elsewhere.
- **Gentle on Suno.** WAV requests go out one at a time, about two seconds apart.
- **Resume** after a closed tab, a reload or a dropped network — verified files are skipped.
- **Doctor** — seven checks (connection, sign-in, account read, workspace list, output folder, WAV
  host permission, actual download host) before you spend anything.
- **Allowance-aware.** On Suno's counted download route it refuses a batch larger than what is
  left; on every route it watches the counter while it works and stops if it moves unexpectedly.
- Keyboard-first (`/` search · `K`/`J` move · `X` tick · `I` details), resizable columns,
  English and 繁體中文, dark and light.

### Install

- **[Chrome Web Store](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne)** — one click: **Add to Chrome**.
- **Load unpacked** (to run the latest code) — clone this repo → `chrome://extensions` → turn on **Developer mode** →
  **Load unpacked** → select the `extension/` folder.

Requires **Chrome 122+**. Open the extension, sign in to suno.com in the tab it opens if you are
not already, pick a workspace, pick a folder, **Start export**.

<details>
<summary><b>Privacy, in short</b></summary>

- It connects only to Suno's own hosts. No account, no server, no analytics, no remote code.
- The session token is read from the requests suno.com itself makes, kept in that page's memory,
  and never stored, logged or sent anywhere but Suno.
- Files are written only to the folder you choose with Chrome's own folder picker.
- The end-of-export notification is built on your machine from the run itself; nothing is sent
  to show it.

Full policy: [`extension/store/privacy-policy.md`](extension/store/privacy-policy.md) ·
permission-by-permission reasons: [`extension/store/permissions.md`](extension/store/permissions.md).
</details>

<p align="center"><img src="docs/images/zh-tw.png" alt="繁體中文 interface" width="720"><br><sub>繁體中文介面</sub></p>

---

## 🤖 Claude Code skills

A Claude Code plugin with two skills. **Each skill is a script you launch, not a procedure the model
performs**: the model prepares the arguments, starts one Node process, and reads its result file —
it never clicks through Suno's UI turn by turn.

| Skill | Does |
|---|---|
| **`suno-submit`** | Batch-submits a folder of `prompts.json`: creates the workspace, fills Suno's Advanced create form per prompt (style, lyrics, exclude, model, Weirdness / Style Influence, vocal gender) and clicks Create. `--only` submits a subset. |
| **`suno-download`** | Downloads a whole workspace as lossless WAV + a metadata sidecar per track: waits for clips still rendering, verifies every file, resumes partial runs. `--only` for a subset. |

**Why scripts:** a 36-prompt submit costs **~4 model turns instead of ~110**, a 60-clip download
**~2 instead of ~25** — identical work for roughly a fifteenth of the tokens. A model-driven
Claude in Chrome loop is kept only as a documented fallback ([`references/path-b.md`](skills/suno-submit/references/path-b.md)).

### Install

```
/plugin marketplace add romanticamaj/suno-toolkits
/plugin install suno-toolkits@romanticamaj
```

Then, once per plugin version, in the plugin directory: `npm install && npx playwright install chrome`.
The skill prints the exact command when it is needed, and asks you to sign in to Suno once in its
own Chrome profile (shared by both skills, kept outside the repo).

### Use

```
/suno-toolkits:suno-submit    <folder>     → creates a workspace, runs the create form
        ⋯ wait for Suno to render ⋯
/suno-toolkits:suno-download  <workspace>  → WAV + metadata JSON to disk
```

**Check before you spend.** `--doctor` probes every selector in ~15 s and creates nothing;
`--dry-run` fills and verifies a whole batch without clicking Create. Input schema and the full
workflow live in each skill's `SKILL.md`.

<details>
<summary><b>Run the scripts yourself</b></summary>

```bash
npm install && npx playwright install chrome                       # once

node skills/suno-submit/scripts/submit.mjs --login                   # one-time sign-in (serves both)
node skills/suno-submit/scripts/submit.mjs "<folder>" --doctor       # ~15s selector health check
node skills/suno-submit/scripts/submit.mjs "<folder>" --dry-run      # fill + verify, never Create
node skills/suno-submit/scripts/submit.mjs "<folder>"                # for real

node skills/suno-download/scripts/download.mjs "<workspace>" --out "<dir>" --dry-run   # list + planned names
node skills/suno-download/scripts/download.mjs "<workspace>" --out "<dir>"             # WAV + JSON, resumable
```

Each script writes its `_*_result.json` and exits non-zero if anything failed verification.
`--out` defaults to the current directory — always pass it. Re-running `download.mjs` skips files
already on disk that pass the size check.
</details>

**Requirements:** Google Chrome, a paid Suno plan, a current Node.js LTS. Only the fallback paths need the Claude
extension in Chrome and `claude --chrome`.

---

## How it works

<details>
<summary>Suno has no public API — here is what this does instead</summary>

Everything calls Suno's internal `studio-api` from a logged-in suno.com tab, authenticated by the
session token the page's own requests carry; the token never leaves the browser. Calls are
concurrency-capped with `429` backoff.

Lossless audio is not sitting on a CDN: Suno renders the WAV on demand and returns a short-lived
signed S3 URL (the public `media_urls` are an encoded stream for the web player). Accounts with Suno
Studio resolve WAVs through the Studio download endpoint; others use the legacy `convert_wav` route,
which counts against the monthly allowance and is guarded accordingly. The investigation, with
measurements, is in [`docs/2026-09-suno-download-limits.md`](docs/2026-09-suno-download-limits.md).
Each WAV is streamed to disk and verified by size against the clip's duration and by the clip id
Suno embeds in the file.

Submitting still needs the real UI: the create form has no clean submit endpoint, the lyrics box is
a Lexical contenteditable that only accepts a genuine paste, and the sliders only move on real arrow
keys. `submit.mjs` performs exactly that sequence from one Node process.
</details>

## FAQ

<details><summary><b>Is this official?</b></summary>

No. Not affiliated with, endorsed by, or sponsored by Suno, Inc. "Suno" is a trademark of Suno, Inc.
Your use of Suno remains subject to Suno's Terms of Service.
</details>

<details><summary><b>Can it give me more downloads than my plan allows?</b></summary>

No. It has no "force" or "bypass" option of any kind. It reads your allowance, refuses an oversized
batch on the counted route, and stops a run if the counter moves unexpectedly.
</details>

<details><summary><b>Where do my files go, and what else is stored?</b></summary>

Into a folder named after the workspace, inside the folder you pick, and nowhere else. The
extension keeps resume state, a single-run lock and your interface preferences in
`chrome.storage.local` on your machine — never a token or song content.
</details>

<details><summary><b>Could exporting a lot get my Suno account flagged?</b></summary>

It is built to look like a patient person, not a script. WAV requests go out one at a time, about
two seconds apart with random jitter. It backs off as soon as Suno answers "too many requests" (2 s
up to 30 s), and it never runs two exports at once. Nobody outside Suno can promise how Suno judges
traffic, but this keeps the request rate close to clicking Download yourself.
</details>

<details><summary><b>What happens when Suno changes its site or API?</b></summary>

Something will eventually break, because Suno has no public API. Run the extension's **Doctor**
first: it names the check that fails. On the maintainer side, `npm run probe:api` compares Suno's
live responses with every field this code reads. The [`suno-api-repair`](.claude/skills/suno-api-repair/SKILL.md)
skill then walks the fix from failing test to a new release. Fixes ship as a normal Chrome Web Store
update.
</details>

---

## Develop

```bash
npm test                          # unit tests, node:test, ~15s
npx playwright install chromium   # once — the E2E suite needs the full chromium build
npm run test:e2e                  # loads the unpacked extension against a mocked suno.com
npm run check:ext                 # manifest, permissions, core purity, locales — creates nothing
npm run build:ext                 # dist/wav-exporter-for-suno-<version>.zip
npm run release:ext               # same, only from a clean tree with no ext-v tag yet; prints SHA-256
npm run probe:api                 # live API shape check on your signed-in profile — read-only
```

The E2E suite mocks suno.com, studio-api and the WAV host, so it never spends a download. It pins
`--test-concurrency=3` because each test launches its own Chrome; re-run a suspicious timeout with
`--test-concurrency=1`. Plugin work: `claude --chrome --plugin-dir <path-to-this-repo>`, edit a
`SKILL.md`, `/reload-plugins`.

### Maintain

| When | Run | What it tells you |
|---|---|---|
| Before every release zip | [`docs/regression-checklist.md`](docs/regression-checklist.md) | Each shipped feature, the tests that pin it, the live checks only a signed-in run can do |
| Suno changed something | `npm run probe:api` | Every field the code reads, checked against Suno's live responses — read-only, spends nothing |
| A fix is needed | the [`suno-api-repair`](.claude/skills/suno-api-repair/SKILL.md) skill | Symptom → probe → fixture and failing test → fix → release zip |
| Shipping | `npm run release:ext` | The zip and its SHA-256, only from a clean, committed tree |

What changed when: [`CHANGELOG.md`](CHANGELOG.md). Conventions for contributors and AI agents:
[`CLAUDE.md`](CLAUDE.md) (Claude Code) and [`AGENTS.md`](AGENTS.md) (any other agent). The
extension's design system: [`extension/DESIGN.md`](extension/DESIGN.md).

## License

MIT — see [LICENSE](LICENSE). Made by [Gary Hsieh](https://garyhsieh.com).
