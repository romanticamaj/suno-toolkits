# Changelog

Two things ship from this repo, and they have separate version numbers:

- **WAV Exporter for Suno**, the Chrome extension: `extension/manifest.json`, tagged `ext-v<version>`
- **suno-toolkits**, the Claude Code plugin (skills + scripts): `.claude-plugin/plugin.json`

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

---

## WAV Exporter for Suno

### 1.0.1 — built 2026-12-01, awaiting Chrome Web Store review

#### Added
- **One folder per workspace.** Exports land in `<your folder>/<workspace name>/`, so projects
  never mix. An export started by 1.0.0 and resumed in 1.0.1 keeps writing where it began, so
  nothing it already saved is downloaded twice.
- **A note you can read, beside every take.** `<name>.txt` holds:
  - the style prompt and the excluded styles
  - the sliders (style influence, weirdness, creativity)
  - the model, length, voice and lyrics
  - which files belong to the take

  It is written in the interface language, next to the `.wav` and the full-metadata `.json`.
- **Progress outside the tab.**
  - The toolbar icon shows how far the export is, then ✓ or !.
  - The tab title shows the count.
  - One system notification says how the export ended, only if you were busy elsewhere. Click it
    to go back.

#### Changed
- **Gentler on Suno.** WAV requests now go out one at a time, about 2 s apart (1.5 s + up to 1 s
  of jitter), instead of five at once. Transfers are as fast as before; a 100-take export starts
  about three minutes later.
- New permission: `notifications`, used only for that one end-of-export notice
  ([why](extension/store/permissions.md)).

#### Fixed
- At 1280 px wide, the header (allowance ⓘ, language, version) and the run dock no longer overlap.
- Pressing **Doctor** while the page was still loading cut off the reads already in flight, and the
  header then showed the WAV route and allowance as "—" for the rest of the session. Reconnecting
  now lets those reads finish. (Found on a live run, 2026-12-03.)
- After an export the header shows the run's own billing reading, so it is never "—" or out of
  date after a run.
- Exporting a workspace that is already saved no longer says "Downloaded 555 MB" when nothing was
  fetched; size and speed count only what the run transferred.
- The tab title no longer reads "0/0 exported" before the workspace is listed; it names the stage.

### 1.0.0 — 2026-11-28, live on the [Chrome Web Store](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne)

The first release:
- Browse and filter a Suno workspace.
- Preview every file name before spending anything.
- Export lossless 48 kHz / 16-bit WAV with a full-metadata JSON per take.
- Verify each file by size and by the clip id embedded in it.
- Resume an interrupted export.
- Doctor: seven pre-flight checks.
- Allowance guard and tripwire.
- English and 繁體中文, dark and light.

---

## Maintenance tooling (repo only, not shipped)

### 2026-12-01
- `npm run probe:api` ([`scripts/api-probe.mjs`](scripts/api-probe.mjs)) compares Suno's live API
  responses with every field the code reads. It is read-only and spends nothing.
- The [`suno-api-repair`](.claude/skills/suno-api-repair/SKILL.md) skill: symptom → probe →
  fixture and failing test → fix → release zip.
- [`docs/regression-checklist.md`](docs/regression-checklist.md): what pins each shipped feature,
  and the live checks only a signed-in run can do.
