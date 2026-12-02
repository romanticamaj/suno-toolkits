# Privacy Policy — WAV Exporter for Suno

**Effective date: 2026-11-06** · **Last updated: 2026-12-03** (version 1.0.1)

This policy describes the Chrome extension *WAV Exporter for Suno*. The English text is
authoritative; a 繁體中文 translation follows it.

## Who publishes this

WAV Exporter for Suno is published by Gary Hsieh (謝冠宇). This policy is published at
https://www.garyhsieh.com/suno-toolkits/privacy

Questions, corrections and privacy requests: https://www.garyhsieh.com/suno-toolkits#contact — that
is the contact channel for this extension. No email address is collected from users.

## What we collect

**Nothing.** The extension has no server, no account and no analytics. Nothing you do with it is
reported to the developer or to any third party. Every network request it makes goes to Suno, and
only to Suno (the hosts are listed under *Network connections* below).

## Your Suno sign-in session

The extension works by acting on your behalf in your own browser, using the session you are
already signed in with on suno.com.

- A content script running on suno.com observes the requests Suno's own page sends to Suno's API,
  meaning those to `suno.com/a/` and to `studio-api-prod.suno.com`, and reads the session token
  they carry in their `Authorization` header; the page does not hand the token to extensions
  directly. It looks at the destination of the page's requests only to recognise those; it does
  not read their content, and it does not change them.
- The token is **kept only in that page's memory**, for as long as the page is open. For each API
  call it is read from there and attached to that call, and the extension's own page receives it
  only momentarily, to confirm that one exists. It is never written to `chrome.storage`, never
  written to IndexedDB, never written to a file, never logged to the console, and never sent
  anywhere other than Suno.
- Calls go to Suno's own API at `studio-api-prod.suno.com` and are issued from inside the suno.com
  page, so they carry suno.com as their origin.

The token is used only to call Suno's API on your behalf, for these four things:

1. list your workspaces and the songs in them,
2. start the WAV render for the songs you selected,
3. obtain the download link Suno issues for each finished WAV,
4. read your account's plan and download allowance (`/api/billing/info/`), so the extension can
   tell you which download route applies and, on the counted (legacy) route, refuse to start a
   batch larger than your remaining allowance.

The extension does not create, modify or delete any song, playlist or post in your Suno account,
and it does not read anyone else's content.

## A suno.com tab

To make those calls the extension needs a suno.com page to run in. It uses a suno.com tab you
already have open, or opens one itself in the background. It never reloads or closes a tab you
opened; if the session token in your tab is missing or has expired, it opens its own tab instead,
and only that tab is ever reloaded. You can close it once an export has finished.

## What is stored on your computer

Two local stores, both belonging to the extension, both on this machine only:

| Store | Contents | Why |
|---|---|---|
| `chrome.storage.local` — `job` | The current or last export: which songs, which files, how far it got | Lets an interrupted export resume instead of starting over |
| `chrome.storage.local` — `activeJob` | `{ jobId, timestamp }` | Keeps two tabs from running the same export at once |
| `chrome.storage.local` — `ui` | Interface language, light/dark theme, the widths you dragged the workspace list and table columns to, and the time you acknowledged the first-run explanation | Remembers your preferences |
| **IndexedDB** — database `wav-exporter`, store `handles`, key `outDir` | The handle for the output folder you picked | A folder handle is a browser object that `chrome.storage` cannot hold; without it you would be asked to pick your folder on every launch. It is a handle, not a path string |

No token, no song audio and no personal data is kept in either store.

## What is written to disk, and where

Only into the folder **you** choose yourself through Chrome's folder picker. The extension has no
access to any other folder. Inside that folder it creates one subfolder per Suno workspace, named
after the workspace, and writes into it:

- the WAV file for each song you selected,
- a `<filename>.json` sidecar next to each WAV, holding that song's metadata as Suno returned it,
- a `<filename>.txt` note next to each WAV: the same song details (title, style prompt, lyrics,
  model, length, sliders) in plain text, for you to read,
- one `_download_result.json` summarising the run.

The extension reads files back from that folder for one purpose only: to check its own work —
whether a WAV it wrote earlier is already complete and belongs to the song it was meant for, so it
can skip re-downloading it. It does not index, scan, upload or transmit the contents of your folder.

## Notifications and the toolbar icon

While an export runs, the extension's toolbar icon shows its progress and the tab title shows the
count. When an export ends while you are in another tab or window, the extension shows **one**
system notification saying how it ended (the `notifications` permission). The notification is
created on your computer by Chrome; its text is the export's result, and nothing about it is sent
anywhere. No notification is shown while you are looking at the extension's tab, or when you
stopped the export yourself.

## Network connections

The extension connects only to these hosts, all of them Suno's:

| Host | What for |
|---|---|
| `suno.com` | The page the content scripts run in, and the tab the extension opens |
| `studio-api-prod.suno.com` | Suno's own API — the four calls listed above |
| `suno-data-uploads.s3.amazonaws.com` | Downloading the WAV, from the time-limited link Suno itself issued for it |
| Suno's image hosts (`*.suno.ai`, `*.suno.com`) | Showing each song's cover art in the list. Sent with no referrer and no sign-in token |

There is no analytics endpoint, no crash reporter, no telemetry of any kind, and no remote code:
the extension loads no script, stylesheet, font or frame from anywhere outside its own package.

A few links open a page in a new tab, and only when you click them: a song's page on suno.com
("Listen on Suno"), suno.com itself (to sign in), and the extension's page on the author's site
(garyhsieh.com/suno-toolkits). The extension sends nothing with them; what that page does is up to that site.

## Retention and deletion

Nothing is retained anywhere but your own computer, and you can remove all of it at any time:

- Removing the extension from Chrome deletes its `chrome.storage.local` rows and its IndexedDB
  database with it.
- Without uninstalling, the extension's own controls let you discard a finished or unfinished job
  and let it forget the chosen folder.
- The WAV and JSON files in your folder are ordinary files that belong to you. The extension never
  deletes a finished file of yours, and removing the extension does not touch them.

## Third parties

None. No data is sold, shared, or disclosed to anyone, because none is collected.

## Children

The extension is a tool for people who already hold a Suno account. It is not directed at children,
and it collects no information from anyone, including children.

## Changes to this policy

Changes are made by updating this page, together with the dates at the top.

## Relationship with Suno

WAV Exporter for Suno is an independent, unofficial tool. **Not affiliated with, endorsed by, or
sponsored by Suno, Inc.** "Suno" is a trademark of Suno, Inc., used here only to say what this tool
works with.

Your use of Suno through this extension remains governed by Suno's own Terms of Service and privacy
policy, and downloads count against your Suno account exactly as Suno decides. Exporting WAV
requires a Suno plan that includes WAV downloads; this extension cannot grant, extend or work
around any part of what your plan allows.

---

# 隱私權政策 — WAV Exporter for Suno（繁體中文譯本）

**生效日期：2026-11-06** · **最後更新：2026-12-03**（1.0.1 版）

本譯本供參考；若與上方英文版有出入，以英文版為準。

## 發布者與聯絡方式

WAV Exporter for Suno 由謝冠宇（Gary Hsieh）發布。本政策公布於
https://www.garyhsieh.com/suno-toolkits/privacy

有問題、發現錯誤，或想提出隱私相關請求，請到 https://www.garyhsieh.com/suno-toolkits#contact ，
這是本擴充功能的聯絡管道。我們不向使用者收集電子郵件地址。

## 我們收集什麼

**不收集任何資料。** 這個擴充功能沒有伺服器、沒有帳號、沒有分析工具。你用它做的任何事都不會回報給開
發者或任何第三方。它發出的每一個網路請求都只到 Suno（主機列在下方「連線對象」）。

## 你在 Suno 的登入狀態

擴充功能是在你自己的瀏覽器裡，用你已經登入的 suno.com session 代你操作。

- 在 suno.com 上執行的 content script 會在頁面內觀察 Suno 自己的頁面送往 Suno API 的請求（也就是
  送往 `suno.com/a/` 與 `studio-api-prod.suno.com` 的請求），讀取這些請求的 `Authorization` 標頭
  所帶的 session token；頁面不會直接把 token 交給擴充功能。它只看頁面請求的目的地以辨認這些請求，
  不讀取請求內容，也不修改請求。
- token **只保留在該頁面的記憶體中**，頁面開著時才存在。每次 API 呼叫時從那裡讀出、附在該次呼叫
  上；擴充功能自己的頁面只會短暫收到它，用來確認 token 存在。不會寫進 `chrome.storage`、不會寫進
  IndexedDB、不會寫成檔案、不會輸出到 console，也不會送往 Suno 以外的地方。
- 呼叫是送往 Suno 自己位於 `studio-api-prod.suno.com` 的 API，並從 suno.com 頁面內發出，因此來源是
  suno.com。

token 只用來代你呼叫 Suno 的 API，且僅限這四件事：

1. 列出你的工作區與其中的歌曲，
2. 為你勾選的歌曲啟動 WAV 轉檔，
3. 取得 Suno 為每個完成的 WAV 簽發的下載連結，
4. 讀取你的方案與下載額度（`/api/billing/info/`），以便告訴你目前適用哪條下載路徑，並在會計數的
   legacy 路徑上，於批次超過剩餘額度時拒絕開始。

擴充功能不會在你的 Suno 帳號中建立、修改或刪除任何歌曲、播放清單或貼文，也不會讀取其他人的內容。

## 一個 suno.com 分頁

為了發出上述呼叫，擴充功能需要一個 suno.com 頁面。它會使用你已經開著的 suno.com 分頁，或在背景自己
開一個。它絕不會重新載入或關閉你開的分頁；你的分頁沒有 session token 或 token 已過期時，它會改開自己
的分頁，而且只會重新載入那一個。匯出結束後你可以把它關掉。

## 存在你電腦上的東西

兩個本機儲存區，都屬於這個擴充功能，都只留在你的電腦上：

| 儲存區 | 內容 | 用途 |
|---|---|---|
| `chrome.storage.local` — `job` | 目前或上一次的匯出：哪些歌、哪些檔案、進行到哪 | 讓中斷的匯出可以續傳，不必從頭來過 |
| `chrome.storage.local` — `activeJob` | `{ jobId, 時間戳記 }` | 避免兩個分頁同時跑同一個匯出 |
| `chrome.storage.local` — `ui` | 介面語言、淺色／深色主題、你拖曳過的工作區清單與表格欄寬，以及你確認首次說明的時間 | 記住你的偏好 |
| **IndexedDB** — 資料庫 `wav-exporter`、store `handles`、key `outDir` | 你選的輸出資料夾 handle | 資料夾 handle 是瀏覽器物件，`chrome.storage` 存不下；沒有它，你每次開啟都得重選資料夾。它是 handle，不是路徑字串 |

兩個儲存區都不會存放 token、歌曲音訊或個人資料。

## 會寫入哪裡

只寫入**你自己**透過 Chrome 資料夾選擇器親自選定的資料夾。擴充功能無法存取任何其他資料夾。它會在那個
資料夾裡為每個 Suno 工作區建立一個以工作區命名的子資料夾，並寫入：

- 你勾選的每首歌的 WAV 檔，
- 每個 WAV 旁邊一個 `<檔名>.json`，內容是 Suno 回傳的該首歌 metadata，
- 每個 WAV 旁邊一個 `<檔名>.txt`，用純文字列出同一首歌的資料（標題、風格提示詞、歌詞、模型、長度、
  滑桿參數），方便你閱讀，
- 一個 `_download_result.json`，摘要這次執行的結果。

擴充功能只為了一件事讀取該資料夾裡的檔案：檢查自己先前寫出的 WAV 是否已經完整、是否確實屬於那首歌，
以便跳過不必重新下載。它不會索引、掃描、上傳或傳送你資料夾裡的內容。

## 通知與工具列圖示

匯出進行中，擴充功能的工具列圖示會顯示進度，分頁標題會顯示數量。匯出結束時，如果你正在別的分頁或視窗，
擴充功能會顯示**一則**系統通知，告訴你結果（`notifications` 權限）。通知由 Chrome 在你的電腦上產生，
內容就是這次匯出的結果，不會送到任何地方。你正在看擴充功能分頁時，或是你自己按了停止，都不會跳通知。

## 連線對象

只連下列主機，全部屬於 Suno：

| 主機 | 用途 |
|---|---|
| `suno.com` | content script 執行所在的頁面，以及擴充功能會開的分頁 |
| `studio-api-prod.suno.com` | Suno 自己的 API——上述四項呼叫 |
| `suno-data-uploads.s3.amazonaws.com` | 從 Suno 自己簽發的限時連結下載 WAV |
| Suno 的圖片主機（`*.suno.ai`、`*.suno.com`） | 在清單中顯示每首歌的封面圖。不帶 referrer，也不帶登入 token |

沒有任何分析端點、當機回報或遙測，也沒有遠端程式碼：擴充功能不從封裝之外載入任何 script、樣式表、字
型或 frame。

有幾個連結會開新分頁，而且只有在你點擊時才會開：某首歌在 suno.com 的頁面（「在 Suno 上聽」）、suno.com
本身（登入用），以及作者網站上本擴充功能的介紹頁（garyhsieh.com/suno-toolkits）。擴充功能不會隨之送出任何資料；那個頁面怎麼運作由該
網站決定。

## 保留與刪除

所有東西都只留在你自己的電腦上，而且你隨時可以全部清掉：

- 從 Chrome 移除擴充功能，會一併刪除它的 `chrome.storage.local` 資料與 IndexedDB 資料庫。
- 不必移除擴充功能，也可以在介面上放棄已完成或未完成的工作，並讓它忘記已選的資料夾。
- 資料夾裡的 WAV 與 JSON 是屬於你的一般檔案。擴充功能不會刪除你已完成的檔案，移除擴充功能也不會動到
  它們。

## 第三方

沒有。不販售、不分享、不揭露任何資料——因為根本沒有收集。

## 兒童

這是給已經擁有 Suno 帳號的人使用的工具，不以兒童為對象，也不向任何人（包括兒童）收集資訊。

## 政策變更

變更方式是更新本頁，並同時更新最上方的日期。

## 與 Suno 的關係

WAV Exporter for Suno 是獨立的非官方工具，**與 Suno, Inc. 無關聯，未經其背書或贊助**。「Suno」是
Suno, Inc. 的商標，此處僅用於說明本工具搭配的對象。

你透過本擴充功能使用 Suno，仍受 Suno 自己的服務條款與隱私權政策約束；下載如何計入你的 Suno 帳號也完
全由 Suno 決定。匯出 WAV 需要你的 Suno 方案包含 WAV 下載；本擴充功能無法授予、延長或繞過你方案允許
範圍的任何一部分。
