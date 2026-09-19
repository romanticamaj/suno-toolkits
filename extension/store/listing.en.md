# Web Store listing — English

Copy the marked blocks into the corresponding fields in the Chrome Web Store dashboard.

**Category:** Productivity
**Languages:** English, 繁體中文 (zh_TW)
**Privacy policy URL:** `https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md`

## Name (max 45 characters)

<!-- name -->
WAV Exporter for Suno
<!-- /name -->

## Short description (max 132 characters)

<!-- summary -->
Export your own Suno songs as lossless WAV with full metadata, into a folder you choose. Unofficial, open source.
<!-- /summary -->

## Detailed description

<!-- description -->
Export the songs in your own Suno workspaces as lossless WAV files, with their metadata, into a
folder on your computer that you pick yourself.

Three steps:

1. Choose one of your workspaces.
2. Tick the takes you want.
3. Pick a folder and start. The files land there.

What you get:

- Lossless WAV, 48 kHz / 16-bit stereo, exactly as Suno renders it.
- A JSON sidecar beside every WAV holding that song's full metadata — title, prompt, style, model,
  duration, ids — as Suno returned it, plus one `_download_result.json` summarising the run.
- Resume. An export of sixty songs takes a while; if you close the tab, reload, or lose the
  network, press Resume and it carries on. Files that are already downloaded and verified are
  skipped rather than fetched again.
- A Doctor panel that checks, before you spend anything, that you are signed in, that your plan
  and allowance can be read, that your workspaces list, and that the output folder is writable.
- English and 繁體中文 interface.

How it works, in one paragraph: the extension uses the Suno session you are already signed in with
in the same browser, and calls Suno's own API from a suno.com tab — the same endpoints the Suno web
app itself uses, billed the way Suno bills them. It sends nothing anywhere else. There is no
account, no server and no analytics. Your songs are written only to the folder you chose. See the
privacy policy for exactly what is stored and where.

Before you install, two honest notes:

- **Exporting WAV requires a Suno plan that includes WAV downloads.** This extension cannot grant,
  extend or work around what your plan allows, and it has no "force" or "bypass" option of any
  kind. On the counted (legacy) download route it reads your remaining allowance and refuses to
  start a batch larger than it; on the Studio route, where there is no per-download counter to
  subtract from, it watches that counter instead and stops the run if it ever moves.
- **On the Studio download route, as measured in September 2026, exports did not increase the
  account's monthly download counter.** That is an observation of how Suno behaved on one account
  at one point in time, not a promise about how it will behave for you. The extension re-reads the
  counter as soon as the first files land and stops the run if it moves, so a change on Suno's side
  costs you a few downloads rather than a month's worth.

Not affiliated with, endorsed by, or sponsored by Suno, Inc. "Suno" is a trademark of Suno, Inc.
Your use of Suno remains subject to Suno's Terms of Service.

Open source, MIT licensed: https://github.com/romanticamaj/suno-toolkits
<!-- /description -->
