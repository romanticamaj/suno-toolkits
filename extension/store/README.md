# Web Store listing assets

Everything in this directory is **listing material only**. It is uploaded to the Chrome Web Store
dashboard by hand; none of it is shipped to a user. `scripts/build-extension.mjs` excludes this
whole directory — and every `.md` under `extension/` — from the packaged `.zip`, and asserts the
archive's contents against that set in both directions, so neither a stray doc nor a dropped
source file can reach a reviewer unnoticed.

| File | What it is |
|---|---|
| `privacy-policy.md` | The published privacy policy. English body, 繁體中文 translation in the lower half of the same file, so one URL serves both. This is the document the dashboard's *Privacy policy URL* field points at, and the one a reviewer reads against the permissions |
| `listing.en.md` | English store listing: name, short description, detailed description, category. Fields to paste are inside `<!-- name -->` / `<!-- summary -->` / `<!-- description -->` markers |
| `listing.zh_TW.md` | The same, in 繁體中文, for the zh_TW locale of the listing |
| `permissions.md` | Everything the review forms ask for: single purpose, one justification per declared permission, the remote-code answer, and a suggested answer to every question on the privacy practices form |
| `promo-440x280.jpg` | Small promo tile, 440×280, **the one uploaded** (2026-12-04): headline + the real hero screenshot — see *The promo tile and the icons* |
| `promo-marquee-1400x560.jpg` | Marquee promo tile, 1400×560, uploaded with it |
| `promo-440x280.png` | The text-free tile `node scripts/make-icons.mjs --promo` draws. Not uploadable as is (it has an alpha channel); kept because the icons and it come from one deterministic generator |
| `screenshots/01-select.png` | 1280×800, real account — see *The screenshots* |
| `screenshots/02-progress.png` | 1280×800 — ″ |
| `screenshots/03-done.png` | 1280×800 — ″ |

The four `.md` files are copy, and copy is not pinned by tests the way pixel sizes are. What
`test/extension-manifest.test.mjs` does check is the handful of statements that would cost a
rejection or break a §0 promise: that every permission in `manifest.json` has a justification
section in `permissions.md`, that neither listing implies Suno endorses this or claims downloads
are without limit, that the policy names the real storage and the real hosts, and that the name and
short description fit Chrome's silent 45- and 132-character truncation.

## Four things the site owner has to decide before submitting

1. **Where the privacy policy lives.** *Decided 2026-12-03:* on the author's site,
   `https://www.garyhsieh.com/suno-toolkits/privacy` (source: `privacy-policy.md` here; the site
   repo `garyhsieh` carries the rendered copy, and the two must be changed together). The listing
   files and `permissions.md` give that URL. The store's homepage and support links go to
   `https://www.garyhsieh.com/suno-toolkits` (contact: `#contact`). The listing does not mention
   open source or GitHub.
2. **The developer name and contact.** *Decided 2026-12-03:* the contact is the `#contact` section
   of the page above, which uses the address the author's site already publishes. These files
   name no email of their own.
3. **Does the "Studio route did not increase the counter" sentence stay in the listing?** Both
   `listing.en.md` and `listing.zh_TW.md` carry it, hedged as a September 2026 measurement rather
   than a promise. The risk is not that it is untrue — it is that a reviewer can read it as the
   selling point, i.e. as advice on getting around a third party's download quota, which is the
   reading that costs a rejection and is awkward to argue out of afterwards. The listing loses
   little without it: what a user needs to know is that WAV export needs a paid plan and that the
   extension never forces anything. **Suggested: remove it from both listings and keep it where it
   belongs**, in `docs/2026-09-suno-download-limits.md`. *Decided 2026-11-28: removed from both
   listings; the measurement stays in the docs.*
4. **Does the privacy practices form still answer *No* to Authentication information?** The table
   in `permissions.md` says *No* because the token never leaves the browser for anywhere but Suno.
   But the extension does now read a session credential out of the page's requests, and a reviewer
   comparing that sentence in the privacy policy with a *No* on the form can read it as an
   undisclosed collection, which is a rejection reason. Ticking *Yes* is the cautious reading, at
   the cost of a stricter-looking listing. Not decided here — the table still says *No*.

## Submitting

The developer account costs a one-time registration fee, paid by the site owner. Once that exists:

1. **Package.** Decide the launch version first — set `version` in `extension/manifest.json` to
   `1.0.0` (it sits at `0.1.0` while unreleased) — then run `npm run release:ext`. That refuses to
   build if any shipped-code promise is broken, if the working tree is dirty, or if `ext-v<version>`
   already exists, so a clean build is also the last review check. Keep the printed **SHA-256**: it
   is what ties the uploaded file to the commit. After the upload is accepted, run the
   `git tag ext-v<version> && git push --tags` the script prints. (`npm run build:ext` does the same
   packaging with no git gate, for trying things out.)
2. **New item → upload the `.zip`.** Draft it first; nothing is submitted until the last step.
3. **Store listing.** Paste from `listing.en.md` into the default (English) listing: name, short
   description, detailed description, category *Productivity*. Then add the 繁體中文 locale and
   paste `listing.zh_TW.md` into it. Paste only what is inside the markers — the surrounding
   headings in those files are notes to you, not copy.
4. **Graphics.** Upload the three screenshots (1280×800) and `promo-440x280.png`. Chrome also
   offers a 1400×560 marquee tile; it is optional and there is none here.
5. **Privacy practices.** Paste the single-purpose sentence and the per-permission justifications
   from `permissions.md`, answer *No* to remote code, and fill the data-usage questions with the
   table in the same file. Tick the three certifications.
6. **Privacy policy URL.** The URL above, once decision 1 is settled.
7. **Submit for review, then wait.** Allow a week. A first submission from a new developer account
   is slower than an update, and a permission that looks unusual buys a round of questions —
   `permissions.md` ends with short answers to the three most likely ones.

The WAV host (D7) is verified: on 2026-11-06 both the Studio and the legacy route served the bytes
from `suno-data-uploads.s3.amazonaws.com`, the one host in `host_permissions`. If the Doctor panel's
`wav-host` probe ever names another host, the manifest and `permissions.md` both need it added.

## The promo tile and the icons

`scripts/make-icons.mjs` draws both from the same zero-dependency PNG encoder: three level-meter
bars on a dark disc, in the colours `extension/DESIGN.md` fixes. It is deterministic — re-running
it reproduces the files byte for byte — so a change to the artwork shows up as a real diff.

```
node scripts/make-icons.mjs            # extension/icons/icon{16,32,48,128}.png
node scripts/make-icons.mjs --promo    # ...and store/promo-440x280.png
```

That generated tile carries no text and has an alpha channel, which the dashboard refuses ("24-bit
PNG, no alpha"). The tiles actually on the listing are the two `.jpg` files: dark background, the
headline "Your Suno songs as lossless WAV" in Archivo with WAV in the accent blue `#4c8dff`, and
`docs/images/hero-dark.png` beside it — the same look as the English promo reel's cover. They were
rendered from a small HTML page with Playwright; to change one, redraw it at the same pixel size and
save it as JPEG (no alpha), then upload it under *Graphic assets*.

The listing's promo video is the English reel on YouTube: `https://www.youtube.com/watch?v=JjcYutUrbYs`.

## The screenshots

**Owner decision, 2026-12-03:** every published screenshot is a real one, taken on the owner's own
signed-in account (workspace "Jazzhop Cafe 20260824"; six real takes exported into OPFS on the
Studio route, which Suno did not count: downloads stayed 0/60). This replaces the earlier rule that
listing images came only from the mock. The same capture also feeds `docs/images/*.png` (README),
the garyhsieh.com/suno-toolkits images and the English promo reel.

They are made by a script that lives with the reel, not in this repo, because it signs in with the
owner's real session:
`D:/projects/claude-reels/projects/20261203_WAVExporter_EN_Reels/edit/capture-real.mjs <outDir>`
(set `SELECT_ONLY=1` to re-shoot just the selection screens without exporting). It writes 2x-DPR
PNGs; `screenshots/*.png` are those resized to 1280×800 and `docs/images/*.png` to 1440×900. The
output folder label "OPFS (test mode)" is relabelled "Music / Suno" in the pixels.

`npm run test:e2e` (E-9) still renders the three moments against the **mock** at 1280×800, but only
as a layout check: it writes to a temp directory and never touches the files here.

## Replacing any of it with a design of your own

Drop your file over the one here, keeping the name and the pixel size. The test suite pins **only
the sizes** (`test/extension-manifest.test.mjs`): screenshots 1280×800, promo tile 440×280. It
does not care what is in the image, so a hand-made replacement will not turn the suite red.
