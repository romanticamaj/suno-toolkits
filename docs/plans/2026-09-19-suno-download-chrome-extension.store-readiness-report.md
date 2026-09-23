# Store readiness report — 2026-09-19

> **更新 2026-09-24 — P-5 已解，本報告其餘部分仍是 2026-09-19 的狀態。** 站長已把
> `romanticamaj/suno-toolkits` 設為 public，隱私權政策 URL 現在回 200。詳見下方 P-5 一節。
> 本報告是**當時的快照加待辦清單，不是現況**：引用任何一條之前，先驗證它是否已經被處理掉
> （`gh repo view --json visibility`、`curl -o /dev/null -w "%{http_code}"`、
> `git log`），不要拿這裡的 `human-pending` 當作今天仍然成立。

最終 gate 逐項核對測試計畫 §6 的 P-1～P-13，外加 L-7 與 M-14 的評估。所有可自動化的項目都在
2026-09-19 實際執行過，指令與關鍵輸出附在證據欄。本報告不改動任何其他檔案。

執行環境：Windows 11 Pro 26200、Node v24.14.0、Playwright chromium headless、repo
`D:\ulovemusic\suno-toolkits` @ `a2f8e4c`（執行時 working tree 乾淨）。

---

## 結論：NOT READY

程式碼、封裝與文案這一側**全部通過**，沒有任何一項需要改程式。擋住送審的四件事全部是站長
的動作或決定，沒有一件是 subagent 能代勞的（其中 P-5 已於 2026-09-24 解決，剩三件）：

| 擋件 | 為什麼擋 |
|---|---|
| ~~**P-5 隱私權政策 URL 404**~~ | ~~repo 目前是私有的~~ **已於 2026-09-24 解決**：repo 已公開，URL 回 200 |
| **P-10 L-1～L-6 一項都沒有紀錄** | progress 檔的「已回填的待驗證事實」三格（§3.2 真實 CSP、§3.3 FSA 持久授權、D7 WAV host）仍是空的。D7 尤其：manifest 的 `host_permissions` 對不對，目前是**推論**而非實測 |
| **P-2 / P-12 版本與 tag** | manifest 還在 `0.1.0`，計畫是送審前定 `1.0.0`；tag 要等上傳被接受後才打 |
| **P-11 開發者帳號** | 一次性註冊費與身分驗證，只有站長能做 |

P-5 已解。另外三個站長決定（發布者名稱／email、listing 的「Studio 路徑實測不計數」那句去留、
D7）仍未決，列在下方「站長決定事項」。

---

## Pre-flight

| 項目 | 結果 | 證據 |
|---|---|---|
| P-1 | ✓ | 三個指令全綠，見下方逐條 |
| P-2 | 部分 ✓ / **human-pending** | `minimum_chrome_version: "122"` ✓、`default_locale: "en"` ✓；`version` 仍是 `0.1.0`，送審前要改 `1.0.0` |
| P-3 | ✓（D7 未解） | `permissions: ["storage"]`、`host_permissions: ["https://suno.com/*", "https://suno-data-uploads.s3.amazonaws.com/*"]`，恰為要求的三項；`permissions.md` 三節齊全。L-3 尚未跑，若發現別的 WAV host 要補 |
| P-4 | ✓ | grep 只回三行，全部是 suno.com / studio-api 常數 |
| P-5 | ✓（2026-09-24 解決） | 2026-09-19 時 blob 與 raw URL 都回 **404**；repo 公開後複驗回 **200** |
| P-6 | ✓ | `permissions.md` 九列全 No，與 privacy-policy.md「What we collect: **Nothing**」「no remote code」一致 |
| P-7 | ✓ | icon 16/32/48/128、promo 440×280、screenshots 三張 1280×800，實讀 PNG header |
| P-8 | ✓ | 人讀兩份 listing：無關鍵字堆砌、無推薦詞、含 "Not affiliated"、單一目的句在 `permissions.md` |
| P-9 | ✓ | zip 30 entries，根目錄是 manifest.json，無 test/、node_modules、.DS_Store；解壓後 Playwright headless 載入 **ERRORS=[]** |
| P-10 | ✗ **human-pending** | progress 檔的 L-1～L-6 全數列在「待站長」，三格待驗證事實皆空 |
| P-11 | — **human-pending** | 站長的開發者帳號與付費，repo 內無從查證 |
| P-12 | 部分 / **human-pending** | 0.1.0 的 zip SHA-256 已算出並兩次複驗一致（見下）；tag 要等上傳被接受後打，且 1.0.0 的 SHA 會不同 |
| P-13 | ✓ | 三個 grep 與兩份文案逐句核對，原文貼在下方 |

### P-1 — 三個指令

```
$ npm test
ℹ tests 237
ℹ pass 237
ℹ fail 0
ℹ duration_ms 4169.7058
```

```
$ node --test --test-concurrency=1 "test/e2e/**/*.e2e.mjs"
ℹ tests 32
ℹ pass 32
ℹ fail 0
ℹ duration_ms 40949.4526
```

```
$ npm run check:ext
check OK (40 files, 30 packaged)
```

**E2E 的一次 flake，必須誠實記下。** 第一次跑 `--test-concurrency=1` 時
`connection.e2e.mjs:177`（E-7 / 5.1「沒有活的 suno.com 分頁時按續傳」）以
`page.waitForSelector: Timeout 60000ms exceeded — waiting for locator('#workspaces li')` 失敗，
單一測試耗時 60.6 s。單獨重跑該檔 4/4 通過、同一案例只花 4.47 s；整套再跑一次 32/32 全綠、
40.9 s。這與 progress 檔已記錄的冷啟動 flake 同一個形狀（Task 4.3「E2E 冷啟動一次 flake
（timeout 60 s）」、Task 6.3「平行在機器高負載時 flake」）。判定：**環境性，非程式缺陷**，
但值得注意的是這次是**序列**模式下發生的，所以「序列就穩」這個結論要放寬成「序列大幅降低機率、
不是零」。冷啟動那一個 `waitForSelector` 的 timeout 若要再保險，可比照 `resume.e2e.mjs` 拉到
120 s——不在本次 gate 的改動範圍內，列為建議。

### P-2 — manifest

```json
"version": "0.1.0",
"default_locale": "en",
"minimum_chrome_version": "122",
```

`minimum_chrome_version` 與 `default_locale` 合格。`version` 仍是未發布的 `0.1.0`。
**步驟（站長）**：把 `extension/manifest.json` 的 `version` 改成 `1.0.0` → commit（只 stage
這一個檔，repo 慣例禁止 `git add -A`）→ 再跑 `npm run release:ext`。`release:ext` 會要求
working tree 乾淨且 `ext-v1.0.0` 尚未存在，所以順序不能顛倒。

### P-3 — 權限

manifest 宣告恰為 `storage` + `https://suno.com/*` + `https://suno-data-uploads.s3.amazonaws.com/*`，
`permissions.md` 三節俱全（`test/extension-manifest.test.mjs` 對此有守門）。

值得對審核員先想好的一點：隱私權政策列**三個**連線主機（多一個
`studio-api-prod.suno.com`），manifest 只宣告**兩個** host。這不是不一致——`permissions.md`
的 `https://suno.com/*` 一節已寫明「請求從 suno.com frame 內發出，因此完全不需要
studio-api-prod 的 host permission」。政策講的是「連到哪」，manifest 講的是「擴充功能自己要
哪個權限」，兩者本就不同。保持現狀即可。

### P-4 — 零遠端程式碼

```
$ grep -rnE "https?://" extension/src extension/*.js
extension/src/app/suno-client.mjs:19:const SUNO_TAB_URL = 'https://suno.com/create';
extension/src/app/suno-client.mjs:20:const SUNO_TAB_GLOB = 'https://suno.com/*';
extension/cs-bridge.js:11:  const STUDIO_API = 'https://studio-api-prod.suno.com';
```

三行，全部是主機常數。S3 host 不在程式碼裡出現，因為簽名 URL 一律從 Suno 的回應讀出、從不自
行組出——這正是 `permissions.md` 與 `wav-source.mjs:8` 註解承諾的行為，grep 反過來證明了它。

### P-5 — 隱私權政策 URL

```
$ curl -s -o /dev/null -w "%{http_code}" -L "https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md"
404
$ curl -s -o /dev/null -w "%{http_code}" -L "https://raw.githubusercontent.com/romanticamaj/suno-toolkits/main/extension/store/privacy-policy.md"
404
$ git remote -v
origin  https://github.com/romanticamaj/suno-toolkits.git (fetch)
```

blob 與 raw 兩種形式都 404，且未登入的 curl 拿到 404 正是 GitHub 對私有 repo 的標準回應。
當時的結論：**repo 非公開，這個 URL 送出去必被退件。**

**2026-09-24 複驗 — 已解決。** 站長採用了下方決定事項 1 的第一個選項（把 repo 設為 public），
所以 listing 與 `permissions.md` 裡的 URL 都不必改：

```
$ gh repo view romanticamaj/suno-toolkits --json visibility,isPrivate
{"isPrivate":false,"visibility":"PUBLIC"}
$ curl -s -o /dev/null -w "%{http_code}" -L "https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md"
200
```

### P-6 — privacy practices 表單一致性

對讀 `extension/store/permissions.md` 的九列表與 `privacy-policy.md`：

- 「收集使用者資料：否」→ 政策 *What we collect*：**Nothing**，無伺服器、無帳號、無分析。一致。
- 「使用遠端程式碼：否」→ 政策 *Network connections* 末段「no remote code: loads no script,
  stylesheet, font or frame from anywhere outside its own package」，且 P-4 的 grep 是它的
  機器證明。一致。
- 「認證資訊：透過使用者既有登入，不儲存」→ 表單列答 **No**，理由欄寫「每次 API 呼叫重新取
  token、只存在記憶體、不寫 storage/IndexedDB/檔案/console」；政策同段逐字相同語意。一致。
- 「財務與付款資訊：否」的理由欄提到讀取剩餘下載額度——這是全表唯一會讓審核員停一下的地方，
  但理由已寫明「只在記憶體中讀、不儲存、不外傳、不碰付款資料」，且政策第 4 項列出同一個
  `/api/billing/info/` 呼叫。一致。

三個 certification 均可勾選，政策的 *Third parties*（None）與 *Retention and deletion* 支持
前兩項。

### P-7 — 資產

```
extension/icons/icon16.png 16x16
extension/icons/icon32.png 32x32
extension/icons/icon48.png 48x48
extension/icons/icon128.png 128x128
extension/store/promo-440x280.png 440x280
extension/store/screenshots/01-select.png 1280x800
extension/store/screenshots/02-progress.png 1280x800
extension/store/screenshots/03-done.png 1280x800
```

（直接讀 PNG IHDR 的 width/height，不依賴測試。）三張截圖全部產自 mock Suno，符合計畫 §0
原則 3「任何上架圖片都不得對真實登入帳號拍攝」。

### P-8 — listing 文案（人讀）

- **無關鍵字堆砌**：兩份 description 都是散文，沒有 "suno suno ai wav download converter…" 那
  種尾段關鍵字列。
- **無匿名推薦**：全文沒有任何引號推薦詞或評價。
- **含 "Not affiliated"**：en「Not affiliated with, endorsed by, or sponsored by Suno, Inc.」、
  zh_TW「本工具與 Suno, Inc. 無關聯，未經其背書或贊助，是非官方工具。」
- **單一目的一句話**：`permissions.md` 開頭「Download the user's own Suno songs as WAV files
  with metadata into a folder they choose.」——一句、一件事。
- 名稱 `WAV Exporter for Suno` 21 字元、short description 112 字元，都在 Chrome 靜默截斷的
  45 / 132 之內（`test/extension-manifest.test.mjs` 已釘住）。

唯一一段需要站長裁決的文案是「Studio 路徑實測不計數」那兩段（en / zh_TW 各一），見下方決定
事項 3。它本身不是 P-8 的違規項（措辭已充分 hedge 成「某帳號某時間點的觀察，不是保證」），
是風險判斷題。

### P-9 — zip

```
$ npm run release:ext
check OK (40 files, 30 packaged)
dist\wav-exporter-for-suno-0.1.0.zip — 30 entries:
  _locales/en/messages.json
  _locales/zh_TW/messages.json
  app.css
  app.html
  cs-bridge.js
  cs-main.js
  icons/icon{16,32,48,128}.png
  manifest.json
  src/app/{doctor,engine,main,output-dir,store,strings,suno-client,ui,wav-source}.mjs
  src/core/{billing,constants,download-core,job,naming,paging,poll,select,wav}.mjs
  sw.js
pack OK (89.4 KiB)
```

解壓後檢查：根目錄第一層是 `_locales app.css app.html cs-bridge.js cs-main.js icons
manifest.json src sw.js`，`manifest.json` 在根；`find` 對 `.DS_Store` / `node_modules` /
`test` 零命中；`extension/store/**` 與 `extension/*.md` 依 Task 6.3 的約束確實不在包裡。

解壓目錄以 Playwright headless 載入未封裝（mock suno.com，避免真站台的 React/GSI 雜訊混入）：

```
EXT_ID=lpiioblmgjlmimbepkfehckcdbikmgem  sw=chrome-extension://…/sw.js
MANIFEST_VERSION=0.1.0
ERRORS=[]
✔ P-9: the unzipped package loads unpacked with no errors (806ms)
```

service worker 起來、app.html 渲染、工作區清單與 clip 列表都載得出來，console error 與
pageerror 皆為空。

（附帶觀察：若不掛 mock 而讓它連真的 suno.com，收到的 error 全部來自 suno.com 網頁本身
——React #418、GSI_LOGGER FedCM、401/500——沒有一條出自擴充功能。唯一出自擴充功能的是未登入
時的 `Unchecked runtime.lastError: Could not establish connection`，那是 app 在 content
script 就緒前 ping 的預期結果，不是缺陷。）

### P-10 — L 紀錄

progress 檔的「已回填的待驗證事實」三格仍為空：

```
- §3.2 CSP：
- §3.3 FSA 持久權限提示：
- D7 WAV host：
```

L-1、L-2、L-6 明列在「待站長」清單；L-3、L-4、L-5 連步驟都還沒排進待辦（L-3 是 D7 的唯一來
源，見下方「站長決定事項 4」）。**這一項不通過，且不可由 subagent 代跑**——它需要真帳號登入。

### P-11 — 開發者帳號

repo 內無可查證的事證。一次性註冊費與 Google 的身分驗證只有站長能完成，請在送審前確認
dashboard 已顯示「已驗證」。

### P-12 — tag 與 SHA-256

```
$ git tag -l 'ext-v*'
(無)
$ sha256sum dist/wav-exporter-for-suno-0.1.0.zip
f85bb7bb59829b0c8a17468d67cd8e3d9da29be130ee0ae46507470eaed95a52
```

連跑兩次 `npm run release:ext`，SHA-256 兩次相同，封裝是可重現的。

**但這個值不是要上架的那一個。** 它綁的是 `version: "0.1.0"`；把 manifest 改成 `1.0.0` 之後
zip 的內容與檔名都會變，SHA-256 必然不同。站長在送審當下跑 `npm run release:ext` 印出來的那
一個才是要記錄與留存的值。tag `ext-v1.0.0` 依計畫要等**上傳被接受後**才打，現在不打是正確
的。

### P-13 — 計畫 §0 三原則

**(a) `force` 的 grep。** 注意：測試計畫寫的路徑是
`extension/src/app extension/src/engine`，但 `extension/src/engine` 不存在——引擎實際位於
`extension/src/app/engine.mjs`，所以下面這個 grep 已經涵蓋了它（grep 對不存在的路徑只印一行
`No such file or directory`，不影響結果）。原文：

```
$ grep -rn "force" extension/src/app extension/src/engine
extension/src/app/doctor.mjs:13: * 站長決策 §0 principle 3 is enforced here by construction: D2 proves a token exists by reporting
extension/src/app/doctor.mjs:108:            // §0 principle 2: no legacy/force override exists in the extension, so the flag is
extension/src/app/engine.mjs:19: * and `quotaGuard` with `force: false`, both as literals. There is no option, no job field and no
extension/src/app/engine.mjs:52: * *and* the phase is forced to `stopped`, which is what makes 4.3's resume banner offer the job
extension/src/app/engine.mjs:432:    const guard = quotaGuard({ todoCount: todo.length, usage: usageBefore, route, force: false });
extension/src/app/strings.mjs:166:   * "force" or a "legacy route" control, because there is no such control. When the account has
extension/src/app/strings.mjs:248:     * §0 principle 2 — this is NOT a force, a bypass or a second route. It is the same startRun
extension/src/app/ui.mjs:1371:  async function recheckSession({ force }) {
extension/src/app/ui.mjs:1374:    if (!force && t - lastRecheck < RECHECK_THROTTLE_MS) return;
extension/src/app/ui.mjs:1401:      $('#signin-recheck').addEventListener('click', () => { recheckSession({ force: true }); });
extension/src/app/ui.mjs:1405:        if (document.visibilityState === 'visible') recheckSession({ force: false });
extension/src/engine: No such file or directory
```

十一行，分三類，沒有一條是配額旁路：

1. **唯一的實際傳值** `engine.mjs:432` 的 `force: false`——字面量，不是變數、不是 job 欄位、
   不是設定。符合原則 2 的字面要求。
2. **七行是註解**（doctor 2、engine 2、strings 2、wav-source 1 在 P-4 那邊），內容全都是在
   說明「這裡沒有 force」。
3. **四行是 `ui.mjs` 的 `recheckSession({ force })`**——這是同名不同義：它是「跳過
   `RECHECK_THROTTLE_MS` 節流、立刻重查登入狀態」的旗標（見 1374 行的
   `if (!force && t - lastRecheck < RECHECK_THROTTLE_MS) return;`），與下載配額毫無關係。使
   用者按「我已登入——重新檢查」時傳 true，分頁重新可見時傳 false。判定：不違反原則 2。

**(b) UI 無繞過配額的控制項。** M-14 那次 Playwright 走訪把全部可聚焦控制項列了出來（見下
方 M-14），完整清單是：語言、主題、開啟 suno.com、重新檢查登入、工作區搜尋、工作區項目、
全選、只選完成、`--only` 篩選框、每列 clip 勾選框、等待算圖勾選框＋分鐘數、預覽、開始匯出、
Doctor 摺疊。沒有 route 選擇器、沒有 force 勾選框、沒有「忽略額度」之類的東西。`strings.mjs`
兩處註解也明寫「沒有這個控制項」。

**(c) 主機 grep。**

```
$ grep -rnE "https?://" extension/src
extension/src/app/suno-client.mjs:19:const SUNO_TAB_URL = 'https://suno.com/create';
extension/src/app/suno-client.mjs:20:const SUNO_TAB_GLOB = 'https://suno.com/*';
```

`extension/src` 底下只有 suno.com。studio-api 在 `extension/cs-bridge.js:11`（在 `src` 之
外，P-4 的範圍內已列出）。S3 host 不出現在任何程式碼中。無第四個主機。

**(d) 三句話。** 隱私權政策與兩份 listing 逐句核對：

| 該講的 | privacy-policy.md | listing.en.md / listing.zh_TW.md |
|---|---|---|
| 只用官方前端的下載路徑 | 「Calls are issued from inside the suno.com page, so they carry the same origin and the same headers as Suno's own web app.」 | 「calls Suno's own API from a suno.com tab — the same endpoints the Suno web app itself uses」／「從 suno.com 分頁呼叫 Suno 自己的 API——和 Suno 網頁前端用的是同一組端點」 |
| 計費與官方網頁一致 | 「downloads count against your Suno account exactly as Suno decides…this extension cannot grant, extend or work around any part of what your plan allows」 | 「billed the way Suno bills them」＋「cannot grant, extend or work around what your plan allows, and it has no "force" or "bypass" option of any kind」／「計費方式也一樣」＋「無法授予、延長或繞過你方案允許的範圍，也沒有任何『強制』或『略過』選項」 |
| 資料不離開本機 | 「**Nothing.** The extension has no server, no account and no analytics…Every network request it makes goes to Suno, and only to Suno」＋ *What is written to disk*、*Third parties: None* | 「It sends nothing anywhere else. There is no account, no server and no analytics. Your songs are written only to the folder you chose.」／「它不會把資料送到別的地方。沒有帳號、沒有伺服器、沒有分析工具。你的歌只會寫進你選的那個資料夾。」 |

三句在三份文件都在。P-13 通過。

---

## L-7：100+ clip workspace 實測（human-pending）

測試計畫 §4 把它定為「只做一次，上架前」，目的是替 §3.6 的並行度（`DOWNLOAD_POOL`）定案。
這件事**必須由站長在真帳號上跑**，subagent 無法代勞。

**執行前確認**：Chrome 已登入 suno.com、方案含 WAV 下載、選一個 100 首以上的 workspace、
輸出資料夾選在 repo 之外、Studio route（`docs/2026-09-suno-download-limits.md` 記錄它實測不
計數；即使如此仍要先讀 allowance）。**生成 credits 花費為 0**（下載不生成）。

**要做的事**：

1. 開 Doctor，記下 allowance 的 before 值與 route（必須是 `studio`；顯示 `legacy` 就**停下來**，
   legacy 每 clip 計 1，100 首會燒掉一整個月）。
2. 全選該 workspace 的 clip，開始匯出，讓它一路跑完，中途不要按停止。
3. 跑完後再讀一次 Doctor 的 allowance（after 值）。

**要記錄的事**（回填到 progress 檔）：

- **完成時間**（牆鐘）與 clip 總數，用來算每首平均。
- **429 次數**：Doctor 面板會記錄；這是決定 `DOWNLOAD_POOL` 該不該從 6 往下調的唯一證據。
- **記憶體峰值**：Chrome 工作管理員（Shift+Esc）看擴充功能那一列，跑到一半與接近結束時各看
  一次。串流寫檔理論上不該隨 clip 數成長，成長就是漏。
- **失敗數**：通過條件是 **0，或每一個失敗都能歸因**（Suno 端 error 狀態、租約過期等）。結果
  檔 `_download_result.json` 的五種狀態各有幾筆。
- **allowance before / after**：相等則 Studio route 不計數的觀察再獲一次支持；**不相等**則
  引擎的 tripwire 應該已經自己停下來了，請把停下來的時間點與當時的計數一併記錄——那會直接
  影響 listing 那句話的去留（決定事項 3）。
- **D7**：同一次跑順手把 Doctor 的 `wav-host` 探測結果抄下來，這一趟就把 D7 一起解掉。

---

## M-14：無障礙

可自動化的部分用 Playwright headless 對 mock Suno 實跑，**全部通過**。

**`aria-live`**：

```
"run-note =polite", "outcome-line =polite"
```

執行中的狀態行與結果摘要行都是 polite live region——進度變化會被朗讀，且不打斷使用者。

**進度條**：

```
{ "id": "prog-bar", "label": "Export progress", "aria-valuenow": "0" }
```

`role=progressbar` + `aria-label` + `aria-valuenow` 齊備。

**勾選框有可及名稱**：每一列 clip 的勾選框帶 `aria-label`（`Night Air`、`Emberlight`、
`(untitled)`），等待算圖的 `#wait` 用的是真正的 `<label>`（`labels: 1`）。全頁
**unlabelled 可見控制項為空陣列**——沒有任何一個按鈕、輸入框或連結缺可及名稱。

**全鍵盤可操作**：連按 Tab 走訪，順序與視覺順序一致，沒有鍵盤陷阱，沒有 `tabindex="-1"`
擋路：

```
LI 工作區 → LI 工作區 → #sel-all「Select all」→ #sel-complete「Only finished」→ #only
→ clip 勾選框 ×4 → #wait → #wait-min → #preview → #start「Start export」→ SUMMARY「Doctor」
→ BODY → #lang → #theme → #ws-search → （回到工作區清單，循環）
```

Space 鍵實測可切換 clip 勾選框（`{"focusedIsCheckbox":true,"before":true,"after":false}`）。
語意地標 `HEADER` / `MAIN` / `FOOTER` 都在，`<html lang>` 隨語言切換。

**兩個非阻斷的觀察**（不影響上架，記錄給後續）：

1. 同一首歌的兩個 take 的勾選框 `aria-label` 都是 `Night Air`，螢幕閱讀器聽起來一模一樣。視
   覺上靠檔名欄的 `_a` / `_b` 區分，聽覺上區分不了。把規劃檔名（或 take 字母）併進
   `aria-label` 可解。
2. 工作區清單是可聚焦的 `<li>`，但沒有 `role=listbox` / `role=option` / `aria-selected`。
   progress 檔 Task 5.2(d) 已把它列為可選項，仍未做。

**human-pending 的部分**：螢幕閱讀器實聽（NVDA 或 Windows 朗讀程式）、高對比模式、200% 縮放、
以及 FSA 資料夾選擇器的鍵盤流程（`showDirectoryPicker` 是瀏覽器原生 UI，自動化打不到）。這
些不是上架阻斷項。

---

## 待驗證事實（尚未回填）

progress 檔「已回填的待驗證事實」中仍為空白的三格，逐一說明它們各自擋住什麼：

1. **§3.2 真實 suno.com 的 CSP 是否放行 ISOLATED world 的 fetch。** 目前所有證據都來自
   mock 頁面，而 mock 沒有 CSP。已知的事實只有 V-E2E-1（Playwright 的 `context.route` 攔得
   到 ISOLATED world 的 fetch），那證明的是測試能攔，不是真站台會放行。**解法只有 L-1**：真
   機跑 Doctor，看 D3。若 D3 並非 ✓ 且 detail 是 `HTTP 0 Failed to fetch`，就要啟動 §3.2 的
   後備（把 fetch 移到 `cs-main`）——那是**程式改動**，所以這一格不解，理論上整個擴充功能在
   真站台上可能一步都走不了。這是風險最高的一格。
2. **§3.3 FSA 是否出現「每次都允許」的持久授權提示。** 影響的是使用者體驗而非能不能上架：
   若 Chrome 只給「這一次允許」，那麼每次重啟 Chrome 之後續傳都要重新授權一次，4.3 的「重新
   授權 <資料夾>」按鈕就從保險變成常態。程式兩條路都已經寫好（`restoreFsaDir` 的
   `needsGesture` 分支），所以這一格是**記錄用**，不是阻斷項。由 Task 5.3 手動 QA 的 M-4 回填，
   並記下 Chrome 版本與日期。
3. **D7：真實的 WAV 下載主機。** 目前 `host_permissions` 宣告的
   `suno-data-uploads.s3.amazonaws.com` 來自 2026-09-06 的觀察，legacy route 的
   `wav_file_url` 自此沒有再驗過。**這是會直接害使用者的一格**：若真實 host 不同，manifest
   沒宣告它，下載會在使用者機器上失敗，而審核時也沒人會發現。由 L-3（或 L-7 那趟）讀 Doctor
   的 `wav-host` 探測回填；host 若不同，`manifest.json` 的 `host_permissions` 與
   `permissions.md` 都要補一節。

另外提醒：`permissions.md` 第 59–64 行的 `To verify before submission (D7)` blockquote
**必須在貼進 dashboard 前刪掉**。它是寫給自己看的待辦，審核員會把「has not been re-checked」
讀成「這個擴充功能可能連到未宣告的主機」的自白。

---

## 站長決定事項（不決定就不能送審）

1. ~~**repo 是否公開（P-5，最優先）。**~~ **已決定並執行（2026-09-24）：repo 設為 public**，
   URL 直接生效，三處 listing 的 URL 都不用改。（另一個沒被採用的選項是維持私有、另開一個小
   的公開 repo 用 GitHub Pages 放政策。）
2. **發布者名稱與驗證 email。** dashboard 必填。文件刻意不寫 email（政策一律指向 GitHub
   issues），所以這兩個值只存在於 dashboard，請自行決定要露出什麼。
3. **listing 的「Studio 路徑實測不計數」那句去留。** 兩份 listing 各有一段（en 的第二個
   bullet、zh_TW 同位置）。**建議移除**，理由不是它不實——措辭已經 hedge 得很小心——而是審核
   員可能把它讀成本擴充功能的賣點，也就是「教你繞過第三方的下載額度」，那個讀法是退件理由，
   而且事後很難辯。拿掉之後 listing 損失極小：使用者真正需要知道的是「匯出 WAV 要付費方案」
   與「本工具不會強制任何事」，這兩句都還在。這句話搬回 `docs/2026-09-suno-download-limits.md`
   即可。
4. **D7。** 送審前跑一次真實下載，讀 Doctor 的 `wav-host`。若非
   `suno-data-uploads.s3.amazonaws.com`，`manifest.json` 與 `permissions.md` 都要補。可以跟
   L-3 或 L-7 併在同一趟做完。
5. **仍待執行的手動驗證：** Task 5.3 手動 QA（M-3、M-4、L-6）、L-1（真機 Doctor，同時解 §3.2）、
   L-2（dry-run 檔名逐字比對）、L-3～L-5、L-7（100+ clip）、M-2（未選資料夾時 Start disabled）、
   M-13（en-US / zh-TW 首裝語言）、M-5/M-6/M-7（關分頁／登出／Memory Saver）。步驟都寫在
   progress 檔的「待站長」清單裡，全部不花 credits。其中
   **L-1 是唯一可能逼出程式改動的一條**（§3.2 後備），建議**最先跑**。

---

## 上架操作步驟（站長執行）

1. ~~先解 P-5~~（已完成，repo 已公開）。從 **L-1** 開始跑。L-1 的 D3 若被 CSP 擋，停下來改
   程式，不要繼續往下。
2. 把 `extension/manifest.json` 的 `version` 改成 `1.0.0` → 只 stage 這個檔案 commit（repo
   慣例禁止 `git add -A` / `git add .`）→ `npm run release:ext` → **記下印出的 SHA-256**
   （會與本報告的 `f85bb7bb…` 不同，那個綁的是 0.1.0）。
3. https://chrome.google.com/webstore/devconsole → **New item** → 上傳
   `dist/wav-exporter-for-suno-1.0.0.zip`。先存成草稿，最後一步才送出。
4. **Store listing**：貼 `extension/store/listing.en.md` 標記內的 name / summary /
   description，category 選 *Productivity*；再新增 zh_TW locale，貼
   `listing.zh_TW.md`。只貼標記之間的內容，標題是寫給你看的註記。（決定事項 3 若決定移除
   那句話，兩份都要刪。）
5. **Graphics**：上傳三張 1280×800 截圖與 `promo-440x280.png`。1400×560 marquee 是選配，
   目前沒有。
6. **Privacy practices**：貼 `permissions.md` 的單一目的句與三節權限理由，remote code 答
   **No**，資料使用問題照同檔的表格填，三個 certification 全勾。**貼上前先刪掉 S3 那節的
   `To verify before submission (D7)` blockquote。**
7. **Privacy policy URL**：填決定事項 1 敲定的那個 URL。
8. **提交審核，預留一週。** 新開發者帳號的首次送審比更新慢，看起來不尋常的權限會換來一輪提
   問——`permissions.md` 末尾備有三個最可能問題的短答。
9. 被接受後：`git tag ext-v1.0.0 && git push --tags`，再把商店連結填進 `README.md:78` 的
   `<!-- store link after publication -->`。
