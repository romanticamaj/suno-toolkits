# AGENTS.md

Instructions for AI coding agents (Codex, Cursor, Copilot, Gemini, …) working in this repo.

**[`CLAUDE.md`](CLAUDE.md) is the source of truth.** Read it in full before changing anything. This
file is the short version, for tools that read `AGENTS.md`. If the two ever disagree, CLAUDE.md wins;
fix this file.

## What this is

- `skills/`, `lib/`: a Claude Code plugin that batch-submits prompts to Suno and downloads
  workspaces as lossless WAV + metadata JSON (Node + Playwright).
- `extension/`: **WAV Exporter for Suno**, a Chrome MV3 extension that does the download half
  without Node. 1.0.0 is live on the Chrome Web Store; 1.0.1 is built and awaiting upload (see
  CLAUDE.md, *Current state*, and [`CHANGELOG.md`](CHANGELOG.md)).
- `extension/src/core/`: pure logic **shared by both** (naming, paging, billing, polling, WAV
  verification). The Node scripts import it through `lib/download-core.mjs`.

## Commands

```bash
npm test             # unit tests (node:test), ~15 s — run before every commit
npm run check:ext    # permissions, core purity, locale parity, zip contents — ~1 s
npm run test:e2e     # unpacked extension in real Chromium vs a mocked Suno, ~2 min
npm run probe:api    # live API shape check (needs the owner's signed-in profile; read-only)
npm run release:ext  # release zip + SHA-256, clean tree only
```

## Rules that are not style

1. **Never `git add -A` / `git add .`.** Other sessions share this checkout. Stage explicit paths.
2. **`extension/src/core/` stays pure.** No `node:`, `chrome.`, `window`, `document`, or
   `fetch(`, **not even in comments**: the guards match raw text.
3. **A `core/` change is a change to both callers.** Keep `download.mjs` console output word for
   word, keep the `_download_result.json` key order (test I-14), and bump
   `.claude-plugin/plugin.json`.
4. **Permissions are a review.** `manifest.json`, `EXPECTED_*` in `scripts/build-extension.mjs`,
   `test/extension-manifest.test.mjs` and `extension/store/permissions.md` change together, or not
   at all.
5. **Every shipped extension change bumps `extension/manifest.json`** and gets a `CHANGELOG.md`
   entry.
6. **Nothing from a real account in the repo.** No Chrome profile, no output folder, no raw API
   responses. Fixtures are invented data shaped like the real thing.
7. **Never spend the owner's credits or downloads** to test or diagnose. Signing in, paying and the
   Web Store dashboard are the owner's.
8. **Keep the model out of the loop.** Fix the scripts; don't drive Suno's UI by hand.

## When Suno breaks something

Follow [`.claude/skills/suno-api-repair/SKILL.md`](.claude/skills/suno-api-repair/SKILL.md):
1. Offline gates.
2. `npm run probe:api`.
3. Update the fixture and write a failing test.
4. Fix it.
5. Walk [`docs/regression-checklist.md`](docs/regression-checklist.md).
6. Release zip for the owner.
