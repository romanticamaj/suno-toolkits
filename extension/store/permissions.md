# Chrome Web Store review answers

Paste-ready text for the dashboard. Every field the reviewer sees is below, in the order the
form asks for it. Keep it in sync with `extension/manifest.json` — the test suite
(`test/extension-manifest.test.mjs`) fails if a declared permission has no section here.

---

## Single purpose

> Download the user's own Suno songs as WAV files with metadata into a folder they choose.

---

## Permission justifications

### `storage`

The extension stores three things in `chrome.storage.local`, all of them local to the user's
machine and none of them personal data:

1. **Download progress.** A WAV export can run for an hour over dozens of songs. The state of the
   run is saved after each file so that a closed tab, a reload or a crash can resume where it
   stopped instead of re-downloading everything.
2. **A single-run lock.** One row records which tab currently owns the export, so two tabs cannot
   run the same job at once and write over each other's files.
3. **Interface preferences.** Language (English / 繁體中文), light or dark theme, the widths the
   user dragged the workspace list and table columns to, and the timestamp of the user's
   acknowledgement of the first-run explanation, so it is not shown again.

No token, no credential and no song content is ever placed in storage.

### `notifications`

An export of dozens of songs runs for many minutes, and users switch to other work while it runs.
When a run ends, the extension shows **one** local system notification saying how it ended: all
songs saved (with the count and the folder name), some songs not saved, paused because suno.com
needs the user to sign in again or its tab was closed, or failed. It is shown only if the
extension's tab is not the one the user is looking at, never when the user stopped the run
themselves, and never during the run. Clicking it brings the extension's tab back to the front.

The notification is built locally from the run's own state. It contains no song titles, no
account details, and nothing is sent anywhere to show it. The extension shows no other
notifications: no promotions, no reminders, nothing outside an export the user started.

### `https://suno.com/*`

Two content scripts are injected into suno.com, and they are the only way the extension reaches
Suno:

- One observes the requests Suno's own page sends to Suno's API, meaning those to `suno.com/a/`
  and to `studio-api-prod.suno.com`, and reads the session token they carry in their
  `Authorization` header, which is the user's existing session; the page does not hand it to
  extensions directly. To do that it runs at `document_start` in the page's own world, and observes
  `fetch` and `XMLHttpRequest` without changing what they do: every request goes out and comes
  back as the page made it. It looks at nothing but the destination of a request until that is
  Suno's API, and at nothing but that one header after. The token is kept in that page's memory
  only, is never stored or logged, and is never sent anywhere but Suno. Scripts in that page
  already hold this session, so the content script's message channel, which answers only messages
  from the same window, adds no exposure beyond what the page already has.
- The other issues the API calls to `studio-api-prod.suno.com` from within that page, so they carry
  suno.com as their origin. Because the requests originate in a suno.com frame, the extension needs
  **no host permission for `studio-api-prod.suno.com` at all**.

The calls made are: list the user's workspaces and songs, start the WAV render for the songs the
user selected, fetch the download link for each finished WAV, and read the account's plan and
remaining download allowance so that, on the counted (legacy) download route, a batch larger than
the allowance can be refused.

The extension also uses this host to find an open suno.com tab, or open one, because a content
script needs a page to run in.

### `https://suno-data-uploads.s3.amazonaws.com/*`

The bucket Suno serves finished WAV files from. When a render completes, Suno's API returns a
time-limited signed URL on this host; the extension fetches that exact URL and streams the bytes
into the folder the user picked. The URL is always read out of Suno's response — never constructed
from a song id or a bucket path — and is never stored.

---

## Remote code

**No.** The extension executes no remote code. It loads no script, stylesheet, font, frame or
WebAssembly module from outside its own package; there is no `eval`, no dynamic script injection
and no CDN. A test in the repository (`extension sources contain no absolute URLs`) fails if any
shipped source file so much as names an external URL, and the packaging script re-runs the same
check before a `.zip` is produced.

---

## Privacy practices form — suggested answers

**Are you collecting any of the following user data?**

| Category | Answer | If asked why |
|---|---|---|
| Personally identifiable information | **No** | Never read, never stored, never transmitted. |
| Health information | **No** | — |
| Financial and payment information | **No** | The extension reads the account's remaining download allowance from Suno's own API in order to display it and, on the counted (legacy) download route, to refuse an oversized batch. It is read in memory for that check, is not stored, and is not transmitted anywhere. No payment details are accessed. |
| Authentication information | **No** | The extension uses the session the user is *already* signed in with on suno.com. The session token is observed on the requests Suno's own page sends to Suno's API and is kept only in that page's memory. It is never stored, never logged, and never sent anywhere but Suno's own API. |
| Personal communications | **No** | — |
| Location | **No** | — |
| Web history | **No** | — |
| User activity | **No** | No analytics, no telemetry, no crash reporting. |
| Website content | **No** | Song titles and metadata are fetched from Suno's API and written into the user's chosen folder at the user's request. They are neither collected nor transmitted to the developer or any third party. |

**Certifications** — all three can be checked:

- I do not sell or transfer user data to third parties, outside of the approved use cases. ✔
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose. ✔
- I do not use or transfer user data to determine creditworthiness or for lending purposes. ✔

**Privacy policy URL**

`https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md`

This URL only works once the repository is public. See `README.md` in this directory.

---

## What a reviewer is most likely to ask about

Short answers, in case the review comes back with a question:

- **Why does it need the user's session token?** Because it acts as the signed-in user against
  Suno's own API. There is no other way to list the user's own songs or obtain their download links.
- **Why does it wrap `fetch` and `XMLHttpRequest`?** The page does not hand the session token
  to extensions directly; it is carried on the page's own requests to Suno's API. The wrappers
  observe; they change no argument, return value or error, and a failure inside them cannot stop
  the page's request. The token they see stays in that page's memory.
- **Does it circumvent anything?** No. It calls Suno's own API with the user's own
  credentials, and it has no "force" or "bypass" option of any kind. It reads the account's
  download allowance and, on the counted (legacy) download route, refuses to start a batch larger
  than what remains; on the Studio route it re-reads that counter as the first files land and stops
  the run if it moves.
- **Does the data leave the machine?** No. Requests go to Suno and nowhere else; the files land in
  a folder the user selected through Chrome's own folder picker.
