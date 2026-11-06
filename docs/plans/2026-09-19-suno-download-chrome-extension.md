# Suno Download Chrome Extension — 實作計畫

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> 這份計畫是寫給**沒有任何對話脈絡**的實作 subagent 讀的。每個 Task 自包含：要建哪些檔、先寫哪個測試、怎麼驗收。不要「參考上面」——需要的東西都在該 Task 裡重複寫了。

**Goal:** 把 `skills/suno-download/scripts/download.mjs`（Node + Playwright）的能力做成一個可上架 Chrome Web Store 的 Manifest V3 extension：使用者在自己已登入的 Chrome 裡，選一個 Suno workspace、選一個本機資料夾，extension 把每首歌的 lossless WAV 與完整 metadata sidecar JSON 落地，並做與 Node 版相同的驗證（大小 vs. 時長、RIFF header、WAV 內嵌 clip id）。

**Architecture:** 下載引擎跑在一個 **extension 自己的分頁**（`app.html`），不跑在 service worker 裡（避開 MV3 的 30 秒閒置終止與 5 分鐘單一請求上限）。Suno API 呼叫透過 suno.com 分頁上的 content script 代理（MAIN world 取 session token，ISOLATED world 發 fetch），所以 extension 對 studio-api 不需要 host permission，Origin 也與 Suno 官方前端一致。檔案用 **File System Access API** 直接寫進使用者選的資料夾，可讀回驗證、可續傳。純邏輯（檔名、選取、驗證判斷、狀態機）與 Node 版共用同一份原始碼。

**Tech Stack:** Manifest V3、原生 ES modules（零 bundler）、File System Access API、`chrome.storage.local`、`node:test`（單元／整合）、Playwright `channel: 'chromium'`（E2E）。不新增任何 runtime 依賴。

**Spec:** 本文件第 1–5 節即規格（沒有獨立 spec 檔）。測試計畫在 `docs/plans/2026-09-19-suno-download-chrome-extension-tests.md`；進度記錄在 `docs/plans/2026-09-19-suno-download-chrome-extension.progress.md`（由 `/goal` 維護）。

## Global Constraints

- Node ≥ 22（repo 目前 24.14）；`package.json` 的 `"type": "module"`；測試用 `node:test` + `node:assert/strict`，**零測試依賴**。
- extension 目錄：`extension/`，manifest `manifest_version: 3`，`minimum_chrome_version: "122"`（File System Access 持久權限三選一提示自 122 起；`world: "MAIN"` 於 manifest 自 111 起）。
- `extension/src/core/**` 是**環境中立**的純程式碼：不得 `import 'node:*'`、不得引用 `chrome.*`、`window`、`document`、`fetch`。所有 I/O 由呼叫端以參數注入。
- 不新增 runtime npm 依賴；Playwright 已在 `dependencies`，E2E 用它。不引入 bundler、TypeScript、框架。
- **絕不 `git add -A` / `git add .`**；只 stage 明確路徑。
- 不修改 `skills/suno-submit/**`。改 `skills/suno-download/scripts/download.mjs` 只限 Phase 0 的「抽共用純邏輯」且行為零變更。
- 權限最小化：manifest 只有 `permissions: ["storage"]`、`host_permissions: ["https://suno.com/*", "https://suno-data-uploads.s3.amazonaws.com/*"]`。任何新增權限都要在本計畫第 6 節登記理由。
- 檔案落地行為契約（第 2 節的表）**逐項保留**；任何偏離要寫進 `_download_result.json` 或 UI 明示，不得靜默。
- 散文用繁體中文；程式識別字、檔名、指令、API 路徑保持英文。程式碼註解可中英混用，但錯誤訊息（使用者看得到的）要進 i18n 字串表。

## 0. 站長決策（2026-09-19）：公開上架，接受 ToS 風險

站長已讀過 Suno 現行 Terms of Service（2026-08-10 更新、2026-09-03 生效）中關於 scraping、「through any means not intentionally made available」與「approved channel」下載的條款，並決定**公開上架**，理由是後續要做社群影片、累積社群影響力。這個決定不再重新討論；實作端的責任是讓工具在事實上站得住「只是把使用者本來就能在 suno.com 上做的事打包成一個好用的介面」這個定位。所有 task 都必須遵守下面三條原則，驗收 subagent 要逐條檢查：

1. **下載路徑 100% 走 Suno 自己的 endpoint，計費行為與官方網頁完全一致。** WAV 轉檔與取 URL 只用 C10 / C11 列出的官方前端也在用的路徑；沒有 Studio 方案的使用者照 Suno 規則扣 download allowance，有 Studio 方案的使用者依 Suno 規則不受限（「Studio 不扣額度」這一點以 C15 tripwire 的實測為準，**待驗證**，UI 不得寫死「無限制」字樣）。任何形式的配額繞過、URL 猜測、快取簽名 URL 重用都禁止。
2. **extension 不提供任何「強制／繞過」選項。** Node 版 `--force`（C9、C15）在 extension 的 UI 與程式碼路徑都不存在：`quotaGuard` 在 extension 呼叫端 `force` 恆為 `false`，tripwire 永遠開。配額不足就停下來、告訴使用者還差幾個 download、連結到 suno.com/account。
3. **只碰登入者自己的資料，資料不離開本機。** 只列登入者自己的 workspace；token 只在 suno.com 分頁與 extension 之間流動；沒有任何第三方伺服器、沒有遙測、沒有帳號資訊留存（`chrome.storage.local` 只有下載進度與 UI 偏好）。首次開啟必須顯示說明並取得「我了解」（Task 4.3，§6 原本的「待決策」改為「做」）。

產品定位隨之調整：**這是一個給 Suno 使用者的匯出介面，重點是 UI 品質與可示範性**（社群影片會直接錄它）。Phase 4 的 UI task 因此有明確的設計要求（見 Task 4.1 前的「設計要求」）。

---

## 1. 目標與非目標

### 目標
1. 在 Chrome Web Store 上架一個 MV3 extension，名稱暫定 **「WAV Exporter for Suno」**（見 §6 商標風險）。
2. 功能等同 `download.mjs`：列 workspace → 列 clip → 等待 rendering → 命名 → 略過已在磁碟且驗證通過者 → Studio route 取 WAV（legacy route 為後備）→ 串流寫檔 → 驗證 → sidecar JSON → `_download_result.json`。
3. 使用者已登入 suno.com 的 session 就是憑證；不要 API key、不要密碼、不把 token 送去 Suno 以外的任何地方。
4. 與 Node 版共用純邏輯的**同一份原始碼**（不是複製）。
5. 可自動化測試：純邏輯單元測試、引擎整合測試（不碰網路）、Playwright E2E（mock Suno）。

### 非目標（v1 明確不做）
- **submit**（建立 workspace、填 create form）不在範圍。extension 只下載。
- `audio_reference`、Studio 專案（multitrack）、stems、mp3/m4a 格式：不做。
- `chrome.downloads` 模式（存到 Downloads 資料夾）：不做（決策見 §3.3）。
- Firefox / Edge 商店：不做（File System Access API 只有 Chromium）。
- 帳號登入流程：不做。未登入時只顯示「請先在 suno.com 登入」並提供連結。
- 自動更新 Node 版 SKILL.md 工作流程：不改變 `/suno-download` 的行為。

---

## 2. 行為契約：extension 必須保留的 `download.mjs` 行為

以下每一列都來自逐段閱讀 `skills/suno-download/scripts/download.mjs`（633 行）、`lib/session.mjs`、`skills/suno-download/SKILL.md`、`docs/2026-09-suno-download-limits.md`。「來源行」指 `download.mjs` 的行號（v0.9.0）。

| # | 行為 | Node 版細節（來源行） | extension 版對應 |
|---|---|---|---|
| C1 | 列 workspace | `GET /api/project/me?page={1..20}&sort=created_at&show_trashed=false`，1-indexed，以 `id` 去重，停止條件：空頁／無新增／`all.length >= num_total_results`（380–394） | 相同分頁邏輯，抽成純函式 `collectPages()`；UI 以清單選取，`resolveWorkspace` 的名稱比對邏輯保留給「搜尋框」 |
| C2 | 名稱解析 | 精確名稱唯一 → 命中；精確重名 → 錯誤列出 id/clip_count；否則大小寫不敏感 substring，唯一命中，0 → 錯誤，>1 → 列候選（395–408） | 純函式 `matchWorkspace(all, q)` 回傳 `{hit}` 或 `{error, candidates}`；UI 搜尋框套用同一函式 |
| C3 | 列 clip | `GET /api/project/{pid}?page={1..60}`，取 `project_clips[].clip`，去重，停止條件同 C1 但用 `clip_count`；**任一頁失敗必須 throw**，不得把部分清單當完整（418–433） | 相同，`collectPages()` 共用 |
| C4 | `--only` | 每個項目：`c.id === s` 或 `title` 大小寫不敏感 substring（435–439）；0 命中 → 錯誤 `nothing matched --only` | UI 勾選框為主；另提供「貼上 id/標題清單」輸入，套用同一 `applyOnly()` |
| C5 | 等待 rendering | pending = `status ∉ {complete, error}`；每 10 s 重列；預設 20 min；連續 6 次列表失敗才 abort；逾時者略過並警告（212–238） | 相同；等待時間為 UI 選項；`no-wait` 為勾選框 |
| C6 | 檔名 | `sanitize(\`${ws} - ${title}_${variant}\`)`；`sanitize` = `[\/\\:*?"<>|]` → `_`，去尾端 `. `；variant 由**同 title 的 clip 依 (created_at, id) 排序**得 a/b/c…，絕不用 `batch_index`；完整路徑 > 240 字元則去掉 `ws - ` 前綴；重名加 `_`（445–480） | 純函式 `planFiles(clips, ws, {pathBudget})`；extension 不知道資料夾絕對路徑，`pathBudget` 改以「檔名元件 ≤ 180 字元」為準（§3.7） |
| C7 | 略過已存在 | 檔案存在且 `verifyWav` 通過 → `skipped: true`，仍重寫 sidecar（252–267） | 相同；用 FSA 讀回檔案驗證 |
| C8 | 帳務與路線 | `GET /api/billing/info/`；形狀必須：`accessible_features` 為陣列、`download_usage.current_period_downloads_used/limit` 皆為 number；**形狀不對就 stop**（除非 legacy+force）；`studio` in features → Studio route，否則 legacy 並警告（161–200） | 純函式 `billingShape(bill)`、`decideWavRoute()`；UI 顯示 route 與 allowance |
| C9 | 配額守門（legacy） | `todo.length > limit - used` 且非 force → 拒絕；`additional_download_remaining` **不計入**（272–287） | 純函式 `quotaGuard()`；**extension 沒有 force**（§0 原則 2）：呼叫端恆傳 `force: false`，不足時停止並顯示「還差 N 個 download」；Node 版 `--force` 不變 |
| C10 | 轉檔啟動 | Studio：`GET /api/studio/clip/{id}/download?format=wav` 5-wide，非 429 的 HTTP 錯誤記為 `convertError`；legacy：`POST /api/gen/{id}/convert_wav/`（289–304） | 相同 |
| C11 | 取 URL | Studio：poll 至 `{status:'ready', download_url}`；`reason==='rate_limited'` → 1–2 s 隨機退避；`status==='error'` → throw；其他 3 s；上限 4 min。Legacy：`GET /api/gen/{id}/wav_file/` 至 `wav_file_url`，404 續等，5 s，4 min（497–527） | 純函式 `interpretStudioPoll(r)` / `interpretLegacyPoll(r)` + 注入 `sleep` 的迴圈 |
| C12 | 下載 | 8 in flight；每次嘗試**重新取 URL**（signed URL 1 h TTL）；寫 `.part` 再 rename；最多 3 次，間隔 3 s×attempt；整個傳輸 10 min timeout（306–335, 534–538） | FSA `createWritable()` 本身是 swap file + `close()` 原子替換，不需 `.part`；並行度 6（§3.6）；`AbortSignal.timeout(10 min)` 相同 |
| C13 | 驗證 | size ≥ 100000；前 4 bytes `RIFF`；`duration>0` 時 `size/(duration*192000+44) ∈ [0.97, 1.05]`；WAV `LIST` chunk 內 `id=<uuid>` 若存在必須等於 clip id（548–597） | 純函式 `checkWavSize()`、`readEmbeddedId(readAt, size)`（`readAt` 注入） |
| C14 | 429 退避 | `apiRetry`: 6 次，`min(2000*2^i, 30000)`（session.mjs 159–167） | 相同，抽成純函式（注入 sleep） |
| C15 | 配額 tripwire | Studio route 且非 force：第 1、5 個檔案落地後重讀 billing；`used` 增加 → 設 `tripped`，其餘 worker 不再嘗試並記 `skippedByTripwire`（346–376） | 相同，且 extension 永遠視為非 force（§0 原則 2） |
| C16 | sidecar | `{file}.json` = `/api/project/{id}` 回的 clip 物件原樣 `JSON.stringify(_, null, 2)`（599–601） | 相同 |
| C17 | 結果檔 | `_download_result.json`：`{ workspace, projectId, outDir, wavRoute, downloadUsage:{before,after}, stoppedByQuotaTripwire, selected, ok, skipped, failed, at, clips:[{id,title,variant,file,duration,ok,size?,error?,skipped?,attempts?,skippedByTripwire?}] }`（605–633） | 完全相同 key，`outDir` 填資料夾 handle 的 `name`（拿不到絕對路徑），額外加 `client: "extension@<version>"` |
| C18 | 認證 header | `authorization: Bearer <session token>`、`browser-token: {"token": btoa({"timestamp": now})}`、`device-id: 00000000-0000-4000-8000-000000000001`、`accept: */*`、`content-type: application/json`。`origin`/`referer` 是 forbidden header，瀏覽器本來就忽略（session.mjs 139–153） | content script 代理設定相同 header，不設 origin/referer |
| C19 | dry run | 列出 `status / duration / file.wav`，不轉檔不下載，不寫結果檔（242–248） | 「預覽」按鈕：同樣輸出到 UI 表格，不寫任何檔 |
| C20 | 不並行執行 | 同一 profile 鎖定（SKILL.md） | 同一時間只允許一個 job（`chrome.storage.local` 的 `activeJob` 旗標） |

---

## 3. 架構決策

每條都寫「選了什麼／為什麼／放棄了什麼」。標「**待驗證**」的事實在 Phase 2 的 Doctor 面板有對應探測。

### 3.1 引擎跑在 extension 分頁，不跑在 service worker
- **選了：** `extension/app.html` 是一個普通分頁（`chrome.tabs.create({url: chrome.runtime.getURL('app.html')})`），引擎、UI、FSA 寫檔全在這個 document 裡。service worker 只做：`action.onClicked` → 開或聚焦 app 分頁；`runtime.onInstalled` → 開 app 分頁一次。
- **為什麼：** 官方文件：SW 閒置 30 s 終止、單一請求 5 min 上限、`fetch()` 回應超過 30 s 也終止。一個 100 clip 的批次跑 10–20 分鐘，含伺服器端轉檔等待。而且 SW 沒有 `URL.createObjectURL`、沒有 File System Access、沒有 DOM。把引擎放在分頁裡，這三個問題一起消失，也不需要 alarms/offscreen/keepalive 這些補丁。
- **放棄了：** (a) SW + offscreen document 保活（多一層訊息傳遞、仍受 5 min 上限）；(b) side panel（切換分頁時可能關閉，引擎跟著死）；(c) popup（點外面就關）。
- **代價：** 使用者關掉 app 分頁 = 停止。對策：狀態每個 clip 更新一次寫進 `chrome.storage.local`，重開分頁偵測未完成 job 並提供「續傳」，續傳時逐檔讀回驗證（C7），所以中斷永遠安全。

### 3.2 Suno API 認證：content script 代理，不是 extension 直接打
- **選了：** manifest `content_scripts` 兩支，皆 `matches: ["https://suno.com/*"]`：
  - `cs-main.js`（`world: "MAIN"`、`run_at: "document_start"`）：Suno 的 build 已不提供 `window.Clerk`（2026-09-23 起，`3c98d2c`），但 app 仍用 `Authorization: Bearer <jwt>` 簽自己的 API 請求（實測 TTL 3600 s），主要送往同源代理 `suno.com/a/`（見 §8 的 bundle 實測），studio-api 繼續觀察。所以在頁面任何請求之前以 Proxy 包住 `window.fetch` 與 `XMLHttpRequest.prototype.open/setRequestHeader/send`，只**觀察**送往 `https://suno.com/a/` 與 `studio-api-prod.suno.com`（含 alias `studio-api.prod.suno.com`）的 bearer（suno.com 其他路徑不看），最新值留在 closure 變數；回應 `window.postMessage` 的 `{__sunoWav:'req', op:'token', id}`：`window.Clerk` 有值優先（留給它回來的那天），否則給抓到且離過期超過 30 s 的值，都沒有回 `no-session`。包裝不得改變頁面行為（`this`、參數、回傳、例外皆原樣，觀察邏輯全程 try/catch）。
  - `cs-bridge.js`（ISOLATED、`run_at: "document_idle"`）：接受 app 分頁的 `chrome.tabs.connect(tabId, {name:'suno-wav-bridge'})` port；處理 `ping`（回 `hasToken` 布林）/ `token` / `api {path, init}`；`api` 用 C18 的 header 對 `https://studio-api-prod.suno.com` 發 fetch，回 `{status, json|text}`。
  - app 端 `SunoClient`：找現有 suno.com 分頁（`chrome.tabs.query({url:'https://suno.com/*'})`），給它約 3 s 回報 `hasToken`。**使用者的分頁絕不 reload、導向或關閉**，所以 ping 不到（extension 載入前就開的分頁沒有 content script）或沒有 token 時，開自己的背景分頁 `chrome.tabs.create({url:'https://suno.com/create', active:false})` 並 `chrome.tabs.update(tabId, {autoDiscardable:false})`；只有自己開的分頁可以 reload。自己的分頁最多等約 15 s、兩次載入（第二次重新導向 `/create`，對應 `settleLogin`，因為第一次可能被彈到行銷首頁），仍無 token 就關掉，並維持 `not-logged-in` 語意。長批次遇到過期：`apiRetry` 拿到 401／no-token 時，所有呼叫共用一個 refresh；自己的分頁 reload 一次，使用者的分頁改開自己的分頁；被這次 reload 切斷的 in-flight GET 重送一次，POST（`convert_wav`）不重送，但 reload 前會先等它結束（有上限）。
- **為什麼：** (1) 這正是 Node 版 `api()` 的做法（在 suno.com 頁面裡 fetch，token 不離開瀏覽器）；(2) 不需要 studio-api 的 host permission，manifest 更小；(3) 請求的 Origin 是 `https://suno.com`，與官方前端一致，不用賭 studio-api 是否接受 `chrome-extension://` Origin；(4) token 是頁面自己簽請求用的那一個，MAIN world 每次都給最新看到的值。
- **放棄了：** (a) extension 直接 fetch studio-api（要 host permission + Origin 會是 chrome-extension://，**待驗證**是否被拒）；(b) `chrome.cookies` 讀 `__session`（HttpOnly、60 s TTL、只在 suno.com 分頁活著時更新——等於還是要有分頁）；(c) 直接打 Clerk FAPI 換 token（逆向 Clerk，脆弱）；(d) `chrome.webRequest` 讀請求標頭（要多一個權限，且讀得到使用者其他請求，審核面更大）；(e) reload 使用者的分頁讓 content script 就位（會弄丟使用者正在 /create 打的內容）。
- **待驗證（Doctor 探測 D2）：** ISOLATED world 的 fetch 是否受 suno.com 頁面 CSP `connect-src` 限制。若被擋，後備是把 fetch 移到 `cs-main.js`（頁面自己就在打 studio-api，CSP 必允許）並經 postMessage 傳回；`SunoClient` 介面不變。
- **安全邊界：** `cs-main.js` 只回應 `ev.source === window` 且同 origin 的訊息；`cs-bridge.js` 只接受 `chrome.tabs.connect`（只有本 extension 自己的頁面能連；manifest 不設 `externally_connectable`）。token 只存在記憶體、不寫 storage、不寫 log。

### 3.3 落地：File System Access API，不是 `chrome.downloads`
- **選了：** app 分頁 `window.showDirectoryPicker({mode:'readwrite'})` 讓使用者選資料夾（例如專案的 `audio/`）。handle 存 IndexedDB；下次開啟先 `queryPermission()`，是 `prompt` 就顯示一顆「重新授權 <資料夾名>」按鈕（`requestPermission()` 需要 user gesture）。WAV 用 `fetch(url)` 的 `body` 串流 `pipeTo(handle.createWritable())`；驗證用 `getFile()` 讀回。
- **為什麼：** 只有這條路能做到 C7（略過已存在且驗證通過）、C13（讀回 RIFF/內嵌 id）、任意目標資料夾（Node 版 `--out`），而且串流寫入不佔記憶體。`createWritable()` 寫在 swap file、`close()` 才原子替換，中斷不留半檔。
- **放棄了：** `chrome.downloads.download`——只能寫 Downloads 子資料夾、拿不到檔案內容（只能用 `fileSize` 做大小檢查、內嵌 id 無法驗）、sidecar 得走 data:/blob: URL、下載紀錄被使用者清掉就不知道檔案在不在。
- **已知限制：** 在 chrome-extension:// origin 上，FSA 持久權限（Chrome 122 的「每次都允許」）**行為未見官方文件保證**；chromium-extensions 社群回報存在 IndexedDB 的 handle 常回 `prompt`。所以 UI 設計成「每次開啟最多按一次授權」，不假設持久。**待驗證（D5）**：實機記錄是否出現三選一提示。
- **E2E 可測性：** `OutputDir` 是介面；除了 FSA 實作，另有 **OPFS 實作**（`navigator.storage.getDirectory()`，同一套 `FileSystemDirectoryHandle` API，無需 picker），E2E 用 `?out=opfs` 走它。Node 單元測試用記憶體假物件。

### 3.4 純邏輯放 `extension/src/core/`，`lib/download-core.mjs` 只是 re-export
- **選了：** `planFiles`、`sanitize`、`applyOnly`、`matchWorkspace`、`collectPages`、`checkWavSize`、`readEmbeddedId`、`interpretStudioPoll`、`interpretLegacyPoll`、`billingShape`、`decideWavRoute`、`quotaGuard`、`tripwire`、`backoff429`、`pool`、`fmtDur`、job reducer，全部住在 `extension/src/core/*.mjs`。`lib/download-core.mjs` 內容只有 `export * from '../extension/src/core/download-core.mjs';`，`download.mjs` 從 `lib/` import。
- **為什麼：** Chrome 只能載入 extension 根目錄內的檔案，打包 zip 也只包 `extension/`；反過來 Node 可以 import repo 任何位置。放在 `extension/` 是唯一零複製、零 build、零 drift 的位置。這個 repo 的歷史（CLAUDE.md、queue-core 註解）一再證明「兩份實作」就是 drift 的來源。
- **放棄了：** (a) `lib/` 為正本 + build 時 copy 進 `extension/vendor/`（多一個 build 步驟，且 load unpacked 前要先 build）；(b) symlink（Windows + zip 不可靠）；(c) bundler。
- **規則：** core 檔案不可 import `node:*`、不可摸 `chrome`/`window`/`document`/`fetch`；有一個測試用 regex 掃描守住（測試計畫 U-0）。

### 3.5 零 bundler、原生 ES modules
- **選了：** `manifest.json` 的 `background.type = "module"`；`app.html` 用 `<script type="module" src="src/app/main.mjs">`；content scripts 是兩支獨立 classic script（manifest 不支援 module content script），各 < 60 行、無 import。
- **為什麼：** CWS 要求「程式可讀、功能可從提交的碼直接看出」；原始碼即成品最乾淨。repo 也一直零依賴。
- **放棄了：** esbuild（連 dev 依賴都不必）。
- **打包：** `scripts/build-extension.mjs`（Node，零依賴）：驗 manifest、確認 core 無禁用 import、用 Node 22 內建 `zlib` 做 zip？——Node 沒有內建 zip 寫入器。**決策：** 用系統工具：Windows `Compress-Archive`（PowerShell）、macOS/Linux `zip`；`build-extension.mjs` 偵測平台後 `spawnSync`。輸出 `dist/wav-exporter-for-suno-<version>.zip`，並列出 zip 內容做斷言（不含 `test/`、`*.test.mjs`、`.DS_Store`）。

### 3.6 並行度
- API（studio-api 經 content script）：kick-off 5-wide，poll 隨下載 pool；429 退避同 C14。
- 傳輸：**6** in flight（Node 版 8）。理由：與使用者正在用的瀏覽器共用連線，且 FSA 寫入是主執行緒 stream，6 是保守值；常數放 `extension/src/core/constants.mjs`，測試計畫的 live smoke 記錄實測後可調。

### 3.7 檔名長度
Node 版用「完整路徑 > 240 去前綴」。extension 拿不到資料夾絕對路徑。**決策：** `planFiles(clips, ws, { maxFileChars: 180 })`——檔名元件（不含 `.wav`）超過 180 字元就去掉 `ws - ` 前綴（與 Node 相同的降級規則，只是門檻改為元件長度）。Node 版呼叫時傳 `{ maxFileChars: 240 - OUT_DIR.length - 5 }` 以維持原行為。寫入時若仍拋 `NotAllowedError`/`TypeMismatchError`，該 clip 記 `error: 'filename rejected by filesystem'`。

### 3.8 狀態與續傳
`chrome.storage.local` 存單一 `job` 物件（§Task 3.1 有 schema）。每個 clip 狀態變化與每個 phase 變化都 `await storage.set`。重開 app 分頁：有 `job.phase ∉ {done, stopped, failed}` → 顯示「上次未完成：<workspace>，N/M 完成」+「續傳」/「放棄」。續傳 = 重新執行引擎（billing → 列表 → 驗證磁碟 → 只下載缺的），因為 C7 保證這是冪等的。

### 3.9 i18n
UI 字串 `extension/src/app/strings.mjs`（`zh_TW` 與 `en` 兩份，同 key）；manifest `name`/`description` 走 `_locales/{en,zh_TW}/messages.json`，`default_locale: "en"`。

---

## 4. 目錄與檔案配置

```
extension/
  manifest.json                     MV3 manifest（權限最小：storage + 兩個 host）
  _locales/en/messages.json         商店與 manifest 文案（英）
  _locales/zh_TW/messages.json      同上（繁中）
  icons/icon16.png icon32.png icon48.png icon128.png   由 scripts/make-icons.mjs 產生
  sw.js                             service worker：只開/聚焦 app 分頁
  cs-main.js                        MAIN world：回答 token 請求（無 import）
  cs-bridge.js                      ISOLATED world：port 代理 token/api（無 import）
  app.html                          引擎 + UI 的分頁
  app.css                           極簡樣式（無框架）
  src/core/constants.mjs            BYTES_PER_SEC、pool 大小、timeout 等常數
  src/core/download-core.mjs        C2/C4/C6/C8/C9/C11/C13/C14/C15 的純函式（re-export 各檔）
  src/core/naming.mjs               sanitize / planFiles / fmtDur
  src/core/select.mjs               applyOnly / matchWorkspace
  src/core/paging.mjs               collectPages
  src/core/wav.mjs                  checkWavSize / readEmbeddedId
  src/core/billing.mjs              billingShape / decideWavRoute / quotaGuard / tripwire
  src/core/poll.mjs                 interpretStudioPoll / interpretLegacyPoll / backoff429 / pool
  src/core/job.mjs                  job 狀態 reducer（純）
  src/app/main.mjs                  進入點：載入 job、綁 UI、跑引擎
  src/app/suno-client.mjs           SunoClient：分頁管理 + port + api/apiRetry
  src/app/output-dir.mjs            OutputDir 介面：FsaOutputDir、OpfsOutputDir
  src/app/engine.mjs                run(job, deps)：C1–C17 的流程
  src/app/store.mjs                 chrome.storage.local 讀寫 job
  src/app/doctor.mjs                Doctor 面板：D1–D6 探測
  src/app/ui.mjs                    DOM 綁定：workspace 清單、clip 表、進度、結果
  src/app/strings.mjs               UI 字串表（zh_TW / en）
  store/README.md                   商店上架資產說明
  store/listing.en.md               商店文案（英）
  store/listing.zh_TW.md            商店文案（繁中）
  store/permissions.md              每個權限的審核理由
  store/privacy-policy.md           隱私權政策（要有公開 URL，見 Task 6.2）
  store/screenshots/*.png           1280×800，由 test/e2e/screenshots.e2e.mjs 產生
lib/download-core.mjs               一行 re-export，給 Node 版用
scripts/make-icons.mjs              零依賴 PNG 產生器
scripts/build-extension.mjs         驗證 + 打包 zip
test/download-core.test.mjs         core 單元測試
test/job.test.mjs                   reducer 測試
test/engine.test.mjs                引擎整合測試（假 client + 記憶體 FS）
test/helpers/fake-suno.mjs          假 SunoClient（讀 fixtures）
test/helpers/mem-output-dir.mjs     記憶體 OutputDir
test/helpers/make-wav.mjs           產生帶 ICMT 的合成 WAV bytes
test/fixtures/suno-api/*.json       API 回應 fixture
test/e2e/*.e2e.mjs                  Playwright E2E（npm run test:e2e）
```

---

## 5. Task 清單

**Phase 0 — 抽共用純邏輯（Node 版行為零變更）**
Task 0.1 core: naming + select + paging ／ Task 0.2 core: wav + billing + poll ／ Task 0.3 `download.mjs` 改用 core

**Phase 1 — 骨架與 manifest**
Task 1.1 manifest + icons + sw + app 殼 ／ Task 1.2 build/lint 腳本 ／ Task 1.3 Playwright E2E 基礎設施（載入 extension、mock suno.com）

**Phase 2 — Suno 連線層**
Task 2.1 content scripts（cs-main / cs-bridge）／ Task 2.2 SunoClient ／ Task 2.3 Doctor 面板

**Phase 3 — 下載引擎**
Task 3.1 job reducer + store ／ Task 3.2 OutputDir（FSA / OPFS / memory）／ Task 3.3 WAV URL 解析（studio/legacy）／ Task 3.4 engine.run ／ Task 3.5 結果檔與 sidecar 對等測試

**Phase 4 — UI**
Task 4.1 workspace 與 clip 選取 ／ Task 4.2 執行控制、進度、結果、預覽 ／ Task 4.3 i18n 與續傳提示

**Phase 5 — 錯誤處理與 edge cases**
Task 5.1 連線失效（未登入、分頁關閉/被丟棄）／ Task 5.2 每 clip 失敗語意（轉檔拒絕、size mismatch、tripwire、逾時）／ Task 5.3 續傳與 Chrome 重啟 ／ Task 5.4 檔名長度與檔案系統拒絕

**Phase 6 — 上架準備**
Task 6.1 正式 icons + 截圖 + promo ／ Task 6.2 隱私權政策 + 商店文案 + 權限理由 ／ Task 6.3 打包與版本檢查 ／ Task 6.4 文件更新（README / CLAUDE.md / SKILL.md）

共 7 個 phase、22 個 task。順序就是依賴順序；同 phase 內的 task 也依序做（4.1 → 4.2 → 4.3）。

**每個 task 的固定步驟循環（下文寫「Step 2–5：同上」時，指的就是這五步，逐步執行、每步打勾）：**
1. 依該 task 的 Step 1 寫失敗測試（單元／整合放 `test/*.test.mjs`，E2E 放 `test/e2e/*.e2e.mjs`）。
2. 跑對應指令（`npm test` 或 `npm run test:e2e`）確認**新測試紅、既有測試綠**；紅的原因必須是「模組/函式不存在」或「斷言失敗」，不是語法錯誤。
3. 依該 task 的 Files / Interfaces 實作最小程式碼；不做 task 沒寫的功能。
4. 再跑同一指令，全綠；另跑 `npm run check:ext`（Task 1.2 之後存在）。
5. 以**明確路徑** `git add` 該 task 列出的每個檔案，commit；message 首行 `type(scope): 為什麼`，type 用 feat/fix/refactor/test/docs/chore。

---

### Task 0.1: core — naming / select / paging

**Files:**
- Create: `extension/src/core/constants.mjs`
- Create: `extension/src/core/naming.mjs`
- Create: `extension/src/core/select.mjs`
- Create: `extension/src/core/paging.mjs`
- Create: `extension/src/core/download-core.mjs`（只有 `export * from './naming.mjs'` 等五行；本 task 先放三個）
- Create: `lib/download-core.mjs`（一行：`export * from '../extension/src/core/download-core.mjs';`）
- Create: `test/download-core.test.mjs`

**Interfaces（Produces）:**
```js
// constants.mjs
export const BYTES_PER_SEC = 48000 * 2 * 2;   // 48 kHz · 16-bit · stereo
export const WAV_HEADER = 44;
export const API_POOL = 5;
export const DOWNLOAD_POOL = 6;
export const RENDER_POLL_MS = 10_000;
export const RENDER_WAIT_DEFAULT_MIN = 20;
export const URL_WAIT_MS = 4 * 60 * 1000;
export const TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;
export const TRIPWIRE_AFTER = [1, 5];

// naming.mjs
export function sanitize(s): string
export function fmtDur(seconds): string            // "3:05"；0/undefined → "  ?:??"
export function planFiles(clips, workspaceName, { maxFileChars = 180 } = {})
  // → { plan: [{ id, title, variant, file, status, duration, clip }], warnings: string[] }

// select.mjs
export function applyOnly(clips, only): clips     // only 為 null/[] 時回傳原陣列（同一參考）
export function matchWorkspace(all, q)
  // → { hit } | { error: 'duplicate'|'none'|'ambiguous', candidates: [{id,name,clip_count}] }

// paging.mjs
export async function collectPages(fetchPage, { itemsOf, totalOf, maxPages })
  // fetchPage(pageNo) → 回應物件或 { __error }；throw Error 含頁碼；去重 by id；停止條件同 C1/C3
```

- [ ] **Step 1: 寫失敗測試**

`test/download-core.test.mjs`（節錄：每個函式至少這些案例；沿用 `queue-core.test.mjs` 的風格——每個 test 名稱說明「為什麼這個行為重要」）：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitize, fmtDur, planFiles } from '../extension/src/core/naming.mjs';
import { applyOnly, matchWorkspace } from '../extension/src/core/select.mjs';
import { collectPages } from '../extension/src/core/paging.mjs';

const clip = (id, title, created_at, status = 'complete', duration = 120) =>
  ({ id, title, created_at, status, metadata: { duration } });

test('sanitize: illegal Windows characters become _ and trailing dots/spaces are dropped', () => {
  assert.equal(sanitize('a/b\\c:d*e?f"g<h>i|j. '), 'a_b_c_d_e_f_g_h_i_j');
});

test('fmtDur: rounds to whole seconds BEFORE splitting, so 59.6 is 1:00 not 0:60', () => {
  assert.equal(fmtDur(59.6), '1:00');
  assert.equal(fmtDur(0), '  ?:??');
});

test('planFiles: variants come from (created_at, id) order, never batch_index', () => {
  const clips = [
    { ...clip('b-id', 'Song', '2026-01-02T00:00:00Z'), metadata: { duration: 100, batch_index: 0 } },
    { ...clip('a-id', 'Song', '2026-01-01T00:00:00Z'), metadata: { duration: 100, batch_index: 1 } },
  ];
  const { plan } = planFiles(clips, 'WS');
  assert.equal(plan.find(p => p.id === 'a-id').file, 'WS - Song_a');
  assert.equal(plan.find(p => p.id === 'b-id').file, 'WS - Song_b');
});

test('planFiles: a third take of one title gets _c instead of overwriting', () => {
  const clips = ['1', '2', '3'].map(i => clip('id' + i, 'T', '2026-01-0' + i));
  assert.deepEqual(planFiles(clips, 'W').plan.map(p => p.variant), ['a', 'b', 'c']);
});

test('planFiles: over maxFileChars the workspace prefix is dropped and a warning is returned', () => {
  const { plan, warnings } = planFiles([clip('x', 'T'.repeat(170), '2026')], 'WS', { maxFileChars: 175 });
  assert.equal(plan[0].file, 'T'.repeat(170) + '_a');
  assert.equal(warnings.length, 1);
});

test('planFiles: untitled clips group under "(untitled)"', () => {
  assert.equal(planFiles([clip('x', null, '2026')], 'W').plan[0].file, 'W - (untitled)_a');
});

test('applyOnly: exact id or case-insensitive title substring; null selector returns the same array', () => {
  const clips = [clip('abc', 'Night Air', '1'), clip('def', 'Lakeside', '2')];
  assert.equal(applyOnly(clips, null), clips);
  assert.deepEqual(applyOnly(clips, ['ABC']).map(c => c.id), []);      // id 比對是精確的
  assert.deepEqual(applyOnly(clips, ['abc']).map(c => c.id), ['abc']);
  assert.deepEqual(applyOnly(clips, ['night']).map(c => c.id), ['abc']);
});

test('matchWorkspace: exact unique wins, exact duplicates are an error listing ids', () => {
  const all = [{ id: '1', name: 'Camp', clip_count: 2 }, { id: '2', name: 'Camp', clip_count: 4 }, { id: '3', name: 'Campfire', clip_count: 1 }];
  assert.deepEqual(matchWorkspace(all, 'Campfire'), { hit: all[2] });
  const dup = matchWorkspace(all, 'Camp');
  assert.equal(dup.error, 'duplicate');
  assert.deepEqual(dup.candidates.map(c => c.id), ['1', '2']);
});

test('matchWorkspace: substring is case-insensitive; 0 hits → none, >1 → ambiguous with candidates', () => {
  const all = [{ id: '1', name: 'Night Air' }, { id: '2', name: 'Lakeside Nocturne' }];
  assert.deepEqual(matchWorkspace(all, 'lakeside'), { hit: all[1] });
  assert.equal(matchWorkspace(all, 'zzz').error, 'none');
  assert.equal(matchWorkspace(all, 'n').error, 'ambiguous');
});

test('collectPages: stops on empty page, no new ids, or reaching the total; de-dups by id', async () => {
  const pages = { 1: { items: [{ id: 'a' }, { id: 'b' }], total: 3 }, 2: { items: [{ id: 'b' }, { id: 'c' }], total: 3 } };
  const got = await collectPages(async n => pages[n] || { items: [], total: 3 }, { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 20 });
  assert.deepEqual(got.map(x => x.id), ['a', 'b', 'c']);
});

test('collectPages: a failed page THROWS with the page number — a partial list must never look complete', async () => {
  await assert.rejects(
    collectPages(async n => n === 2 ? { __error: 502 } : { items: [{ id: 'a' }], total: 5 }, { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 5 }),
    /page 2.*HTTP 502/);
});
```

- [ ] **Step 2: 跑測試確認失敗**

Run: `npm test`
Expected: FAIL，`Cannot find module '.../extension/src/core/naming.mjs'`

- [ ] **Step 3: 實作**

`naming.mjs` 從 `download.mjs` 445–489 行搬過來，改動只有：(a) `planFiles` 回傳 `{plan, warnings}` 而非 `console.error`；(b) 長度規則用 `file.length > maxFileChars`；(c) 不 import `path`。`select.mjs` 的 `applyOnly` 從 435–439 行搬，`matchWorkspace` 從 395–408 行搬並把 `console.error`+`throw` 改成回傳 `{error, candidates}`。`paging.mjs`：

```js
export async function collectPages(fetchPage, { itemsOf, totalOf, maxPages }) {
  const seen = new Set(); const out = [];
  for (let pg = 1; pg <= maxPages; pg++) {
    const j = await fetchPage(pg);
    if (!j || j.__error) {
      throw new Error(`page ${pg} failed (${j ? 'HTTP ' + j.__error : 'no response'})` +
        `${out.length ? ` after ${out.length} item(s)` : ''} — stopping rather than treating a partial list as complete`);
    }
    const got = itemsOf(j) || [];
    let added = 0;
    for (const it of got) if (it && !seen.has(it.id)) { seen.add(it.id); out.push(it); added++; }
    if (!got.length || !added || out.length >= (totalOf(j) || 0)) break;
  }
  return out;
}
```

- [ ] **Step 4: 跑測試確認通過**

Run: `npm test` → 全部 PASS（原本 45 個 + 新的）。

- [ ] **Step 5: Commit**

```bash
git add extension/src/core/constants.mjs extension/src/core/naming.mjs extension/src/core/select.mjs extension/src/core/paging.mjs extension/src/core/download-core.mjs lib/download-core.mjs test/download-core.test.mjs
git commit -m "feat(core): extract naming/select/paging from download.mjs into extension/src/core (pure, shared)"
```

**驗收標準：** `npm test` 綠；`extension/src/core/*.mjs` 不含 `node:`、`chrome.`、`window`、`document`、`fetch(` 字樣（`grep -rnE "node:|chrome\.|window|document|fetch\(" extension/src/core` 無輸出）；`download.mjs` 尚未改（Task 0.3 才改）。

---

### Task 0.2: core — wav / billing / poll

**Files:**
- Create: `extension/src/core/wav.mjs`、`extension/src/core/billing.mjs`、`extension/src/core/poll.mjs`
- Modify: `extension/src/core/download-core.mjs`（加三行 re-export）
- Create: `test/helpers/make-wav.mjs`
- Modify: `test/download-core.test.mjs`

**Interfaces（Produces）:**
```js
// wav.mjs
export function checkWavSize({ size, duration, head4 })  // head4: Uint8Array(4)
  // → { ok: true } | { ok: false, reason }   規則同 C13（<100000、非 RIFF、比率 [0.97,1.05]）
export async function readEmbeddedId(readAt, size)      // readAt(offset, len) → Uint8Array
  // 走 RIFF chunk，找 LIST 內 /id=([0-9a-f-]{36})/，回 uuid 或 null
export async function verifyWav({ size, duration, clipId, readAt })
  // → { ok, size, reason?, idVerified }

// billing.mjs
export function billingShape(bill)  // → { ok: true, features: Set, usage } | { ok: false, why }
export function decideWavRoute({ legacyFlag, features })  // → 'studio' | 'legacy'
export function quotaGuard({ todoCount, usage, route, force })  // → { ok: true } | { ok: false, remaining }
export function tripwire({ before, now })  // → { tripped: false } | { tripped: true, spent }

// poll.mjs
export function interpretStudioPoll(r)   // → { kind: 'wait'|'ready'|'rate_limited'|'error'|'http', url?, status?, detail? }
export function interpretLegacyPoll(r)   // → { kind: 'wait'|'ready'|'http', url?, status? }
export async function withBackoff429(call, { sleep, tries = 6 })  // call() → r；r.__error===429 時退避 min(2000*2^i,30000)
export async function pool(items, limit, fn)  // 同 session.mjs 170–177
```

- [ ] **Step 1: 寫失敗測試**

`test/helpers/make-wav.mjs`：產生合法 RIFF/WAVE bytes：`fmt ` chunk（PCM 48k/16/2）、`LIST` chunk（INFO，`ICMT` = `Suno id=<uuid>`）、`data` chunk 填零到指定秒數。參數 `{ seconds, clipId, listAfterData = false, truncateTo = null }`。

測試（加到 `test/download-core.test.mjs`）：
```js
import { makeWav } from './helpers/make-wav.mjs';
import { checkWavSize, readEmbeddedId, verifyWav } from '../extension/src/core/wav.mjs';
import { billingShape, decideWavRoute, quotaGuard, tripwire } from '../extension/src/core/billing.mjs';
import { interpretStudioPoll, interpretLegacyPoll, withBackoff429, pool } from '../extension/src/core/poll.mjs';

const readerOf = bytes => (off, len) => bytes.subarray(off, Math.min(bytes.length, off + len));

test('verifyWav: a truncated file keeps a valid RIFF header and is caught by size vs duration', async () => {
  const full = makeWav({ seconds: 10, clipId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
  const cut = full.subarray(0, Math.floor(full.length * 0.9));
  const r = await verifyWav({ size: cut.length, duration: 10, clipId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', readAt: readerOf(cut) });
  assert.equal(r.ok, false); assert.match(r.reason, /truncated/);
});

test('verifyWav: the wrong take under the right name is caught by the embedded clip id', async () => {
  const bytes = makeWav({ seconds: 5, clipId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
  const r = await verifyWav({ size: bytes.length, duration: 5, clipId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', readAt: readerOf(bytes) });
  assert.equal(r.ok, false); assert.match(r.reason, /different take/);
});

test('readEmbeddedId: finds the LIST chunk even when it sits AFTER the data chunk', async () => {
  const bytes = makeWav({ seconds: 2, clipId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', listAfterData: true });
  assert.equal(await readEmbeddedId(readerOf(bytes), bytes.length), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
});

test('readEmbeddedId: no LIST chunk → null, and verifyWav then reports idVerified:false but ok', async () => {
  const bytes = makeWav({ seconds: 2, clipId: null });
  assert.equal(await readEmbeddedId(readerOf(bytes), bytes.length), null);
  const r = await verifyWav({ size: bytes.length, duration: 2, clipId: 'x', readAt: readerOf(bytes) });
  assert.equal(r.ok, true); assert.equal(r.idVerified, false);
});

test('billingShape: a 200 with a drifted shape is refused exactly like an HTTP error', () => {
  assert.equal(billingShape({ accessible_features: [], download_usage: { current_period_downloads_used: 1 } }).ok, false); // limit 缺
  assert.equal(billingShape({ __error: 503 }).ok, false);
  assert.equal(billingShape(null).ok, false);
  const good = billingShape({ accessible_features: [{ name: 'studio' }], download_usage: { current_period_downloads_used: 0, current_period_downloads_limit: 60 } });
  assert.equal(good.ok, true); assert.ok(good.features.has('studio'));
});

test('decideWavRoute: studio when available, legacy when forced or unavailable', () => {
  assert.equal(decideWavRoute({ legacyFlag: false, features: new Set(['studio']) }), 'studio');
  assert.equal(decideWavRoute({ legacyFlag: true, features: new Set(['studio']) }), 'legacy');
  assert.equal(decideWavRoute({ legacyFlag: false, features: new Set() }), 'legacy');
});

test('quotaGuard: only the legacy route is guarded; additional_download_remaining is NOT counted', () => {
  const usage = { current_period_downloads_used: 58, current_period_downloads_limit: 60, additional_download_remaining: 7 };
  assert.deepEqual(quotaGuard({ todoCount: 3, usage, route: 'legacy', force: false }), { ok: false, remaining: 2 });
  assert.equal(quotaGuard({ todoCount: 3, usage, route: 'legacy', force: true }).ok, true);
  assert.equal(quotaGuard({ todoCount: 300, usage, route: 'studio', force: false }).ok, true);
});

test('tripwire: trips only when used moved; a missing re-read is not evidence', () => {
  const before = { current_period_downloads_used: 3 };
  assert.deepEqual(tripwire({ before, now: { current_period_downloads_used: 3 } }), { tripped: false });
  assert.deepEqual(tripwire({ before, now: null }), { tripped: false });
  assert.deepEqual(tripwire({ before, now: { current_period_downloads_used: 5 } }), { tripped: true, spent: 2 });
});

test('interpretStudioPoll: ready/processing/rate_limited/error/http map to distinct kinds', () => {
  assert.deepEqual(interpretStudioPoll({ ok: true, status: 'ready', download_url: 'u' }), { kind: 'ready', url: 'u' });
  assert.equal(interpretStudioPoll({ ok: true, status: 'processing' }).kind, 'wait');
  assert.equal(interpretStudioPoll({ ok: false, reason: 'rate_limited' }).kind, 'rate_limited');
  assert.equal(interpretStudioPoll({ ok: false, status: 'error', detail: 'x' }).kind, 'error');
  assert.equal(interpretStudioPoll({ __error: 403 }).kind, 'http');
  assert.equal(interpretStudioPoll(null).kind, 'wait');
});

test('interpretLegacyPoll: 404 keeps waiting, other HTTP errors surface', () => {
  assert.equal(interpretLegacyPoll({ __error: 404 }).kind, 'wait');
  assert.equal(interpretLegacyPoll({ __error: 500 }).kind, 'http');
  assert.deepEqual(interpretLegacyPoll({ wav_file_url: 'u' }), { kind: 'ready', url: 'u' });
});

test('withBackoff429: retries 429 with 2s→30s capped backoff, returns the last result after 6 tries', async () => {
  const waits = []; let n = 0;
  const r = await withBackoff429(async () => (++n, { __error: 429 }), { sleep: async ms => waits.push(ms) });
  assert.equal(r.__error, 429); assert.equal(n, 6);
  assert.deepEqual(waits, [2000, 4000, 8000, 16000, 30000, 30000]);
});

test('pool: at most `limit` in flight, results keep input order', async () => {
  let inFlight = 0, peak = 0;
  const out = await pool([3, 1, 2], 2, async x => { inFlight++; peak = Math.max(peak, inFlight); await new Promise(r => setTimeout(r, x)); inFlight--; return x * 10; });
  assert.deepEqual(out, [30, 10, 20]); assert.equal(peak, 2);
});
```

- [ ] **Step 2: 跑測試確認失敗**（`npm test` → module not found）
- [ ] **Step 3: 實作** — `wav.mjs` 從 `download.mjs` 548–597 搬，`readEmbeddedId` 改成 `async` 且用注入的 `readAt`（每次讀 8 byte chunk header；LIST 讀 `min(len, 65536)`）；`billing.mjs` 對應 173–200、272–287、360–376；`poll.mjs` 對應 501–527、session.mjs 159–177。
- [ ] **Step 4: `npm test` 全綠**
- [ ] **Step 5: Commit**

```bash
git add extension/src/core/wav.mjs extension/src/core/billing.mjs extension/src/core/poll.mjs extension/src/core/download-core.mjs test/helpers/make-wav.mjs test/download-core.test.mjs
git commit -m "feat(core): wav verification, billing/quota/tripwire and poll interpretation as pure functions"
```

**驗收標準：** 上述 13 個測試通過；core 目錄 grep 禁用字樣無輸出；`make-wav.mjs` 產出的 bytes 用 `ffprobe`（若機器上有）能辨識為 pcm_s16le 48000 Hz stereo（有就驗，沒有就在報告註明未驗）。

---

### Task 0.3: `download.mjs` 改用 core（行為零變更）

**Files:**
- Modify: `skills/suno-download/scripts/download.mjs`（刪除 435–489（applyOnly/sanitize/planFiles/fmtDur）與 548–597（verifyWav/readEmbeddedId）的本地實作，改 `import { … } from '../../../lib/download-core.mjs'`；501–527 的 `waitWavUrlStudio/Legacy` **保留**（它們綁 `page`/`apiRetry`），但回應判斷改呼叫 `interpretStudioPoll`/`interpretLegacyPoll`；`verifyWav` 變成 async，260 行與 318 行的呼叫處加 `await`，`readAt` 以 `fs.openSync` + `fs.readSync` 實作並在結束時 `closeSync`；`planFiles` 呼叫改 `const { plan, warnings } = planFiles(selected, workspaceName, { maxFileChars: 240 - OUT_DIR.length - 5 }); for (const w of warnings) console.error('  ⚠ ' + w);`；`verifyWav` 改用 `readAt` 包 `fs.readSync`；`resolveWorkspace` 用 `matchWorkspace` 並保留原本的 console.error 文案與 throw；`listClips`/workspace 分頁改 `collectPages`）
- Modify: `.claude-plugin/plugin.json`（version → `0.10.0`）
- Modify: `skills/suno-download/SKILL.md`（frontmatter version → `2.7.0`；References 段加一行「純邏輯在 `extension/src/core/`，經 `lib/download-core.mjs` 匯入」）

- [ ] **Step 1: 先寫「行為不變」的守門測試** — 在 `test/download-core.test.mjs` 加：

```js
test('download.mjs imports its pure logic from lib/download-core.mjs — no second copy of planFiles/verifyWav may exist', () => {
  const src = fs.readFileSync(new URL('../skills/suno-download/scripts/download.mjs', import.meta.url), 'utf8');
  assert.match(src, /from '\.\.\/\.\.\/\.\.\/lib\/download-core\.mjs'/);
  assert.doesNotMatch(src, /^function (planFiles|sanitize|applyOnly|readEmbeddedId|checkWavSize)\b/m);
});
```

- [ ] **Step 2: `npm test` → 這個測試 FAIL**
- [ ] **Step 3: 改 `download.mjs`**；`api`/`apiRetry` 仍走 `lib/session.mjs`（那是 Playwright 綁定，不是純邏輯）。
- [ ] **Step 4: `npm test` 全綠；再跑一次 `node skills/suno-download/scripts/download.mjs --help` 之類的無登入路徑確認語法無誤（`node --check skills/suno-download/scripts/download.mjs`）**
- [ ] **Step 5: live 驗證（需要站長）**：`node skills/suno-download/scripts/download.mjs "<任一已知 workspace>" --out "<暫存目錄>" --dry-run`，輸出的檔名清單要與改動前完全一致（改動前先跑一次存檔比對）。**不花 credits、不花 download allowance**。若無法登入，在 progress 檔標 `live-pending` 並繼續。
- [ ] **Step 6: Commit**

```bash
git add skills/suno-download/scripts/download.mjs skills/suno-download/SKILL.md .claude-plugin/plugin.json test/download-core.test.mjs
git commit -m "refactor(suno-download): import pure logic from lib/download-core.mjs; behaviour unchanged (v0.10.0)"
```

**驗收標準：** `npm test` 綠；dry-run 檔名清單 diff 為空（或標 live-pending）；`download.mjs` 行數明顯減少但 CLI 旗標與輸出文案一字未改（用 `git diff` 檢查每個 `log(`/`console.error(` 字串）。

---

### Task 1.1: manifest + icons + service worker + app 殼

**Files:**
- Create: `extension/manifest.json`、`extension/sw.js`、`extension/app.html`、`extension/app.css`、`extension/src/app/main.mjs`（先只印版本）、`extension/_locales/en/messages.json`、`extension/_locales/zh_TW/messages.json`
- Create: `scripts/make-icons.mjs`、`extension/icons/icon{16,32,48,128}.png`
- Modify: `.gitignore`（加 `dist/`）

**manifest.json（完整內容，之後 task 只加 content_scripts）：**
```json
{
  "manifest_version": 3,
  "name": "__MSG_extName__",
  "description": "__MSG_extDesc__",
  "version": "0.1.0",
  "default_locale": "en",
  "minimum_chrome_version": "122",
  "icons": { "16": "icons/icon16.png", "32": "icons/icon32.png", "48": "icons/icon48.png", "128": "icons/icon128.png" },
  "action": { "default_title": "__MSG_extName__" },
  "background": { "service_worker": "sw.js", "type": "module" },
  "permissions": ["storage"],
  "host_permissions": ["https://suno.com/*", "https://suno-data-uploads.s3.amazonaws.com/*"]
}
```
`extName` = "WAV Exporter for Suno"；`extDesc`（en）= "Download your own Suno songs as lossless WAV with full metadata, into a folder you choose. Not affiliated with Suno."；zh_TW 對應翻譯。

**sw.js：**
```js
async function openApp() {
  const url = chrome.runtime.getURL('app.html');
  const [tab] = await chrome.tabs.query({ url });
  if (tab) return chrome.tabs.update(tab.id, { active: true });
  return chrome.tabs.create({ url });
}
chrome.action.onClicked.addListener(openApp);
chrome.runtime.onInstalled.addListener(d => { if (d.reason === 'install') openApp(); });
```

**scripts/make-icons.mjs：** 零依賴 PNG 編碼（`zlib.deflateSync` + CRC32 手寫）；畫一個深色圓底、白色「W」字形以像素陣列表示（16/32/48/128 各一）。這是暫用圖示；Task 6.1 換正式版時沿用同一腳本改像素資料。

- [ ] **Step 1: 寫失敗測試** — 新檔 `test/extension-manifest.test.mjs`：
```js
test('manifest: MV3, minimal permissions, module SW, all icon files exist', () => {
  const m = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions, ['storage']);
  assert.deepEqual(m.host_permissions, ['https://suno.com/*', 'https://suno-data-uploads.s3.amazonaws.com/*']);
  assert.equal(m.background.type, 'module');
  for (const p of Object.values(m.icons)) assert.ok(fs.existsSync('extension/' + p), p);
  for (const loc of ['en', 'zh_TW']) {
    const msgs = JSON.parse(fs.readFileSync(`extension/_locales/${loc}/messages.json`, 'utf8'));
    assert.ok(msgs.extName?.message && msgs.extDesc?.message);
  }
});
// PNG 的 IHDR chunk 固定在檔案 offset 16（width）與 20（height），big-endian uint32
export function pngSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', file + ' is not a PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
test('icons: each PNG has the pixel size its filename claims', () => {
  for (const n of [16, 32, 48, 128]) assert.deepEqual(pngSize(`extension/icons/icon${n}.png`), { w: n, h: n });
});
```
（`pngSize` 之後 Task 6.1 的 screenshots/promo 尺寸測試也用它。）
- [ ] **Step 2: FAIL**（檔案不存在）
- [ ] **Step 3: 建立所有檔案；`node scripts/make-icons.mjs` 產生四張 PNG**
- [ ] **Step 4: `npm test` 綠；手動：`chrome://extensions` → 開發人員模式 → 載入未封裝 → 選 `extension/` → 無錯誤；點工具列圖示開啟 app.html 顯示「WAV Exporter for Suno v0.1.0」**
- [ ] **Step 5: Commit**（明確路徑：manifest、sw.js、app.html、app.css、main.mjs、_locales 兩檔、icons 四檔、make-icons.mjs、.gitignore、測試）

**驗收標準：** 測試綠；載入未封裝零錯誤零警告（`chrome://extensions` 的「錯誤」按鈕不出現）；`chrome://extensions` 顯示的權限只有「讀取及變更您在 suno.com 與 suno-data-uploads.s3.amazonaws.com 上的資料」。

---

### Task 1.2: build / lint 腳本

**Files:**
- Create: `scripts/build-extension.mjs`
- Modify: `package.json`（scripts：`"build:ext": "node scripts/build-extension.mjs"`、`"check:ext": "node scripts/build-extension.mjs --check"`）

**行為：** `--check`：(1) manifest JSON 可解析且 `version` 符合 `^\d+\.\d+\.\d+$`；(2) `extension/src/core/**` 無禁用字樣；(3) `extension/**` 內沒有 `*.test.mjs`；(4) 所有 `_locales/en` 的 key 在 `zh_TW` 都有。不帶 `--check`：先做以上，再打包 `dist/wav-exporter-for-suno-<version>.zip`（Windows 用 `powershell -NoProfile -Command Compress-Archive`，其他用 `zip -r`），zip 根目錄就是 `manifest.json`（不是 `extension/manifest.json`），最後列出 zip 內容並斷言不含 `.DS_Store`、`test`、`store/screenshots` 以外的 png 都在 `icons/`。

- [ ] **Step 1: 測試**（`test/extension-manifest.test.mjs` 加）：

```js
import { execFileSync } from 'node:child_process';
import os from 'node:os';
function runBuild(args) {
  try { return { status: 0, out: execFileSync(process.execPath, ['scripts/build-extension.mjs', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { status: e.status ?? 1, out: (e.stdout || '') + (e.stderr || '') }; }
}
test('build-extension --check passes on the real extension directory', () => {
  assert.equal(runBuild(['--check']).status, 0);
});
test('build-extension --check rejects a manifest whose permissions grew — the review gate must be automatic', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-check-'));
  fs.cpSync('extension', tmp, { recursive: true });
  const m = JSON.parse(fs.readFileSync(path.join(tmp, 'manifest.json'), 'utf8'));
  m.permissions.push('tabs');
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(m));
  const r = runBuild(['--check', '--root', tmp]);
  assert.equal(r.status, 1);
  assert.match(r.out, /permissions/);
});
test('build-extension --check rejects a core file that imports node:', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-check-'));
  fs.cpSync('extension', tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'src/core/bad.mjs'), "import fs from 'node:fs';\n");
  const r = runBuild(['--check', '--root', tmp]);
  assert.equal(r.status, 1);
  assert.match(r.out, /src[\\/]core[\\/]bad\.mjs/);
});
```
`--root <dir>` 讓腳本檢查另一個目錄（預設 `extension/`）；`--check` 對 `permissions` 的斷言是「恰等於 `['storage']`」、對 `host_permissions` 是「恰等於計畫 Global Constraints 列的兩個」。
- [ ] **Step 2: FAIL** → **Step 3: 實作** → **Step 4: 綠；`npm run build:ext` 在本機產生 zip，手動 `chrome://extensions` 用「載入未封裝」載入解壓後目錄確認可載入** → **Step 5: Commit**

**驗收標準：** `npm run check:ext` exit 0；`npm run build:ext` 產出 zip 且列出的內容以 `manifest.json` 為根。

---

### Task 1.3: Playwright E2E 基礎設施（載入 extension、mock suno.com）

**Files:**
- Create: `test/e2e/_harness.mjs`、`test/e2e/smoke.e2e.mjs`、`test/e2e/mock-suno.mjs`
- Create: `test/fixtures/suno-api/billing.json`、`project-me.page1.json`、`project.page1.json`（從 `download.mjs` 與 `docs/2026-09-suno-download-limits.md` 的欄位描述造出：billing 含 `accessible_features:[{name:'studio'}]`、`download_usage` 四欄；project-me 含 3 個 workspace（其中兩個同名「Camp」）；project 含 4 個 clip：同 title 兩 take、一個 `streaming`、一個 untitled）
- Modify: `package.json`（`"test:e2e": "node --test \"test/e2e/**/*.e2e.mjs\""`）
- Modify: `README.md`（Develop 段加 `npx playwright install chromium` 與 `npm run test:e2e`）

**_harness.mjs（介面）：**
```js
export async function launchWithExtension({ outMode = 'opfs' } = {})
  // chromium.launchPersistentContext(tmpDir, { channel: 'chromium', headless: true,
  //   args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] })
  // 等 serviceworker → extensionId → 回 { context, extensionId, appUrl: `chrome-extension://${id}/app.html?out=${outMode}` }
export async function installMockSuno(context, { fixturesDir, wavSeconds = 2, loggedIn = true, studioBehaviour = 'ready-after:1' })
  // context.route('https://suno.com/**', …) → 回一個最小 HTML，內含 <script> 定義 window.Clerk = { session: { getToken: async () => 'test-token' } }（loggedIn=false 時不定義）
  // context.route('https://studio-api-prod.suno.com/api/**', …) → 依路徑回 fixture；記錄每個請求的 header（供斷言 authorization/browser-token/device-id）
  // context.route('https://suno-data-uploads.s3.amazonaws.com/**', …) → 用 test/helpers/make-wav.mjs 產生對應 clip id 的 WAV bytes
  // 回 { requests: [], setStudioBehaviour(fn) }
```

- [ ] **Step 1: 寫 smoke 測試** — `smoke.e2e.mjs`：啟動 → 開 `appUrl` → 頁面標題含 "WAV Exporter" → 關閉。
- [ ] **Step 2: 跑 `npm run test:e2e` 確認在沒有 harness 時失敗**
- [ ] **Step 3: 實作 harness 與 mock**（**待驗證 V-E2E-1**：`context.route` 是否攔得到 content script（ISOLATED world）發出的 fetch。Task 2.1 的 E2E 會證實；若攔不到，改在 mock HTML 內用 `<script>` 覆寫 `window.fetch` 只對 studio-api 路徑回 fixture——因為 cs-bridge 後備走 MAIN world 時會用頁面的 fetch。）
- [ ] **Step 4: `npm run test:e2e` 綠（本機需 `npx playwright install chromium` 一次）**
- [ ] **Step 5: Commit**

**驗收標準：** `npm run test:e2e` 在 60 s 內綠；`npm test` 不會跑 E2E（路徑 glob 分開）。

---

### Task 2.1: content scripts（cs-main / cs-bridge）

**Files:**
- Create: `extension/cs-main.js`、`extension/cs-bridge.js`
- Modify: `extension/manifest.json`（加 `content_scripts`）
- Create: `test/e2e/bridge.e2e.mjs`

**manifest 片段：**
```json
"content_scripts": [
  { "matches": ["https://suno.com/*"], "js": ["cs-main.js"],   "world": "MAIN",     "run_at": "document_idle" },
  { "matches": ["https://suno.com/*"], "js": ["cs-bridge.js"], "world": "ISOLATED", "run_at": "document_idle" }
]
```

**協定（兩支 script 與 SunoClient 共同遵守）：**
- window 層（MAIN ⇄ ISOLATED）：請求 `{ __sunoWav: 'req', id: string, op: 'token' }`；回應 `{ __sunoWav: 'res', id, token: string|null, error: string|null }`。兩邊都檢查 `ev.source === window`；`postMessage` 的 targetOrigin 用 `location.origin`。
- port 層（app ⇄ ISOLATED）：port name `suno-wav-bridge`。請求 `{ id, op: 'ping' }` → `{ id, ok: true, version }`；`{ id, op: 'token' }` → `{ id, token }|{ id, error }`；`{ id, op: 'api', path, init }` → `{ id, result }`，其中 `result` 與 `session.mjs` 的 `api()` 完全同形：解析後 JSON、空 body → `{}`、非 2xx → `{ __error: status, body: text.slice(0,200) }`、網路例外 → `{ __error: 0, body: message }`。
- token 取得逾時 8 s（頁面 Clerk 可能還在載）→ `{ error: 'no-token' }`。

**cs-main.js：**
```js
(() => {
  window.addEventListener('message', async ev => {
    if (ev.source !== window || !ev.data || ev.data.__sunoWav !== 'req' || ev.data.op !== 'token') return;
    let token = null, error = null;
    try { token = (await window.Clerk?.session?.getToken()) || null; if (!token) error = 'no-session'; }
    catch (e) { error = String(e && e.message || e); }
    window.postMessage({ __sunoWav: 'res', id: ev.data.id, token, error }, location.origin);
  });
})();
```

**cs-bridge.js** 要點：`chrome.runtime.onConnect` 過濾 `port.name`；`askToken()` 以隨機 id postMessage 並等對應回應（8 s timeout）；`api(path, init)`：先 `askToken()`，組 C18 header，`fetch('https://studio-api-prod.suno.com' + path, { ...init, headers })`，依協定回 `result`。不快取 token（現況：`cs-main.js` 每次回最新觀察到的 bearer，實測 TTL 3600 s；原「Clerk 60 s 一換」已不適用，見 §3.2）。

- [ ] **Step 1: E2E 測試 `bridge.e2e.mjs`** — 用 harness 開 mock suno.com 分頁，再開 app 分頁，在 app 分頁 `page.evaluate` 直接用 `chrome.tabs.connect` 測三個 op：`ping` 回 version；`token` 回 `'test-token'`；`api('/api/billing/info/')` 回 fixture，且 mock 記錄到的 header 有 `authorization: Bearer test-token`、`device-id`、`browser-token`（可 JSON.parse、內含 base64 timestamp）。再測 `loggedIn:false` 時 `token` 回 `{error:'no-token'}`。
- [ ] **Step 2: FAIL** → **Step 3: 實作** → **Step 4: 綠**
- [ ] **Step 5: Commit**

**驗收標準：** E2E 四個案例綠；兩支 script 各 < 80 行、無 `import`/`require`；`chrome://extensions` 載入後在 suno.com 開 DevTools 看不到 extension 的 console 輸出（不 log token）。

---

### Task 2.2: SunoClient

**Files:**
- Create: `extension/src/app/suno-client.mjs`
- Create: `test/suno-client.test.mjs`（用假 `chrome` 物件在 Node 測）

**Interfaces（Produces）:**
```js
export class SunoClient {
  constructor({ chrome, sleep = ms => new Promise(r => setTimeout(r, ms)), log = () => {} })
  async connect()        // 找/開 suno.com 分頁、autoDiscardable:false、tabs.connect、ping；失敗 throw { code: 'no-tab'|'no-bridge' }
  async token()          // → string；無 → throw { code: 'not-logged-in' }
  async api(path, init)  // → 同 session.mjs api() 形狀；port 斷線時自動 reconnect 一次再 throw { code: 'disconnected' }
  async apiRetry(path, init)  // withBackoff429 包 api
  get tabId()
  async close()
}
```

- [ ] **Step 1: 單元測試**：假 `chrome.tabs.query/create/update/connect` 與假 port（`postMessage`/`onMessage`/`onDisconnect`）；案例：(a) 沒有 suno 分頁時 create 並設 autoDiscardable:false；(b) `api` 以 id 對應回應、並行多個請求不串線；(c) 429 三次後成功，sleep 被呼叫 2000/4000/8000；(d) port `onDisconnect` 後下一次 `api` 會重連一次；(e) `token` 回 error 時 throw code `not-logged-in`。
- [ ] **Step 2: FAIL** → **Step 3: 實作** → **Step 4: 綠** → **Step 5: Commit**

**驗收標準：** 5 個案例綠；`suno-client.mjs` 只 import `../core/poll.mjs`。

---

### Task 2.3: Doctor 面板

**Files:**
- Create: `extension/src/app/doctor.mjs`
- Modify: `extension/app.html`、`extension/src/app/main.mjs`（加「Doctor」區塊與按鈕）
- Create: `test/e2e/doctor.e2e.mjs`

**探測項（每項回 `{ id, ok, detail }`，UI 逐列顯示 ✓/✗ 與 detail）：**
- D1 `suno-tab`：能找到/開啟 suno.com 分頁並 ping 到 bridge。
- D2 `token`：拿到 session token（不顯示內容，只顯示長度與前 6 字元）。
- D3 `billing`：`GET /api/billing/info/` 通過 `billingShape`；顯示 route 與 allowance。**這一項同時證實 ISOLATED world fetch 沒被 CSP 擋**（§3.2 待驗證）。
- D4 `workspaces`：`GET /api/project/me?page=1` 有 `projects` 陣列。
- D5 `output-dir`：IndexedDB 有存 handle 且 `queryPermission({mode:'readwrite'})` 為 `granted`；不是就標 ✗ 並提示按「重新授權」。
- D6 `s3-permission`：`chrome.permissions.contains({origins:['https://suno-data-uploads.s3.amazonaws.com/*']})` 為 true。
- D7 `wav-host`（只在 job 執行時填）：第一個 `download_url` 的 host 是否在 host_permissions；不在就在結果加 `warning: 'download host not permitted: <host>'`——這是 §3.2/§6 的**待驗證**項（legacy `wav_file_url` 的 host 未知）。

- [ ] **Step 1: E2E**：mock 環境下 D1–D4、D6 全 ✓；`loggedIn:false` 時 D2 ✗ 且訊息含「請先登入 suno.com」；D5 在 `?out=opfs` 模式顯示 ✓（OPFS 不需授權）。
- [ ] **Step 2–5：** 同上。

**驗收標準：** E2E 綠；手動在真 Chrome + 真 suno.com 登入下 D1–D4、D6 ✓（記入 progress 檔為 live 證據，含日期）；若 D3 ✗ 且錯誤為 CSP → 啟動 §3.2 後備（把 fetch 移入 cs-main），並把這件事寫進本計畫的變更紀錄。

---

### Task 3.1: job reducer + store

**Files:**
- Create: `extension/src/core/job.mjs`、`extension/src/app/store.mjs`
- Create: `test/job.test.mjs`

**Job schema（存 `chrome.storage.local` key `job`）：**
```js
{
  v: 1, jobId, createdAt, updatedAt, client: 'extension@0.1.0',
  workspace: { id, name }, outDirName,
  options: { onlyIds: string[]|null, wait: true, waitTimeoutMin: 20, legacy: false, force: false },
  phase: 'idle'|'billing'|'listing'|'waiting'|'planning'|'resuming'|'preparing'|'downloading'|'finishing'|'done'|'stopped'|'failed',
  wavRoute: null|'studio'|'legacy', usageBefore: null|{...}, usageAfter: null|{...}, tripped: null|string,
  fatal: null|string,
  clips: { [id]: { id, title, variant, file, duration, status: 'pending'|'skipped'|'ok'|'failed'|'not-attempted', error: null|string, size: null|number, attempts: 0, convertError: null|number } },
  log: [{ t, level: 'info'|'warn'|'error', msg }]   // 最多 500 筆
}
```

**Interfaces：**
```js
// job.mjs（純）
export function newJob({ workspace, outDirName, options, version, now }): Job
export function reduce(job, event): Job   // 回新物件，不 mutate
// events: {type:'phase', phase} | {type:'route', wavRoute, usageBefore} | {type:'plan', plan:[…]}
//         | {type:'clip', id, patch:{status?,error?,size?,attempts?,convertError?}} | {type:'tripped', reason}
//         | {type:'usageAfter', usage} | {type:'fatal', error} | {type:'log', level, msg}
export function summary(job)   // → { selected, ok, skipped, failed, notAttempted }
export function toResultFile(job)  // → C17 形狀的物件（key 順序與 Node 版一致）

// store.mjs
export async function loadJob(chrome)          // → Job|null
export async function saveJob(chrome, job)
export async function clearJob(chrome)
export async function acquireActive(chrome, jobId) // C20：已有 activeJob 且不是自己 → false
export async function releaseActive(chrome)
```

- [ ] **Step 1: 測試**：reduce 不 mutate；`clip` patch 合併；log 超過 500 截尾；`toResultFile` 的 key 集合等於 `['workspace','projectId','outDir','wavRoute','downloadUsage','stoppedByQuotaTripwire','selected','ok','skipped','failed','at','clips','client']`；每個 clip 物件 key 依狀態：ok → `{id,title,variant,file,duration,ok,size,attempts}`、skipped → 加 `skipped:true`、failed → `{…,ok:false,error}`、not-attempted → 加 `skippedByTripwire:true`；`summary` 計數正確；`acquireActive` 在假 storage 上的互斥。
- [ ] **Step 2–5：** 同上。

**驗收標準：** 測試綠；`job.mjs` 在 core（無 chrome）。

---

### Task 3.2: OutputDir（FSA / OPFS / memory）

**Files:**
- Create: `extension/src/app/output-dir.mjs`
- Create: `test/helpers/mem-output-dir.mjs`
- Create: `test/output-dir.test.mjs`（測 memory 實作契約）、`test/e2e/output-dir.e2e.mjs`（測 OPFS 實作契約，同一組案例）

**Interfaces（Produces）——三個實作共用契約：**
```js
export class OutputDir {
  get name()                                   // 資料夾顯示名
  async stat(fileName)                         // → { size } | null
  async readAt(fileName, offset, length)       // → Uint8Array
  async writeStream(fileName)                  // → WritableStream（close() 才落地；abort() 不留檔）
  async writeText(fileName, text)              // sidecar / result file
  async remove(fileName)
}
export async function pickFsaDir()             // showDirectoryPicker({mode:'readwrite'}) → 存 IndexedDB → FsaOutputDir
export async function restoreFsaDir()          // 讀 IndexedDB → queryPermission；'granted' → FsaOutputDir；'prompt' → { needsGesture: true, name }；無 → null
export async function regrantFsaDir()          // 必須在 click handler 內呼叫：requestPermission → FsaOutputDir | null
export async function opfsDir()                // navigator.storage.getDirectory() → OpfsOutputDir（E2E 用）
```

- [ ] **Step 1: 契約測試**（memory 版在 Node、OPFS 版在 E2E `page.evaluate`）：寫 3 MB 後 `stat.size` 正確；`readAt` 任意偏移正確；`writeStream` 後 `abort()` → `stat` 為 null；`writeText` 後 `readAt(0, n)` 解碼等於原字串；`remove` 後 `stat` null。
- [ ] **Step 2–5：** 同上。FSA 實作無法自動測，靠 Task 5.3 的手動 QA。

**驗收標準：** Node 契約測試綠；E2E OPFS 契約測試綠。

---

### Task 3.3: WAV URL 解析（studio / legacy）

**Files:**
- Create: `extension/src/app/wav-source.mjs`
- Create: `test/wav-source.test.mjs`

**Interfaces：**
```js
export async function kickOff(client, route, clipIds)   // C10：pool 5；回 { [id]: convertError|null }
export async function waitWavUrl(client, route, id, { sleep, now, timeoutMs = URL_WAIT_MS })
  // C11：studio 用 interpretStudioPoll，legacy 用 interpretLegacyPoll；回 url；逾時 throw 'WAV render did not finish in time'
```

- [ ] **Step 1: 測試**（假 client 以序列回應；假 sleep 累積時間；假 now）：studio `processing×2 → ready` 回 url 且 sleep 3000×2；`rate_limited` 時 sleep 在 [1000,2000)；`error` 立即 throw 含 detail；HTTP 403 throw `studio download HTTP 403`；legacy 404×3 → ready，sleep 5000×3；逾時 throw。`kickOff` 對 studio 只把非 429 的 HTTP 錯記 convertError。
- [ ] **Step 2–5：** 同上。

---

### Task 3.4: engine.run

**Files:**
- Create: `extension/src/app/engine.mjs`
- Create: `test/helpers/fake-suno.mjs`（讀 `test/fixtures/suno-api/*.json`；可設定：某頁失敗、clip 狀態隨時間變 complete、studio 回應序列、billing 在第 N 次讀取後 used +1（測 tripwire）、S3 fetch 回 make-wav bytes 或截斷 bytes）
- Create: `test/engine.test.mjs`

**Interfaces：**
```js
export async function run(job, deps, { onChange })
// deps = { client: SunoClient, out: OutputDir, fetchWav: (url, signal) => Response, sleep, now, version }
// 回傳最終 job；onChange(job) 在每次 reduce 後呼叫（app 端拿去 saveJob + render）
// 可取消：deps.signal (AbortSignal) → phase 'stopped'
```

**流程（對照 C 編號）：** billing（C8）→ route + usageBefore → 列 clip（C3，用 `collectPages` + `client.apiRetry`）→ `applyOnly(onlyIds)`（C4）→ wait rendering（C5）→ `planFiles`（C6）→ `dryRun` 則回傳 → resume 檢查（C7：`out.stat` + `verifyWav(readAt)`；通過 → `skipped` + 重寫 sidecar）→ quotaGuard（C9）→ kickOff（C10）→ `pool(todo, DOWNLOAD_POOL)`：每個 clip 最多 3 次 {`waitWavUrl` → `fetchWav(url, AbortSignal.timeout(TRANSFER_TIMEOUT_MS))` → `res.body.pipeTo(out.writeStream(file))` → `verifyWav` → sidecar → clip ok → tripwire（C15）}；失敗 `out.remove` + sleep 3000×attempt → finishing：usageAfter → `out.writeText('_download_result.json', JSON.stringify(toResultFile(job), null, 2))`（C17）→ done。

- [ ] **Step 1: 整合測試**（全部不碰網路，fixtures 驅動）：
  1. happy path：4 clips（1 個 streaming 兩輪後 complete）→ 全 ok；OutputDir 有 4 個 `.wav` + 4 個 `.json` + `_download_result.json`；result 的 `ok===4`、`wavRoute==='studio'`。
  2. resume：先放一個驗證通過的 WAV + 一個截斷的 WAV → 前者 `skipped`、後者重下載並 ok；sidecar 兩者皆重寫。
  3. 截斷下載：S3 第一次回截斷 bytes、第二次完整 → `attempts===2`、ok；OutputDir 上沒有殘留半檔。
  4. 三次都截斷 → `failed`，error 含 `truncated`。
  5. 錯誤 take：S3 回另一 clip id 的 WAV → failed，error 含 `different take`。
  6. billing 形狀壞 → `fatal`，phase `failed`，沒有任何檔案被寫。
  7. legacy 配額：features 無 studio、剩 2、todo 3、非 force → fatal 含 `download(s) left`；force → 繼續。
  8. tripwire：studio route，第 1 個檔後 billing used +1 → `tripped` 非 null，其餘 clip `not-attempted`，`_download_result.json` 的 `stoppedByQuotaTripwire` 有字串。
  9. 轉檔拒絕：studio 對某 clip 回 403 → 該 clip failed `convert_wav HTTP 403`，其他正常。
  10. wait 逾時：`waitTimeoutMin` 極小、clip 永遠 streaming → 該 clip failed `status=streaming`。
  11. 列表在等待期間連續失敗 6 次 → fatal；失敗 5 次後恢復 → 正常。
  12. dryRun：不寫任何檔、phase done、clips 都是 pending。
  13. AbortSignal 中途 abort → phase stopped、已完成的 clip 仍 ok、result 檔仍寫出。
- [ ] **Step 2–5：** 同上。

**驗收標準：** 13 個案例綠；`engine.mjs` 只 import core 與 `./wav-source.mjs`，不摸 DOM／chrome（全部經 deps）。

---

### Task 3.5: 結果檔與 sidecar 對等測試

**Files:**
- Create: `test/fixtures/result/node_download_result.sample.json`（從一次真實 Node 執行結果**去識別化**：把 uuid 換成 `00000000-…`、標題換假名、`outDir` 換 `<dir>`，但 key 與型別完整保留）
- Modify: `test/engine.test.mjs`

- [ ] **Step 1: 測試**：engine 產出的 `_download_result.json` 頂層 key 集合 = sample 的 key 集合 ∪ `{client}`；每個 clip 物件的 key 集合依狀態與 sample 對應項相同；sidecar 內容 `JSON.parse` 後 deepEqual fixture 的 clip 物件（C16 原樣）。
- [ ] **Step 2–5：** 同上（sample 需站長提供一次真實結果；沒有時先用 `download.mjs` 的 `writeResult` 形狀手工造，並在 progress 標 `sample-synthetic`）。

---

**設計要求（Task 4.1–4.3 共用，驗收時逐條檢查）：**

- 動手寫 `app.html` / `app.css` 之前，先用 Skill tool 載入 `frontend-design`，依它產出一份 10 行以內的設計方向（字體、色彩、密度、動態）寫進 `extension/DESIGN.md`，後續 UI task 都遵守它。不要用預設瀏覽器樣式、不要用看起來像範本的卡片堆疊。
- 這個畫面會被錄成社群影片：進度區要在 1280×720 錄影下清楚可讀（每列 clip 的狀態、整體進度條、bytes 與 route 資訊），字級不小於 14px，狀態變化要有克制的過場（≤ 200 ms），不要閃爍。
- 支援亮／暗兩種主題（`prefers-color-scheme`），暗色為預設展示主題。
- 登入狀態是第一眼資訊：未登入時整個畫面只剩一個清楚的「在 suno.com 登入後回來」的引導（含「開啟 suno.com」按鈕，對應 Task 5.1），不顯示空表格。
- 零外部資源（字體、圖示都內嵌），零框架；CSS 自訂屬性做主題，原生 `<dialog>` / `<details>` 優先於自造元件。

### Task 4.1: UI — workspace 與 clip 選取

**Files:**
- Modify: `extension/app.html`、`extension/app.css`
- Create: `extension/src/app/ui.mjs`、`extension/src/app/strings.mjs`
- Modify: `extension/src/app/main.mjs`
- Create: `test/e2e/select.e2e.mjs`

**畫面（由上而下）：** 狀態列（登入 ✓/✗、方案 route、allowance `used/limit`）→ 「Workspace」區：搜尋框 + 清單（名稱、clip_count、建立日期；同名者顯示 id 前 8 碼）→ 「Clips」表：勾選框、狀態、時長（`fmtDur`）、標題、規劃檔名（`planFiles` 即時算）；表頭「全選／只選 complete」；另有「貼上 id 或標題片段（逗號分隔）」輸入套 `applyOnly` → 「輸出資料夾」：`[選擇資料夾]`／已選 `<name>`／`[重新授權]`。

- [ ] **Step 1: E2E**：開 app → 清單顯示 3 個 workspace，「Camp」兩筆都帶 id 片段；搜尋 `lakeside` 只剩 1；點選後表格 4 列，streaming 那列勾選框預設不勾且灰字；貼上 `night` 後只勾 1 列；規劃檔名欄與 Node 命名規則一致（斷言字串）。
- [ ] **Step 2–5：** 同上。

**驗收標準：** E2E 綠；所有可見字串來自 `strings.mjs`（grep `ui.mjs` 無中文/英文硬字串）。

---

### Task 4.2: UI — 執行控制、進度、結果、預覽

**Files:**
- Modify: `extension/src/app/ui.mjs`、`main.mjs`、`app.html`
- Create: `test/e2e/run.e2e.mjs`

**控制項：** 選項（等待 rendering ☑ + 分鐘、legacy route ☐；**沒有 force**，見 §0 原則 2）；配額不足時（`quotaGuard` 拒絕）顯示「還差 N 個 download」與前往 suno.com/account 的連結，不提供任何繞過；按鈕 `預覽`（dryRun）、`開始下載`、`停止`（AbortController）。**進度：** 每列 clip 狀態即時更新（pending/skipped/ok/failed/not-attempted，錯誤原因 hover 顯示）；頂部 `ok/selected`、bytes 總計、route、allowance before→after。**結束：** 摘要 + 失敗清單 + 「結果檔已寫入 `<dir>/_download_result.json`」。**互斥：** 執行中鎖住 workspace/clip 選取與資料夾按鈕（C20）。

- [ ] **Step 1: E2E**（`?out=opfs`）：預覽 → 表格顯示規劃檔名、OPFS 無檔；開始 → 等到摘要出現「3/3」（streaming 的第三輪變 complete）；OPFS 有 `_download_result.json` 且 `ok===3`；中途按停止 → 摘要顯示 stopped 且 result 檔存在。
- [ ] **Step 2–5：** 同上。

---

### Task 4.3: i18n 與續傳提示

**Files:**
- Modify: `strings.mjs`（補齊 en/zh_TW）、`main.mjs`（語言 = `chrome.i18n.getUILanguage()` 以 `zh` 開頭 → zh_TW，否則 en；右上角切換）
- Modify: `main.mjs`：啟動時 `loadJob`，未完成 → 橫幅「上次未完成：<ws> N/M」+ `續傳` / `放棄`
- Modify: `main.mjs`、`app.html`、`strings.mjs`：**首次開啟說明**——`chrome.storage.local` 無 `consentAt` 時顯示一個區塊：「本工具會：讀取你在 suno.com 的登入狀態並代你呼叫 Suno API 取得歌曲清單與下載連結；把 WAV 與 JSON 寫進你選的資料夾；只在本機保存下載進度。不會把任何資料傳到 Suno 以外。」+ 按鈕「我了解」（寫 `consentAt`）。未按之前其他區塊 disabled。（對應 §6「未經同意的資料收集」與測試計畫 M-1。）
- Create: `test/e2e/resume.e2e.mjs`

- [ ] **Step 1: E2E**：預先寫入一個 phase `downloading` 的 job 到 `chrome.storage.local`（經 SW `page.evaluate`）→ 開 app 顯示橫幅；按續傳 → 引擎跑完 → 橫幅消失；放棄 → `clearJob`。語言切換後標題文字變化。首次開啟（storage 空）顯示說明區塊且「開始」disabled；按「我了解」後 storage 有 `consentAt` 且區塊消失、重開不再顯示。`strings.mjs` 兩語言 key 集合相等（Node 單元測試）。
- [ ] **Step 2–5：** 同上。

---

### Task 5.1: 連線失效（未登入、分頁關閉／被丟棄）

**Files:** Modify `suno-client.mjs`、`engine.mjs`、`ui.mjs`；Create `test/e2e/connection.e2e.mjs`

**行為：** (a) 啟動時 D2 失敗 → 狀態列 ✗ + 「請先在 suno.com 登入」按鈕（開 suno.com 分頁）；(b) 執行中 port 斷線 → client 自動重連一次；仍失敗 → engine 進 `phase:'stopped'`、`fatal:'suno tab lost'`，UI 顯示「重新連線後按續傳」；已完成的 clip 保留；(c) 使用者手動關閉 suno.com 分頁 → 同 (b)；(d) token 過期（401）→ 重取 token 重試一次。

- [ ] **Step 1: E2E**：`loggedIn:false` → 按鈕出現且開始按鈕 disabled；執行中 `context.pages()` 關閉 suno 分頁 → 30 s 內 UI 顯示 stopped 且 result 檔存在；mock 對第一次 billing 回 401 第二次 200 → 仍成功。
- [ ] **Step 2–5：** 同上。

---

### Task 5.2: 每 clip 失敗語意

已由 Task 3.4 的整合測試 4、5、8、9、10 覆蓋引擎層；本 task 做 **UI 層與文案**：

**Files:** Modify `ui.mjs`、`strings.mjs`；Create `test/e2e/failures.e2e.mjs`

- 失敗原因對映使用者可讀文案（zh/en）：`truncated`→「下載不完整（已重試 3 次）」、`different take`→「檔案內容是另一個 take」、`convert_wav HTTP 401/403`→「WAV 匯出需要付費方案」、`status=streaming`→「仍在渲染，逾時略過」、tripwire→「偵測到 Studio 路線開始計入配額，已停止其餘下載」。
- 「重試失敗項」按鈕：以 `onlyIds = failed ids` 重新 run（冪等）。

- [ ] **Step 1: E2E**：mock 設 1 個 clip 永遠截斷、1 個 403 → 摘要 2 失敗、文案正確；按「重試失敗項」→ mock 改正常 → 兩者變 ok。
- [ ] **Step 2–5：** 同上。

---

### Task 5.3: 續傳與 Chrome 重啟（手動 QA 主導）

**Files:** Modify `output-dir.mjs`（`restoreFsaDir` 回 `needsGesture` 的路徑）、`ui.mjs`；Modify `docs/plans/2026-09-19-suno-download-chrome-extension-tests.md` 的手動 QA 段（若需補案例）

**行為：** Chrome 重啟後開 app → 有未完成 job → 橫幅 + 「重新授權 <dir>」按鈕（FSA `requestPermission` 需 gesture）→ 授權後 `續傳` 可按 → 引擎逐檔驗證磁碟，只補缺的。

- [ ] **Step 1: 手動 QA 腳本**（寫在測試計畫 M-3、M-4；執行者記錄到 progress）：真 Chrome + 真 suno.com，選 ≤ 3 clip 的 workspace（Studio route 不計配額；仍先看 allowance），下載到一半關閉 app 分頁 → 重開 → 續傳 → 結果檔 `skipped + ok === selected`。再重啟 Chrome 重複一次。
- [ ] **Step 2: 修正發現的問題** → **Step 3: 重跑** → **Step 4: Commit**

**驗收標準：** 兩個手動案例通過並在 progress 檔記錄日期、Chrome 版本、是否出現「每次都允許」三選一提示（回填 §3.3 待驗證）。

---

### Task 5.4: 檔名長度與檔案系統拒絕

**Files:** Modify `engine.mjs`；Modify `test/engine.test.mjs`

- `planFiles` 已處理 180 字元降級（Task 0.1）。本 task：`out.writeStream(file)` 拋 `NotAllowedError`/`TypeMismatchError`/任何錯誤 → 該 clip `failed`，error `filename rejected by filesystem: <name>`，不重試（重試無意義），不影響其他 clip。

- [ ] **Step 1: 測試**：memory OutputDir 對特定檔名拋錯 → 該 clip failed、其他 ok、result 檔仍寫出。
- [ ] **Step 2–5：** 同上。

---

### Task 6.1: 正式 icons、截圖、promo tile

**Files:** Modify `scripts/make-icons.mjs`（正式像素圖：可用簡單幾何——深藍圓底、白色波形三段）；Create `test/e2e/screenshots.e2e.mjs`（mock 環境下擷取 1280×800：清單頁、執行中、完成頁，存 `extension/store/screenshots/01-select.png` 等）；Create `extension/store/promo-440x280.png`（同 make-icons 的編碼器畫：底色 + 文字用像素字型太重——改為只畫圖示放大 + 留白，文案由站長之後用任意工具加；在 `store/README.md` 說明）。

- [ ] **Step 1: 測試**：`test/extension-manifest.test.mjs` 加：screenshots 目錄至少 1 張、每張 IHDR 為 1280×800；promo 為 440×280。
- [ ] **Step 2–5：** 同上。**不是自動化的部分：** 站長若要換成設計稿，替換檔案即可，測試只驗尺寸。

---

### Task 6.2: 隱私權政策、商店文案、權限理由

**Files:** Create `extension/store/privacy-policy.md`、`listing.en.md`、`listing.zh_TW.md`、`permissions.md`、`README.md`

**privacy-policy.md 必含：** 收集什麼（不收集；不傳任何資料到 Suno 以外）；使用 suno.com 登入 session 的方式（content script 在頁面內觀察 Suno 自己送往 Suno API 的請求所帶的 session token，僅存在該頁面記憶體，用於對 studio-api 的請求）；本機儲存什麼（`chrome.storage.local` 的 job 進度、IndexedDB 的資料夾 handle）；不含分析、不含遠端程式碼；聯絡方式；生效日期。**公開 URL：** 預設用 GitHub 檔案 URL `https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md`——**需站長確認** repo 公開；否則改 GitHub Pages。

**permissions.md（審核表單「權限理由」逐條）：** `storage` — 保存下載進度以便中斷續傳；`https://suno.com/*` — 注入 content script 讀取使用者自己的登入 session 並代為呼叫 Suno API；`https://suno-data-uploads.s3.amazonaws.com/*` — 下載 Suno 產生的 WAV 檔案（**待驗證**：legacy route 的 `wav_file_url` host；若不同，加入並補理由）。**Single purpose 聲明：** "Download the user's own Suno songs as WAV files with metadata into a folder they choose."

**listing.*.md：** 標題、簡述（≤132 字元）、詳述（含 "Not affiliated with, endorsed by, or sponsored by Suno, Inc."、需付費方案才能匯出 WAV、Studio route 不計配額為實測非保證）、類別 Productivity/Tools、語言 en + zh_TW。

- [ ] **Step 1: 測試**：`extension-manifest.test.mjs` 加：五個檔案存在且非空；`listing.en.md` 含 "Not affiliated"；`permissions.md` 對 manifest 內每個 permission/host 都有對應段落（用 heading 比對）。
- [ ] **Step 2–5：** 同上。

---

### Task 6.3: 打包與版本檢查

**Files:** Modify `scripts/build-extension.mjs`（加 `--release`：要求 git 乾淨、`manifest.version` 尚未有 tag `ext-v<version>`、產 zip 後印 SHA-256）；Modify `package.json`（`"release:ext": "node scripts/build-extension.mjs --release"`）；Modify `README.md`（Extension 段：安裝方式二選一——商店連結（上架後補）／載入未封裝）

- [ ] **Step 1: 測試**：`--release` 在髒 working tree 下 exit 1 並說明；乾淨時產 zip。
- [ ] **Step 2–5：** 同上。

---

### Task 6.4: 文件更新（README / CLAUDE.md / SKILL.md）

**Files:** Modify `README.md`、`CLAUDE.md`、`skills/suno-download/SKILL.md`、`.claude-plugin/plugin.json`（version bump）

**CLAUDE.md 要改的段落（現在列出，屆時照改）：**
1. 「What this repo is for」加一句：repo 也產出一個 Chrome extension（`extension/`），是 suno-download 的第二種交付形態；純邏輯正本在 `extension/src/core/`，Node 版經 `lib/download-core.mjs` 匯入。
2. 「Tests」段：加 `npm run test:e2e`（Playwright chromium，需 `npx playwright install chromium`）與「core 目錄禁止 node:/chrome/DOM」規則。
3. 「Conventions」段：加「extension 版本在 `extension/manifest.json`，只在 extension 改動時 bump；`plugin.json` 只在 `skills/`、`lib/` 改動時 bump」與「絕不把 FSA 目錄指向 repo 內」（與 profile 規則同理由）。
4. 「Check the environment」段：extension 的對應物是 Doctor 面板（D1–D6）。

**SKILL.md：** 「References」加 extension 一行；不改工作流程。

- [ ] **Step 1–5：** 文件無自動測試；驗收 = Sonnet review 對照本 task 清單逐項確認 + `npm test`/`npm run check:ext` 仍綠。Commit 明確路徑。

---

## 6. Chrome Web Store 審核風險與對策

| 風險 | 對策 | 對應 task |
|---|---|---|
| **商標／冒充**：名稱含 "Suno" | 用 "for Suno" 句式；描述與 listing 明示 "Not affiliated…"；圖示不用 Suno 商標 | 6.1, 6.2 |
| **Single purpose** | 只下載，無 submit、無其他站台；single purpose 聲明寫進 listing | 6.2 |
| **權限最小化／理由** | 只有 `storage` + 兩個 host；`permissions.md` 逐條理由；不要 `tabs`、`downloads`、`scripting`、`cookies` | 1.1, 6.2 |
| **Limited Use / 資料揭露（2026-08-01 生效）** | 隱私權政策 + 商店 privacy 欄位一致：讀取使用者自己的 Suno 帳號資料（歌曲清單、metadata、帳務用量）僅用於下載；不傳第三方；不儲存 token | 6.2 |
| **遠端程式碼** | 零 CDN、零 eval、零動態 import 外部 URL；原生 ES modules | 1.1, 1.2 |
| **可讀性** | 不壓縮、不混淆；zip = 原始碼 | 1.2 |
| **content script 在 MAIN world 包住 `fetch`／XHR 以觀察頁面自己送往 Suno API 的 token** | 只在 suno.com；只看 Suno API 的 `Authorization`；只觀察不改變行為；只回應同 window 的訊息；隱私權政策與 permissions.md 明寫 | 2.1, 6.2, 7.1 |
| **未經同意的資料收集** | 首次開啟 app 顯示一段「本工具會做什麼」+「我了解」按鈕（存 storage 旗標）——**已決定：做**（§0 原則 3） | 4.3 |
| **Suno ToS（scraping／非官方管道）** | 站長已接受此風險（§0）。技術面把「跟官方網頁完全一樣」做實：只用 Suno 自己的 API、C18 的 header 與 suno.com 的 Origin（C10、C11、C18；官方前端現在主要走 `suno.com/a/`，見 §8）；計費路徑不繞過（§0 原則 1、2）；只碰自己的資料且不外傳（§0 原則 3）；listing 與隱私權政策明寫這三點。收到 Suno 或 Google 的下架通知時：先下架、再協商，不對抗 | 2.1, 2.2, 6.2 |
| **審核時間** | 提交前跑完 pre-flight（測試計畫 P 段）；預留一週 | /goal 最終 gate |
| **待驗證的技術事實可能推翻設計** | D3（CSP）、D7（S3 host）、FSA 持久權限；每項都有後備並寫在 §3 | 2.3, 5.3 |

## 7. 與現有 Node skill 的關係

- 共用（正本 `extension/src/core/`，Node 經 `lib/download-core.mjs`）：`sanitize`、`fmtDur`、`planFiles`、`applyOnly`、`matchWorkspace`、`collectPages`、`checkWavSize`、`readEmbeddedId`、`verifyWav`、`billingShape`、`decideWavRoute`、`quotaGuard`、`tripwire`、`interpretStudioPoll`、`interpretLegacyPoll`、`withBackoff429`、`pool`、常數。
- 不共用（各自環境綁定）：Node 的 `lib/session.mjs`（Playwright、profile、login）vs. extension 的 `suno-client.mjs`（content script port）；Node 的 `fs` 串流 vs. `OutputDir`。
- `download.mjs` 的 CLI、輸出文案、exit code、result 檔在 Phase 0 之後**一字不變**。
- CLAUDE.md 更新內容列在 Task 6.4。

## 8. 變更紀錄

- 2026-09-19 初版（Fable 5.1 規劃）。
- 2026-09-19 站長決策：公開上架、接受 ToS 風險；新增 §0 三條原則；extension 移除 force（C9、C15、Task 4.2）；Task 4 加設計要求與 `extension/DESIGN.md`；§6 同意畫面改為「做」並新增 ToS 列。實作中若推翻 §3 任何決策，在此加一行並更新對應 task。
- 2026-11-06 Suno 移除 `window.Clerk`，§3.2 改為在 `document_start` 觀察頁面自己的請求取 bearer token；`SunoClient` 改為絕不動使用者分頁、需要時開自己的背景分頁（Task 7.1）。Task 1.3／2.1 內文保留當時的 Clerk 寫法作為歷史紀錄，現況以 §3.2 為準。
- 2026-11-06 未登入讀 Suno bundle 並實測（Task 7.1 第 2 輪）：主 API client 是 openapi-fetch，`baseUrl: "https://suno.com/a"`，呼叫形狀是全域 `fetch(new Request(url), {...init, headers: new Headers(...)})`，`Authorization` 在此加上，約 352 個呼叫點；未登入頁面 12 秒內 `studio-api*` 0 次、`suno.com/a/api/...` 4 次；`studio-api-prod` 上唯一簽章呼叫在 `/sw.js`（Mango DRM），`cs-main.js` 看不到。因此 `cs-main.js` 改為同時觀察 `https://suno.com/a/`（不放寬到整個 suno.com）與兩個 studio-api host。`lib/session.mjs` 的 `watchForToken` 不濾 host，Node 版不受影響。`studio-api-prod` 的 preflight 對 `Origin: https://suno.com` 仍允許 authorization、Device-Id、Browser-Token，所以 bridge 繼續打 studio-api。對外文件不再寫「與 Suno 網頁相同的端點」，改寫「Suno 自己的 API」。§0 原則 1 的「官方前端也在用的路徑」是站長決策原文，保留未改，現況以本條為準。
