# suno-toolkits

A Claude Code plugin that automates [Suno AI](https://suno.com) — batch-submit prompts and download lossless WAV + full metadata. It drives a real logged-in Suno session, so there are no API keys and no anti-bot workarounds.

**The design goal is to keep the model out of the loop.** Each skill is a single Node script that drives the browser itself and writes a result file; the model launches it and reads that file, instead of clicking through the UI turn by turn and re-sending the whole conversation on every step. A 36-prompt submit costs **~4 model turns instead of ~110**, a 60-clip download **~2 instead of ~25** — identical work, roughly a fifteenth of the tokens. A model-driven Claude in Chrome loop is kept as a documented fallback for the few cases the script refuses (audio references) or cannot handle, not as an equal option.

Because the script, not the model, is the thing that breaks when Suno redesigns a form, **verify the environment before spending anything**: `--doctor` probes every selector in ~15 seconds and creates nothing, and `--dry-run` fills and verifies a whole batch without clicking Create.

## Skills

| Skill | Does |
|-------|------|
| **`suno-submit`** | Batch-submits a folder of `prompts.json` — creates the workspace, fills Suno's Advanced create form per prompt (style, lyrics, exclude, model, Weirdness/Style Influence), clicks Create. Runs as a **single Playwright script** by default; falls back to a model-driven Claude in Chrome loop. `--only` submits a subset. |
| **`suno-download`** | Downloads a whole workspace as lossless WAV (48kHz/16-bit/stereo) plus a full-metadata sidecar JSON per track. Also a **single Playwright script** on the same profile: waits for rendering clips, verifies every file's size against its duration, resumes partial runs. `--only` for a subset. Also ships as a **Chrome extension** for use without Node or Claude Code — see [Extension](#extension). |

## Install

```
/plugin marketplace add romanticamaj/suno-toolkits
/plugin install suno-toolkits@romanticamaj
```

Downloading is also available as a standalone Chrome extension, with no Node and no Claude Code —
see [Extension](#extension) below.

## Requirements

- **Google Chrome** installed, and a **paid Suno plan** (WAV export and v5/v5.5 need it)
- `npm install && npx playwright install chrome` in the plugin directory, then one manual Suno sign-in on first run — both skills share that profile. The install step repeats after each plugin update (every version gets a fresh directory); the sign-in does not. The skill prints the exact command when it is needed
- For the Chrome extension instead: **Chrome 122 or newer**, and the same paid Suno plan. Nothing else — no Node, no plugin
- Only for the fallback (model-driven) paths: the **Claude extension** in Chrome, Claude Code started with **`claude --chrome`**, and that Chrome logged in to suno.com

## Usage

```
/suno-toolkits:suno-submit    <folder>     → creates a workspace, runs the create form
        ⋯ wait for Suno to render ⋯
/suno-toolkits:suno-download  <workspace>  → WAV + metadata JSON to disk
```

Both skills run a Playwright script for you. `/suno-submit` builds the queue, confirms the
credit spend, health-checks the selectors, launches the batch in the background and reports from
`_submit_result.json`. `/suno-download` resolves the workspace, waits for anything still
rendering, converts, downloads with size verification and reports from `_download_result.json`.
You do not type the script paths.

To drive them yourself instead:

```bash
npm install && npx playwright install chrome                     # once

node skills/suno-submit/scripts/submit.mjs --login                 # one-time sign-in (serves both)
node skills/suno-submit/scripts/submit.mjs "<folder>" --doctor     # ~15s selector health check
node skills/suno-submit/scripts/submit.mjs "<folder>" --dry-run    # fill + verify, never Create
node skills/suno-submit/scripts/submit.mjs "<folder>"              # for real

node skills/suno-download/scripts/download.mjs "<workspace>" --out "<dir>" --dry-run   # list + planned names
node skills/suno-download/scripts/download.mjs "<workspace>" --out "<dir>"             # WAV + JSON, resumable
```

The scripts share one Chrome profile (outside this repo) and ask you to sign in once. Each
writes its `_*_result.json` and exits non-zero if anything failed verification. **Run
`--dry-run` first on a new batch** — it costs nothing and catches UI drift before it can waste
credits. Re-running `download.mjs` skips files already on disk that pass the size check.

Input is a `prompts.json` (or a folder of them). Schema and full workflow detail live in each skill's `SKILL.md`.

## Extension

`suno-download` also ships as a **Chrome extension** — the same downloader, for people who want
the WAVs without installing Node, a plugin or Claude Code. It is the second delivery form of one
feature, not a second product: the selection, naming, WAV-resolution and allowance logic in
`extension/src/core/` is the same logic the skill runs, and it does the same thing — pick a
workspace, download every take as lossless WAV with a metadata sidecar.

Install it either way:

- **Chrome Web Store** — <!-- store link after publication -->
- **Load unpacked** — `chrome://extensions` → turn on **Developer mode** → **Load unpacked** →
  select the `extension/` folder of this repo.

Then: open the extension, pick a workspace, click Download. It opens one `suno.com` tab to borrow
your existing sign-in; nothing is sent anywhere else and nothing is stored off your machine.

A **paid Suno plan is required** — WAV export is a paid feature of Suno itself, and this cannot
change that. Privacy policy:
[`extension/store/privacy-policy.md`](https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md).

*Not affiliated with, endorsed by, or sponsored by Suno, Inc.*

## How it works

Suno has no public API; everything here calls its internal `studio-api` from a logged-in browser tab (auth via the session token the page's own requests carry, which never leaves the browser — `lib/session.mjs` at the repo root — shared by both skills — runs each call inside the page). API calls are concurrency-capped with `429` backoff.

Lossless audio is not sitting on a CDN: Suno renders the WAV on demand and hands back a short-lived signed S3 URL. The public `media_urls` are an encrypted opus stream for the web player. Since Suno's September 2026 download caps, `download.mjs` resolves WAVs through the **Suno Studio download endpoint** — the route Suno documents as unlimited for Premier + Studio, measured not to touch the account's `download_usage` — and falls back to the legacy `convert_wav` + `wav_file/` pair for accounts without Studio (with an allowance guard). The full investigation is in [`docs/2026-09-suno-download-limits.md`](docs/2026-09-suno-download-limits.md). Each WAV is streamed straight to disk and verified by size against the clip's duration and by the clip id Suno embeds in the file.

Submitting still needs the real UI: the create form has no clean submit endpoint, the lyrics box is a Lexical contenteditable that only accepts a genuine paste, and the sliders are Radix components that only move on real arrow keys. `submit.mjs` performs exactly that sequence from one Node process — which is what makes the token saving above possible even though the work is pure UI driving.

Neither script needs `claude --chrome`. They open their own persistent Chrome profile (one-time `--login`), kept outside the repo because it holds real credentials, and separate from both your normal browsing and the Claude in Chrome extension — Chrome ignores `--remote-debugging-port` on the default profile, and a profile directory is file-locked, so a dedicated one is required rather than cosmetic.

## Develop

```
claude --chrome --plugin-dir <path-to-this-repo>
```

Edit a `SKILL.md`, then `/reload-plugins`. Bump `version` in `.claude-plugin/plugin.json` per change — that is the number the reload shows.

Tests:

```
npm test                          # unit tests, node:test, ~1s
npx playwright install chromium   # once — the E2E suite needs the full chromium build
npm run test:e2e                  # loads the unpacked extension in headless Chrome
```

The E2E suite runs the extension against a mocked `suno.com`, studio-api and WAV host, so it never
spends a download from your account. Branded Chrome and the headless shell both refuse
`--load-extension`, which is why `playwright install chromium` is a separate step.

`test:e2e` pins `--test-concurrency=3`. Node's default is one worker per core and each E2E test
launches its own Chrome, so on a 24-core machine the default oversubscribes badly enough that
tests *time out* rather than fail — which reads as a broken extension, not a busy machine.
Measured over four runs: ~18s at 3, ~40s serial, and a spurious 122s timeout at the default.
Three is the compromise and it still flaked once out of three runs while the desktop was under
heavy load. **On CI, or whenever a timeout looks suspicious, re-run with `--test-concurrency=1`**
— it has never flaked, and 40s is a cheap way to tell a real failure from a starved one.

Packaging the extension:

```
npm run check:ext     # verify only — manifest, permissions, core purity, locales. Creates nothing
npm run build:ext     # ...then write dist/wav-exporter-for-suno-<version>.zip
npm run release:ext   # ...but only from a clean tree whose version has no ext-v tag yet; prints SHA-256
```

The zip holds exactly the files Chrome loads: `extension/store/**` and every `.md` are listing
material and internal notes, so they are excluded, and the build fails if the archive's contents
differ from that set in *either* direction. `release:ext` does not tag anything — it prints the
`git tag ext-v<version> && git push --tags` for you to run once the upload is accepted.

**Before submitting to the Web Store**, set `extension/manifest.json`'s `version` to `1.0.0` and
run `npm run release:ext`; record the printed SHA-256 against the tag.

## License

MIT — see [LICENSE](LICENSE).
