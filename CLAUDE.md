# CLAUDE.md

Guidance for Claude Code working in this repo.

## What this repo is for

`suno-toolkits` automates Suno AI from Claude Code: batch-submit `prompts.json` files, then download the results as lossless WAV + metadata sidecars.

It also ships a **Chrome extension** (`extension/`) — a second delivery form of `suno-download`, not a second product, for people who want the WAVs without Node or Claude Code. The pure logic (naming, `--only`, paging, WAV verification, billing/quota, poll reading) has its **single source of truth in `extension/src/core/`**; the Node scripts import exactly those files through `lib/download-core.mjs`, so the two can never name or verify a clip differently. Spec and progress for the extension: `docs/plans/2026-09-19-suno-download-chrome-extension.md` (+ `…-tests.md`) and `docs/plans/2026-09-19-suno-download-chrome-extension.progress.md`.

## Current state (update this when it changes)

As of 2026-12-01:
- **Extension 1.0.0** is live on the Chrome Web Store, item `jhaellkdpkjjhehlkbnkngmdkeahpnne`, tagged `ext-v1.0.0`.
- **1.0.1** is committed and its zip built (`npm run release:ext`), waiting for the owner to upload it. It adds the `notifications` permission, so the upload also needs that section of `extension/store/permissions.md` pasted into the dashboard. Tag `ext-v1.0.1` only after the owner reports it accepted. What it contains: `CHANGELOG.md`.
- **Plugin** is at 0.14.0. 1.0.1 touched only `extension/src/app/`, so the plugin did not move.
- **Web Store dashboard work is always the owner's.** Claude in Chrome cannot script `chrome.google.com/webstore` pages.

Where the newer pieces live:

| Piece | File | Notes |
|---|---|---|
| Spaced WAV requests | `extension/src/app/wav-source.mjs` `KICK_GAP_MS` / `KICK_JITTER_MS` | One shared gate; the wait is tagged `'kick-gap'` so test clocks keep it out of pinned sleep sequences |
| Badge, tab title, end notification | `extension/src/app/attention.mjs` | Every browser call is injected from `main.mjs`; nothing in it may throw into a run |
| Project folder | `OutputDir.dir()`, the job's `folder` | A job without `folder` (made by 1.0.0) resumes in the picked folder. Never "migrate" it: C7 would miss its files and download them again |
| `<name>.txt` note | `extension/src/app/song-notes.mjs` | Labels come from `strings.mjs` `view.details`; times are UTC so the note is reproducible |
| API drift probe | `scripts/api-probe.mjs`, `npm run probe:api` | `CONTRACT` lists every field the code reads; update it whenever a reader changes |

## The design rule: keep the model out of the loop

**Every skill here is a script you launch, not a procedure you perform.** The model's job is to prepare arguments, launch one Node process, and report from its result file. That is the entire reason this repo exists.

| Task | Scripted | Model-driven |
|---|---|---|
| Submit 36 prompts | ~4 model turns | ~110 |
| Download a 60-clip workspace | ~2 model turns | ~25 |

Roughly **a fifteenth of the tokens for identical work**, because a turn-by-turn UI loop re-sends the whole conversation on every click.

So: **never step through Suno's UI by hand because it feels more controllable.** It is not more reliable either — the model-driven path has never survived a Suno redesign; it just fails less visibly. The worst recorded case pasted a full lyric into the Styles box, reported success, and spent a generation on garbage. A script that throws `no "Exclude styles" anchor` is the safer failure.

`references/path-b.md` documents the Claude-in-Chrome loop as a **fallback**, for three cases only:
- a prompt sets `audio_reference` (the script refuses those — the Browse/Remix modal is not automated)
- the script is broken by a UI change and a batch is urgent
- the user explicitly asks to watch it step by step

Reaching for Path B for any other reason is a bug in your judgement, not a preference.

The extension obeys the same rule from the other side: its engine runs the whole job inside the extension's own tab and the model is not in that loop at all. Your part there is the code and the tests, never clicking through a run.

## Check the environment before spending anything

In order, before any run that costs credits or minutes:

1. **First use on a machine** — `npm install && npx playwright install chrome`.
2. **`--doctor`** — ~15s, opens Chrome, probes every selector, creates nothing. If it reports `sign-in required (no TTY)` you *cannot* fix it from the Bash tool: give the user the exact `--login` command and ask them to run it with a `!` prefix.
3. **`--dry-run`** on an unfamiliar batch — fills and verifies the entire form, stops short of Create. Costs nothing.

Only then submit. A failed `--doctor` means Suno's UI drifted: the runner writes `_submit_failure_<ts>.json` + `.png` containing the full current form shape, which is enough to repair the selector **without a second browser run**.

The extension's equivalent of `--doctor` is its **Doctor panel** (probes D1–D7: bridge, token, billing, workspace list, output folder, WAV host permission, and the host that actually served the bytes). Same purpose — prove the environment before anything is spent — and the same rule: run it first. Neither it nor `npm run test:e2e` can stand in for a real signed-in run, so the live checks that do need one are listed as L-1…L-7 in `docs/plans/2026-09-19-suno-download-chrome-extension-tests.md` §4; those are the site owner's to run, not yours.

## Tests

`npm test` — `node:test`, zero dependencies, runs in about a second.

Covers `skills/suno-submit/scripts/lib/queue-core.mjs`, the pure logic (title construction, `NO ` stripping, `--only` resolution tiers, `resolveModel`). That file is small but it is where silent regressions land — a model shorthand missing from `resolveModel` downgrades the batch to v5.5 **without failing**. Add a test with any change there, and when Suno ships a new model, add it to the known list *and* to the test.

It also covers the extension: all of `extension/src/core/**`, and the `src/app/` modules that take their browser objects as injected dependencies (`engine.mjs`, `doctor.mjs`, `output-dir.mjs`, `suno-client.mjs`, `strings.mjs`). So `npm test` is the test command for extension work too.

```
npx playwright install chromium   # once — branded Chrome refuses --load-extension
npm run test:e2e                  # loads the unpacked extension against a mocked suno.com
```

The E2E suite spends nothing: Suno, studio-api and the WAV host are all mocked. It pins `--test-concurrency=3` because each test launches its own Chrome and Node's default (one worker per core) oversubscribes badly enough that tests *time out*, which reads as a broken extension rather than a busy machine. Three is a compromise and it has still flaked under load — **re-run a suspicious timeout with `--test-concurrency=1`** before believing it.

Two rules that are not style:

- **`extension/src/core/` must stay pure.** No `node:`, no `chrome.`, no `window`/`document`, no `fetch(` — **including in comments**, because both the U-0 test and `npm run check:ext` match on the raw text and neither of them parses JavaScript. A stray mention in a doc comment fails the build; write it as "the extension's fetch helper" instead.
- **A change in `core/` is a change to both callers.** Ask what it does to `download.mjs` as well as to the extension. Two things on the Node side are pinned by tests and will fail loudly: `_download_result.json`'s fields and their exact order (I-14 deep-equals a sample against `writeResult()`, in both directions), and how the script reaches core — it must import from `lib/download-core.mjs` (U-19), keep `'8 in flight'` in the source, and never import `DOWNLOAD_POOL`. The `console.*` messages in `download.mjs` are *not* asserted anywhere, which makes them the dangerous ones: the Task 0.3 contract is that the CLI output stays word for word identical, and nothing will stop you breaking it. Before touching one, check whether the L-2 dry-run comparison in `docs/plans/…progress.md` has actually been run yet.

The browser-driving scripts are deliberately not unit-tested; `--doctor` and `--dry-run` are their live smoke tests.

**Before every release zip**, walk `docs/regression-checklist.md`: one row per shipped feature, with the tests that pin it and the live checks only the owner can run.

**When Suno changes its API** and runs start failing, use the `suno-api-repair` skill (`.claude/skills/suno-api-repair/`). Its core is `npm run probe:api`, which compares Suno's live responses with every field the code reads. It is read-only, runs on the shared signed-in profile and spends nothing; `--wav` is opt-in. The tests run on fixtures and cannot see API drift; the probe can.

## Conventions

- **Never `git add -A` or `git add .`** — this checkout is often shared with another session working in it. Stage explicit paths only. (Broad globs have twice swept another session's uncommitted work, and once moved `package.json` out of the repo.)
- `--out` on `download.mjs` **defaults to the current directory**. Always pass it explicitly.
- **Two version numbers, two triggers.** `.claude-plugin/plugin.json` is the plugin — the number `/reload-plugins` shows — and it is bumped for a change under `skills/`, `lib/` or `extension/src/core/` (core is shared, so a change there changes the skill). `extension/manifest.json` is the extension, and it is bumped only for a change the extension ships, i.e. anything under `extension/` other than `store/**` and the `.md` files. A change to `core/` is usually both. The extension has been released (1.0.0), so **every shipping change bumps the manifest**. The exception is a version that is built but not yet uploaded: changes can still fold into it, but its zip must be rebuilt and the old SHA-256 thrown away. Record each version in `CHANGELOG.md`.
- **`npm run check:ext` before committing anything under `extension/`.** It is ~1s, creates nothing, and it enforces the promises a reviewer will hold us to (permission arrays exactly as declared, core purity, locale parity, what goes in the zip).
- The Chrome profile lives outside the repo on purpose: it holds real credentials. Never point `--profile` inside a checkout, and never commit one.
- For the same reason, **never point the extension's output folder (the File System Access directory) inside a checkout** while testing. It is a real folder handle with write access, the run drops WAVs, sidecars and `_download_result.json` into it, and a `git add` of a path that later swept it would commit audio. Use a temp directory outside the repo.
