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
| `promo-440x280.png` | Small promo tile, 440×280 — `node scripts/make-icons.mjs --promo` |
| `screenshots/01-select.png` | 1280×800 — `test/e2e/screenshots.e2e.mjs` |
| `screenshots/02-progress.png` | 1280×800 — ″ |
| `screenshots/03-done.png` | 1280×800 — ″ |

The four `.md` files are copy, and copy is not pinned by tests the way pixel sizes are. What
`test/extension-manifest.test.mjs` does check is the handful of statements that would cost a
rejection or break a §0 promise: that every permission in `manifest.json` has a justification
section in `permissions.md`, that neither listing implies Suno endorses this or claims downloads
are without limit, that the policy names the real storage and the real hosts, and that the name and
short description fit Chrome's silent 45- and 132-character truncation.

## Four things the site owner has to decide before submitting

1. **Is the repository public?** *Decided: yes — the policy URL returns 200.* The privacy policy URL
   (`https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md`)
   only resolves if `romanticamaj/suno-toolkits` is public. A reviewer who gets a 404 on that field
   rejects the submission. If the repo is to stay private, publish the policy somewhere that is
   reachable without signing in — GitHub Pages from a small public repo is the cheapest option —
   and put that URL in the listing files and in `permissions.md` instead.
2. **The developer name and contact.** The dashboard requires a published developer name and, for a
   verified publisher, an email address. Neither is written into these files: the policy points at
   GitHub issues on purpose, so that no personal email ends up in a document that is public
   forever. Decide what the dashboard shows.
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
   table in the same file. Tick the three certifications. **Delete the `To verify before submission
   (D7)` blockquote from the S3 justification before pasting** — it is a note to yourself about an
   open check, and a reviewer reads "has not been re-checked" as an admission that the extension
   may talk to a host it did not declare.
6. **Privacy policy URL.** The URL above, once decision 1 is settled.
7. **Submit for review, then wait.** Allow a week. A first submission from a new developer account
   is slower than an update, and a permission that looks unusual buys a round of questions —
   `permissions.md` ends with short answers to the three most likely ones.

Before submitting, clear the one open verification in `permissions.md`: run a real download and
read the Doctor panel's `wav-host` probe, which reports the host that actually served the bytes. If
it is not `suno-data-uploads.s3.amazonaws.com`, the manifest's `host_permissions` and that file
both need the real host added before a reviewer — or a user — hits the failure.

## The promo tile and the icons

`scripts/make-icons.mjs` draws both from the same zero-dependency PNG encoder: three level-meter
bars on a dark disc, in the colours `extension/DESIGN.md` fixes. It is deterministic — re-running
it reproduces the files byte for byte — so a change to the artwork shows up as a real diff.

```
node scripts/make-icons.mjs            # extension/icons/icon{16,32,48,128}.png
node scripts/make-icons.mjs --promo    # ...and store/promo-440x280.png
```

The tile carries no text on purpose. A wordmark drawn in pixels looks like one; set the listing
copy over this tile in whatever tool you like.

## The screenshots

They are generated by an E2E test against the **mock** Suno (`test/e2e/mock-suno.mjs` +
`test/fixtures/suno-api`) — invented workspaces, invented takes, an invented 3/60 allowance.
§0 principle 3: no listing image may ever be taken against a real signed-in account.

`npm run test:e2e` only *checks* that the three images still render at 1280×800; it writes them to
a temp directory and leaves the checkout alone, because Playwright PNGs are not byte-stable and
would otherwise dirty the tree on every run. To actually refresh the files here:

```powershell
$env:UPDATE_SCREENSHOTS='1'; npm run test:e2e; $env:UPDATE_SCREENSHOTS=''
```
```bash
UPDATE_SCREENSHOTS=1 npm run test:e2e
```

Then read `git diff --stat extension/store/screenshots/` before committing.

## Replacing any of it with a design of your own

Drop your file over the one here, keeping the name and the pixel size. The test suite pins **only
the sizes** (`test/extension-manifest.test.mjs`): screenshots 1280×800, promo tile 440×280. It
does not care what is in the image, so a hand-made replacement will not turn the suite red.
