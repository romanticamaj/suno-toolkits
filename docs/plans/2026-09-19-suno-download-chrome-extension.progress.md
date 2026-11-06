# 進度 — suno-download Chrome extension

更新：2026-11-06T05:33:00.280Z

| Task | 狀態 | 輪次 | Commit | 驗收 | 備註 |
|---|---|---|---|---|---|
| 0.1 | done | 2 | 92c2571, 5cfac2f | opus ✓ / sonnet ✓ | 第 1 輪 sonnet 兩條 findings 裁決為計畫明定（§3.6 DOWNLOAD_POOL=6；介面 applyOnly([]) 回原陣列），第 2 輪僅揭露＋釘測試 |
| 0.2 | done | 1 | 1118c2e | opus ✓ / sonnet ✓ | ffprobe 複驗 make-wav 產物 OK |
| 0.3 | done | 2 | a0dffab, 77fec62 | opus ✓ / sonnet ✓ | live-pending: L-2 dry-run 比對待站長；第 2 輪修 tripwire 重讀不可讀→明確停（舊版靠 NaN 意外停）；plugin.json 0.10.0 涵蓋整個 task |
| 1.1 | done | 1 | afa46c0 | opus ✓ / sonnet ✓ | Playwright headless 載入零錯誤；sw.js 改用 runtime.getContexts（見已回填） |
| 1.2 | done | 1 | 7a111b6 | opus ✓ / sonnet ✓ | zip 19 entries、解壓 headless 可載入 |
| 1.3 | done | 1 | 995c138 | opus ✓ / sonnet ✓ | E2E 3 案例 3 s；V-E2E-1 留 2.1 |
| 2.1 | done | 1 | 9554de2 | opus ✓ / sonnet ✓ | V-E2E-1 = 是；tabs.query({url}) 靠 host permission 可用 |
| 2.2 | done | 1 | b347f72 | opus ✓ / sonnet ✓ | 真實 bridge 整合 A/B/C 三情境通過；只重連不重送 in-flight |
| 2.3 | done | 1 | 6dafcf8 | opus ✓ / sonnet ✓ | live-pending: L-1 真機 Doctor；D1 失敗的 skip 邏輯無測試覆蓋（非阻斷） |
| 3.1 | done | 2 | c06827c, d157ce6 | opus ✓ / sonnet ✓ | 第 2 輪：acquireActive 回讀確認 + 承認 storage.local 無 CAS；schema 無 force/legacy |
| 3.2 | done | 1 | 85e36bc | opus ✓ / sonnet ✓ | OPFS 30 MB 寫入 87 ms；FSA 實機留 5.3 |
| 3.3 | done | 1 | 311c112 | opus ✓ / sonnet ✓ | throw 文案與 Node 逐字相同；無快取 |
| 3.4 | done | 1 | 288ada4 | opus ✓ / sonnet ✓ | 21 整合案例；並行 6 實測；abort 深查通過 |
| 3.5 | done | 1 | 20b86ea | opus ✓ / sonnet ✓ | sample-synthetic；結果檔 key 順序雙向釘住 |
| 4.1 | done | 1 | 6126ea0 | opus ✓ / sonnet ✓ | DESIGN.md 定案；截圖已由 orchestrator 目視 |
| 4.2 | done | 2 | 688149b, 2629447 | opus ✓ / sonnet ✓ | 第 2 輪修窄寬 grid 漏 prog；M-8 兩分頁互斥已自動化證明；停止延遲實測 4 min（引擎待修） |
| 4.3 | done | 1 | 8e5aa63 | opus ✓ / sonnet ✓ | zh_TW/en、consent、主題三態、字串守門、aria；E2E 冷啟動一次 flake（timeout 60 s） |
| 5.1 | done | 1 | f4a7f3d | opus ✓ / sonnet ✓ | 斷線 2.3 s 內 stopped；abort 0.07 s；401 重試；Downloading；plugin.json 0.11.0 |
| 5.2 | done | 1 | 0bd58fe | opus ✓ / sonnet ✗→裁決通過 | sonnet 的唯一 finding：ui.mjs:99 filenameRejected 規則無來源——它是 5.4 預接（brief 明列）；5.4 必補 engine 來源、正則錨定 ^、註解與測試。plugin.json 0.12.0 |
| 5.3 | human-pending | | | | 程式路徑已在 4.3/5.1 完成（restoreFsaDir needsGesture → 重新授權 → 續傳）；只剩真機 QA，見待站長 |
| 5.4 | done | 1 | d4aa500 | opus ✓ / sonnet ✓ | OPFS 對 . / .. / a/b / 空名丟 TypeError 實測；5.2 finding 三項補齊 |
| 6.1 | done | 1 | 975a651 | opus ✓ / sonnet ✓ | icons deterministic、16px 可辨；三張截圖 mock；E2E 平行在高負載 flake（序列 32/32） |
| 6.2 | done | 1 | 1718a05 | opus ✓ / sonnet ✓ | 政策逐句有程式證據；需站長決定 4 項（見待站長） |
| 6.3 | done | 1 | 50e8cc5, af28dfd | opus ✓ / sonnet ✓ | zip 30 entries 雙向釘住；release gate；SHA-256 複驗一致；E2E =3 折衷、=1 穩 |
| 6.4 | done | 3 | 7937d49, 0cc4baf, f8a65c3 | sonnet ✓ / opus ✓ | 第 2、3 輪只修 CLAUDE.md 事實措辭（Node 端測試釘什麼、manifest 版本規則自首次上架起、去掉脆的計數） |
| 7.1 | done | 2 | a62c5f4, 64539e8 | opus ✓ / sonnet ✓ | 第 1 輪 opus FAIL：Suno 前端打同源 suno.com/a/，只看 studio-api 抓不到；第 2 輪補 /a/ 並把 mock 改成真實 bundle 形狀。未登入真實頁面已驗；登入態待 L-1 |

狀態：todo · in-progress · done · blocked · skipped（站長指示）

## 待站長（human-pending）
- [ ] L-2（Task 0.3）：dry-run 檔名清單比對，改前 2f71355 vs 改後 HEAD。PowerShell，在 repo 根目錄，<workspace> 換成任一已知 workspace，兩次用同一個 --out：
  ```powershell
  git checkout 2f71355 -- skills/suno-download/scripts/download.mjs
  node skills/suno-download/scripts/download.mjs "<workspace>" --out "$env:TEMPdl-cmp" --dry-run > "$env:TEMPdry-before.txt" 2>&1
  git checkout HEAD -- skills/suno-download/scripts/download.mjs
  node skills/suno-download/scripts/download.mjs "<workspace>" --out "$env:TEMPdl-cmp" --dry-run > "$env:TEMPdry-after.txt" 2>&1
  Compare-Object (Get-Content "$env:TEMPdry-before.txt") (Get-Content "$env:TEMPdry-after.txt")   # 預期無輸出
  git status --porcelain   # 預期空
  ```
  不花 credits、不花 download allowance。

- [ ] L-1（Task 2.3）：真機 Doctor。步驟：
  1. chrome://extensions → 右上角開「開發人員模式」→「載入未封裝項目」→ 選 D:\ulovemusic\suno-toolkits\extension
  2. 同一個 Chrome 開分頁登入 https://suno.com（確認已登入）
  3. 點工具列「WAV Exporter for Suno」圖示 → 按 Run doctor → 把 D1–D7 七列（✓/✗/– 與 detail）整段貼回來
  4. 預期：D1–D4、D6 ✓；D5 在選資料夾前 ✗ no folder chosen yet，選好後 ✓；D7 –
  5. 重點：D3。若 ✗ 且 detail 是 HTTP 0 Failed to fetch，代表真實 suno.com 的 CSP 擋了 ISOLATED world 的 fetch → 啟動 §3.2 後備（fetch 移到 cs-main）。請貼 detail 原文。
  不花 credits、不花 download allowance。

- [ ] M-2（Task 4.2）：fsa 模式下未選資料夾 → Start disabled 並提示先選資料夾；選資料夾用 showDirectoryPicker 無法自動化，請在真 Chrome 點一次確認（不花 credits）。
- [ ] M-13（Task 4.3）：用 en-US 與 zh-TW 顯示語言的 Chrome 各首裝一次，確認開起來就是對的語言（E2E 刻意釘住語言，這條只有單元測試）。不花 credits。
- [ ] M-5/M-6/M-7（Task 5.1）：真機在下載中關閉 suno.com 分頁 → 30 s 內 stopped + 續傳；真機登出 → 「session ended」文案；Memory Saver 丟棄分頁（autoDiscardable:false 應防止）。不花 credits（≤ 3 clip workspace，Studio route）。
- [ ] **Task 5.3 手動 QA（M-3、M-4、L-6）**：真 Chrome 載入 unpacked（chrome://extensions → 載入未封裝 → extension/），登入 suno.com，選一個 ≤ 3 clip 的 workspace（Studio route 不計配額，仍先看 allowance），選一個 repo 外的暫存資料夾。
  1. M-3：開始匯出 → 下載到一半關閉 app 分頁 → 點工具列圖示重開 → 應看到「上次未完成」橫幅 → 按續傳 → 結果檔 skipped + ok === selected；資料夾無半檔。
  2. M-4：下載到一半**重啟 Chrome** → 重開 app → 橫幅 + 「重新授權 <資料夾>」按鈕 → 授權後續傳 → 同上。**記錄**：授權提示是否出現三選一「每次都允許」（回填 §3.3）、Chrome 版本、日期。
  3. L-6：同上流程再跑一次確認可重現。
  不花 credits；Studio route 實測不計 download allowance，但請記錄 before/after。
- [ ] **Task 6.2 站長決定**：(1) repo `romanticamaj/suno-toolkits` 是否公開——隱私權政策 URL `https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md` 私有會 404，審核直接退件；否則改 GitHub Pages 並同步改 listing/permissions 內的 URL。(2) CWS Dashboard 的發布者名稱與驗證 email（文件刻意不放 email）。(3) **listing 是否保留「Studio 下載路徑依 2026-09 實測不增加每月下載計數」這句**——Sonnet 政策審視認為這是全文風險最高的一句（可能被讀成鼓勵規避第三方額度）；建議從商店文案移除、保留在 repo docs。(4) D7：上架前跑一次真實下載讀 Doctor 的 wav-host；若 host 非 S3，manifest host_permissions 與 permissions.md 都要補。
- [ ] **送審流程（Task 6.3）**：把 `extension/manifest.json` 的 version 改成 `1.0.0` → commit → `npm run release:ext`（要求 tree 乾淨、tag ext-v1.0.0 不存在）→ 記下印出的 SHA-256 → 上傳 `dist/wav-exporter-for-suno-1.0.0.zip` → 被接受後 `git tag ext-v1.0.0 && git push --tags` → 上架後把商店連結填進 README.md 的 `<!-- store link after publication -->`。
- [ ] （可選，Task 6.1）換設計稿：覆蓋 `extension/icons/icon{16,32,48,128}.png` 與 `extension/store/promo-440x280.png`（測試只驗尺寸）；promo 目前無文字，用任意工具加文案後覆蓋。
- [ ] （可選）真實結果檔 sample：跑一次真實 `download.mjs`，把 `_download_result.json` 去識別化（uuid → 00000000-…、標題假名、outDir → <dir>、workspace 假名；五種狀態各留一列）後覆蓋 `test/fixtures/result/node_download_result.sample.json`；`npm test` 應仍綠。

## 已回填的待驗證事實
- §3.2 CSP：2026-11-06 curl suno.com/create：CSP 只有 frame-ancestors 與 font-src，無 connect-src，header 層不擋 fetch；真機 D3 仍待 L-1 確認。
- §3.3 FSA 持久權限提示：
- Task 1.1 sw.js（2026-09-19，實作者與 Opus 驗收各自實測）：無 tabs 權限時 chrome.tabs.query({url}) 對自家 chrome-extension:// 分頁回 0 筆，tabs.query({}) 回的 Tab 物件被剝掉 url；計畫 Task 1.1 的兩種寫法都會每次開新分頁。改用 chrome.runtime.getContexts({contextTypes:['TAB']})（Chrome 116+，免權限）+ tabs.update + windows.update。計畫 Task 1.1 段落待站長點頭後更新。
- V-E2E-1（2026-09-19，實作者與 Opus 驗收各自實測）：Playwright context.route 攔得到 ISOLATED world content script 的 fetch。§3.2 後備（fetch 移到 cs-main）備而不用。
- tabId 取得（2026-09-19）：只有 storage 權限時，chrome.tabs.query({url:'https://suno.com/*'}) 靠 host_permissions 即可回傳含 id 的 Tab；SunoClient 直接用它。
- §3.2 真實 suno.com CSP connect-src 是否放行 ISOLATED world fetch：mock 頁面無 CSP，仍待 Task 2.3 Doctor live（L-1）。
- 取 token（2026-11-06）：Suno 已無 window.Clerk，前端主 client 打 suno.com/a/，cs-main 在 document_start 觀察 /a/ 與 studio-api 的 Bearer。未登入 bundle 判讀把握高；登入態待 L-1。
- D7 WAV host：Studio route 的 download_url 是 suno-data-uploads.s3.amazonaws.com（docs/2026-09-suno-download-limits.md 實測）；legacy route 未測。

- 真機實測（2026-11-06，站長授權，Claude in Chrome 在已登入的 Premier 帳號 suno.com 分頁內直接呼叫 API；extension app 頁面 Claude in Chrome 打不開）：cs-main 在已登入頁面確實抓到 token，billing 200。Studio 路徑抓完 34,343,472 bytes RIFF，download_usage 0→0。Legacy 路徑另一首，34,483,372 bytes RIFF，0→1，且在 convert_wav POST 回 204 當下就計數，拿到 URL 與下載檔案都不再變動。兩者 WAV host 都是 suno-data-uploads.s3.amazonaws.com。additional_download_remaining 全程 7 不動。
- WAV 規格（2026-11-06）：48 kHz／16-bit／立體聲，192,000 B/s（178.6 s 對應 34,343,472 bytes），UI 的容量估算用這個數字。
- 真實 listing 形狀（2026-11-06）：/api/project/me 的 workspace 沒有 created_at，只有 last_updated_clip（ISO 字串）；clip 有 display_tags、major_model_version、metadata.tags／prompt／negative_tags／control_sliders（style_weight、weirdness_constraint、aug_creativity）／make_instrumental／has_stem／is_remix。fixture 與真實不同，mock 綠燈不代表這些欄位存在。

## 帶入後續 task 的約束
- Task 0.3：download.mjs 不得改接 DOWNLOAD_POOL（維持 8）；planFiles 傳 { maxFileChars: 240 - OUT_DIR.length - 5 } 並把 warnings 印成原文；--only "," → [] 仍須以 nothing matched --only 退出（呼叫 applyOnly 前自行守）；matchWorkspace 三種 error 還原成原 console.error + throw 文案。
- Task 0.3：verifyWav 失敗路徑的 idVerified 恆 false，不代表「有比對且不符」；Node 的 checkQuotaTripwire 外層條件（studio route、!FORCE、TRIPWIRE_AFTER、fired-set）留在呼叫端。
- Task 3.4（引擎）：tripwire 重讀 billing 若 current_period_downloads_used 非 number → 視為不可讀，停批次並明示；!now（HTTP 錯）維持不視為證據。
- 測試強化（可併入 3.5 或 5.2）：checkWavSize 上界 1.05 尚無測試；readEmbeddedId 的奇數 pad byte 需 make-wav 產生奇數長度 top-level chunk 才能釘住。
- Task 2.1：test/extension-manifest.test.mjs 的「extension/ 零 http(s):// 字串」守門目前只排除 manifest.json；cs-bridge.js 會含 https://studio-api-prod.suno.com，需把例外放寬為「manifest.json + cs-bridge.js（或一個明確列名的 constants 檔）」，不要刪掉這條測試。
- Task 1.3（E2E harness）：Playwright 載入 unpacked extension 必須 channel:'chromium' + ignoreDefaultArgs:['--disable-extensions']；品牌 Chrome 151 與 headless shell 都拒絕 --load-extension。headless:true 可用。
- Task 6.4（文案微調，6.2 驗收建議）：privacy-policy.md:41-43、listing.en.md:55（zh :50）、permissions.md:46,116 的「拒絕超過剩餘額度的批次」加限定「在計數（legacy）路徑上」（quotaGuard 只守 legacy）；privacy-policy.md:45「does not create…」改「does not create, modify or delete any song, playlist or post」；README 上架步驟 5 加「貼上前刪掉 permissions.md 的 D7 blockquote」；listing.zh_TW 開頭「以無損 WAV 加完整 metadata」改「匯出成無損 WAV，並附上完整 metadata」、Doctor 那句三個「V不V」改一兩個；測試 permissions heading 比對改 `#{2,3}`。
- Task 6.3（E2E 穩定性）：`test:e2e` 平行在機器高負載時 flake（站長機器同時有 100+ 個 Chrome process）；序列 39 s 全綠、平行理想 14 s。決策：`package.json` 的 `test:e2e` 加 `--test-concurrency=3`（折衷），README 註明 CI 可用 1。
- Task 6.3（打包）：zip **必須排除** `extension/store/**` 與 `extension/*.md`（DESIGN.md、store 文件不該進商店包）；check:ext 的檔案計數會因此變動，測試同步調整。
- Task 6.3（打包）：build-extension.mjs 的 assertZipShape 應加「check() 走訪到的檔案集合 == zip entries」雙向比對（目前只斷言不該有什麼）；--root 缺值要給清楚錯誤；zip entry 名解碼應看 general-purpose bit 11；Windows 分支 -Command 字串內插對含單引號路徑不安全（改用 '' 跳脫或 -EncodedCommand）。
- mock-suno.mjs 未涵蓋 legacy 端點（POST /api/gen/{id}/convert_wav/、GET /api/gen/{id}/wav_file/），落到 404 而 interpretLegacyPoll 把 404 當 wait；若後續 E2E 要走 legacy 需補。Node 整合測試用 fake-suno.mjs，不受影響。
- Task 2.2 / 5.1：cs-bridge.js:42-49 的 header 合併用物件展開，若 init.headers 帶不同大小寫的 C18 key（如 Authorization）會變成 "Bearer a, Bearer b"；SunoClient 只傳小寫 key 或不傳 headers；更穩的做法是 new Headers(init.headers) 後逐項 .set() C18 值（一行）。
- Task 6.2：隱私權政策可直接引用 cs-main.js 頭註解；建議補一句「只讀取當前使用者自己的 session token、只用於代表使用者呼叫 Suno API、不儲存不外傳」。
- E2E harness 限制（Task 2.2 驗收發現）：由 chrome.tabs.create 開出的分頁會先於 Playwright attach 導覽，context.route 攔不到，會載到真 suno.com（未登入 → no-token）。所有 E2E 都要**先用 context.newPage() 開 mock suno.com 分頁**再讓 SunoClient.connect()，或在 connect 後對新分頁 goto 一次讓 route 生效。Task 2.3/5.1 的 E2E 依此設計。
- SunoClient ping 最壞牆鐘約 40 s（500 ms timeout + 500 ms sleep × 40），非字面 20 s；UI 顯示「連線中」即可，不算缺陷。
- Task 5.1 或任何再碰 suno-client.mjs 的 task：#ping 把 bridge 回的 version 保留下來讓 Doctor D1 顯示 bridge 真實版本（現在取 manifest，偵測不到舊 content script）。
- Task 4.2：UI 在執行中鎖住第二個分頁的開始鈕，是 acquireActive 殘餘競態的兜底（store.mjs 註解引用）。
- Task 3.4（引擎）：HandleOutputDir.writeStream() 一呼叫就建立 0-byte entry，abort 不會刪；引擎在每次下載失敗與 AbortSignal 中止時都要對進行中的檔 out.remove()，resume 時 {size:0} 會被 verifyWav 的 too small 判失敗而重下載（C7 仍成立）。output-dir.mjs:107-109 註解「leaves … or nothing」對新檔名不實，順手改字。
- Task 5.1（或任何再碰 doctor.mjs 的 task）：新增 test/doctor.test.mjs 用注入的假 chrome/client/outputDir 釘住 D5 五種 detail（needsGesture、granted 目前無測試）與 D1 失敗後 D2–D4 的 skip。
- Task 3.5 或 5.x：test/e2e/output-dir.e2e.mjs:31 的 .replaceAll('export ', '') 改成 .replace(/^export /gm, '')。
- Task 5.2（引擎，**必修**）：(1) waitWavUrl 不看 abort signal，按停止最壞等 URL_WAIT_MS=4 分鐘（Opus 實測 240 s）；讓 waitWavUrl 接受 signal 並在 sleep/poll 迴圈檢查，或引擎用 Promise.race 對 signal；加測試「不切 mock 也要在 N 秒內 stopped」。(2) 每個 attempt 開頭 emit clip {attempts} 讓 UI 能誠實顯示 Downloading（目前只能 Queued）。(3) fatal 的配額不足把 {remaining, needed} 結構化放進 event，讓 UI 拿掉 QUOTA_RE。(4) 進度條目前以「已嘗試」計，0/3 成功仍近滿：改為雙色（ok 綠、failed 紅）或以成功計。
- Task 5.2（**必修**，5.1 驗收發現）：(a) suno-client.mjs #findOrOpenTab 在 connect 失敗時留下自己開的分頁，重連會累積多個 suno.com 分頁並綁到第一個（可能無 session）；client 對「port 有回但 401」不換分頁 → 原地按續傳卡在 HTTP 401。修法：第二次 401 時 #teardown port 讓下次 call 重新找分頁；#findOrOpenTab 偏好 active/最近的 suno.com 分頁，且 connect throw 時關掉自己剛 create 的分頁；ui.mjs resumeRun 在 loadClips 失敗時還原 state.resume 並 paintResume（橫幅不因失敗嘗試而消失）。(b) engine.test.mjs「Stop within one poll gap」是假哨兵（abort 在 worker 進 waitWavUrl 前就觸發）；改為在第 N 次 studio poll 時 abort，斷言 pollGaps ≤ 並行數。(c) 結果檔在 stopped 時 pending 計入 failed（core summary 既有語意、Node 相同）：UI 摘要文案已區分，不改 core；記錄即可。
- Task 5.2（文案）：(a) naming.mjs:49 的 warning 是唯一繞過 strings 的使用者可見英文句；改回傳結構化 {kind:'prefix-dropped', maxFileChars}，strings 兩語系加 clips.warnPrefixDropped(n)，renderWarnings 吃 kind 並納入 repaintAll；**Node 版 download.mjs 仍要印原文那一行**（Task 0.3 契約），所以 Node 端把 kind 轉回原句。(b) zh_TW：「算圖」×3 → 「生成」；signIn.body「連線狀態」→「在 suno.com 的登入狀態」；clips.pick 去掉「任何東西」與「 — 」；output.failed「開不了」→「無法開啟」；quotaShort 後半句改「本期額度已經用完」；resume.line 改「已完成 N/M」。(c) test/e2e/resume.e2e.mjs 首個 waitForSelector timeout 提到 120000（冷啟動 61.8 s 超時）。(d) 可選：workspace list 加 role=listbox/option + aria-selected。
- Task 5.2（引擎失敗語意）：engine.mjs 的 emit/note 同步呼叫 onChange；若 app 端 onChange 拋例外且發生在 download() 的 try 內，會被當成傳輸失敗並刪掉剛驗證完的檔。修法：引擎把 onChange 包 try/catch（記 log 事件），或明訂 onChange 不得拋。另：`version` deps 未使用（清掉或用於 job.client）；`transferTimeoutMs` 補進 JSDoc；`waitTimeoutMin` 0 會回落 20（UI 最小值設 1）。
- Task 4.2：fetchWav 用真 fetch 時 abort 一定會 error body，但契約要寫明「abort 必須 error body」（引擎沒把 signal 傳給 pipeTo）。
- 測試強化（可併入 5.2）：案例 8 斷言 billingReads === 4 以釘住 TRIPWIRE_AFTER 的成員資格（目前改成每檔都查不會紅）。
- Task 4.3（主題）：瀏覽器在使用者未表態時 prefers-color-scheme 回報 light，所以「暗色預設」實際上是亮色預設。改成 `:root[data-theme]` 三態開關（dark 預設 / light / system），存 chrome.storage.local UI 偏好，放在語言切換旁；DESIGN.md 同步改字。
- Task 4.3（字串守門）：新增 test/strings.test.mjs——從 ui.mjs 原始碼抽出所有 `S.a.b` 路徑斷言在 en 可解析且非 undefined；加 zh_TW 後斷言兩表 key set 相等（缺 key 會靜默變空白按鈕，E2E 抓不到）。順手：ui.mjs 的 `D${i+1}` 改走 strings（或 header 註明識別碼除外）；未登入時隱藏空的 allowance meter；`note($('#warnings'), '')` 改 replaceChildren；output-dir.e2e.mjs:82-84 縮排；app.html <title> 是未翻譯的第二份 appName。
- Task 4.1：零勾選時 disable 開始鈕，不得把 [] 傳進 applyOnly。

## 阻塞紀錄
