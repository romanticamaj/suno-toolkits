# Suno Download Chrome Extension — 測試計畫

配套文件：實作計畫 `docs/plans/2026-09-19-suno-download-chrome-extension.md`（以下簡稱「計畫」；Task 編號、C 編號（行為契約）、D 編號（Doctor 探測）、§ 編號皆指該文件）。進度：`docs/plans/2026-09-19-suno-download-chrome-extension.progress.md`。

## 0. 測試層級與執行方式

| 層級 | 指令 | 跑什麼 | 需要什麼 | 何時跑 |
|---|---|---|---|---|
| U 單元 | `npm test` | `test/*.test.mjs`：core 純函式、reducer、SunoClient（假 chrome）、OutputDir 記憶體實作、manifest/資產檢查 | 只要 Node ≥ 22 | 每個 task、每次 commit 前 |
| I 整合 | `npm test`（同一 glob） | `test/engine.test.mjs`：完整引擎流程，假 client + 記憶體 OutputDir + fixtures，**零網路** | 同上 | 同上 |
| E E2E | `npm run test:e2e` | `test/e2e/*.e2e.mjs`：Playwright `channel:'chromium'` 載入未封裝 extension，`context.route` 假造 suno.com / studio-api / S3 | `npx playwright install chromium` 一次 | Phase 1.3 起每個 task；`/goal` 驗收 |
| L Live smoke | 手動（腳本在 §4） | 真 Chrome、真 suno.com 登入、真 workspace | 站長登入；付費方案 | Phase 2.3、3.4、5.3、上架前 |
| M 手動 QA | 手動（清單在 §5） | FSA 授權、續傳、重啟、大工作區 | 同上 | Phase 5、上架前 |
| P Pre-flight | `npm run check:ext` + 清單 §6 | manifest、權限、資產、zip、文案 | — | 上架前（`/goal` 最終 gate） |

原則沿用 repo：**純邏輯必須有單元測試，因為它壞了是靜默的**；瀏覽器綁定的部分靠 E2E 與 Doctor。每個測試名稱要說「為什麼這個行為重要」，不是「測什麼函式」。

## 1. 單元測試（U）

檔案：`test/download-core.test.mjs`、`test/job.test.mjs`、`test/suno-client.test.mjs`、`test/output-dir.test.mjs`、`test/wav-source.test.mjs`、`test/extension-manifest.test.mjs`。

| ID | 案例 | 為什麼重要 | 對應 |
|---|---|---|---|
| U-0 | `extension/src/core/**` 以 regex 掃描不含 `node:`、`chrome.`、`window`、`document`、`fetch(` | core 是 Node 與 extension 共用的正本，任何環境綁定都會讓其中一邊壞掉 | Task 0.1 驗收、1.2 `--check` |
| U-1 | `sanitize` 非法字元與尾端 `. ` | Windows 檔名 | 0.1 / C6 |
| U-2 | `fmtDur(59.6) === '1:00'` | 先四捨五入再拆分（download.mjs 註解記錄的 bug） | 0.1 |
| U-3 | `planFiles` variant 由 (created_at, id) 決定；`batch_index` 反序也不影響 | 真實事故：10/30 標題 a/b 互換 | 0.1 / C6 |
| U-4 | 第三 take 得 `_c`；untitled → `(untitled)` | 不覆寫 | 0.1 |
| U-5 | `maxFileChars` 超過 → 去 `ws - ` 前綴 + warning | Windows MAX_PATH；extension 用元件長度 | 0.1 / §3.7 |
| U-6 | `applyOnly`：id 精確、title 大小寫不敏感 substring、null 回同一參考 | C4 | 0.1 |
| U-7 | `matchWorkspace` 四種結果（hit / duplicate / none / ambiguous）含 candidates | C2；UI 搜尋框沿用 | 0.1 |
| U-8 | `collectPages` 三種停止條件 + 去重 + **失敗頁必 throw 含頁碼** | 部分清單當完整 → 「nothing to download」假成功（download.mjs 411–417 註解） | 0.1 / C1, C3 |
| U-9 | `verifyWav` 截斷（RIFF 仍合法）被大小比率抓到 | 唯一能抓截斷的方法 | 0.2 / C13 |
| U-10 | `verifyWav` 錯誤 take 被內嵌 id 抓到 | 兩 take 常差 <3% | 0.2 / C13 |
| U-11 | `readEmbeddedId` LIST 在 data 之後也找得到；無 LIST → null 且 `idVerified:false` 但 ok | Suno 目前寫在前面，但不能依賴 | 0.2 |
| U-12 | `billingShape`：形狀漂移的 200 與 HTTP 錯誤同樣拒絕；`limit` 缺也拒絕 | NaN 曾靜默通過配額守門（v0.9.0 commit） | 0.2 / C8 |
| U-13 | `decideWavRoute` 三種情形 | 走錯路線會花掉整月配額 | 0.2 |
| U-14 | `quotaGuard` 只守 legacy；不計 `additional_download_remaining`；force 放行（僅 Node 版會傳 true；extension 呼叫端恆 false，見計畫 §0 原則 2） | 2026-09-16 的調查結論 | 0.2 / C9 |
| U-15 | `tripwire`：只在 used 增加時觸發；重讀失敗不是證據 | 2026-09-09 legacy 路線被計費的教訓 | 0.2 / C15 |
| U-16 | `interpretStudioPoll` / `interpretLegacyPoll` 每種回應對應唯一 kind；`null` → wait | C11 | 0.2 |
| U-17 | `withBackoff429` 序列 2000/4000/8000/16000/30000/30000，6 次後回最後結果 | C14 | 0.2 |
| U-18 | `pool` 上限與順序 | 並行度是 rate-limit 安全的前提 | 0.2 |
| U-19 | `download.mjs` 從 `lib/download-core.mjs` import，且不再有本地 `planFiles` 等定義 | 防兩份實作 drift | 0.3 |
| U-20 | manifest：MV3、`permissions` 恰為 `['storage']`、host 恰為兩個、SW module、icons 存在且尺寸正確、兩語系 key 齊 | 權限最小化是審核第一關 | 1.1 / §6 |
| U-21 | `build-extension.mjs --check` 對好/壞 manifest 的 exit code | 打包前門檻 | 1.2 |
| U-22 | `reduce` 不 mutate；clip patch 合併；log 截尾 500 | 狀態存 storage，壞了就無法續傳 | 3.1 |
| U-23 | `toResultFile` 頂層 key 集合與 clip 物件 key 依狀態 = C17 | Node 版消費者（SKILL.md Step 4）讀同一格式 | 3.1 / C17 |
| U-24 | `acquireActive` 互斥 | C20 | 3.1 |
| U-25 | SunoClient：建分頁 + autoDiscardable:false；id 對應不串線；429 退避；斷線重連一次；未登入 code | §3.2 | 2.2 |
| U-26 | OutputDir 記憶體實作契約（stat/readAt/writeStream+abort/writeText/remove） | 三個實作共用契約 | 3.2 |
| U-27 | `waitWavUrl` studio/legacy 的 sleep 序列、rate_limited、error、HTTP、逾時；`kickOff` 只記非 429 錯 | C10, C11 | 3.3 |
| U-28 | `strings.mjs` en 與 zh_TW key 集合相等 | 缺 key 會顯示 undefined | 4.3 |
| U-29 | 商店資產：screenshots ≥1 且 1280×800；promo 440×280；五個 store 文件存在；`listing.en.md` 含 "Not affiliated"；`permissions.md` 覆蓋 manifest 每個權限 | 審核退件最常見原因 | 6.1, 6.2 |
| U-30 | `--release` 在髒 tree exit 1 | 上架的 zip 必須可追溯到 commit | 6.3 |

## 2. 整合測試（I）— `test/engine.test.mjs`

固定裝置：`test/fixtures/suno-api/`（`billing.json`、`project-me.page1.json`、`project.page1.json`、`studio-download.{processing,ready,error,rate_limited}.json`、`wav_file.{404,ready}.json`），`test/helpers/fake-suno.mjs`（可程式化行為），`test/helpers/mem-output-dir.mjs`，`test/helpers/make-wav.mjs`。**零網路**：`deps.fetchWav` 回 `new Response(bytes)`。

| ID | 案例 | 斷言重點 | 對應 |
|---|---|---|---|
| I-1 | happy path 4 clips（含 1 個 streaming 兩輪後 complete） | 4 wav + 4 json + result；`ok===4`；route studio；每個 studio poll 帶 5-wide kickoff | 3.4 / C1–C17 |
| I-2 | resume：磁碟上 1 個驗證通過 + 1 個截斷 | 前者 skipped 仍重寫 sidecar；後者重下載 | C7 |
| I-3 | 截斷一次後成功 | `attempts===2`；無殘檔 | C12 |
| I-4 | 三次截斷 | failed，error 含 truncated | C12, C13 |
| I-5 | 錯誤 take | failed，error 含 different take | C13 |
| I-6 | billing 形狀壞 | fatal；**零檔案寫出** | C8 |
| I-7 | legacy 配額不足 / force | fatal 含 `download(s) left` / 繼續 | C9 |
| I-8 | tripwire 在第 1 檔後觸發 | `tripped` 字串；其餘 not-attempted；result `stoppedByQuotaTripwire` | C15 |
| I-9 | 某 clip studio 403 | 該 clip `convert_wav HTTP 403`，其他 ok | C10 |
| I-10 | wait 逾時 | failed `status=streaming` | C5 |
| I-11 | 等待期間列表連續失敗 6 次 → fatal；5 次後恢復 → ok | C5 |
| I-12 | dryRun | 零檔案、phase done | C19 |
| I-13 | AbortSignal 中途 | stopped；已完成保留；result 仍寫 | 4.2 |
| I-14 | 結果檔 key 對等 + sidecar 原樣 | 與去識別化 sample 比對 | 3.5 / C16, C17 |
| I-15 | 檔名被檔案系統拒絕 | 該 clip failed 不重試，其他 ok | 5.4 |
| I-16 | 每次重試都重新取 URL（fake client 記錄 studio poll 次數 ≥ attempts） | signed URL 1 h TTL | C12 |
| I-17 | 401 一次後重取 token 成功 | token 過期（TTL 3600 s） | 5.1 |

## 3. E2E（E）— `test/e2e/*.e2e.mjs`

Harness（Task 1.3）：`launchWithExtension()` + `installMockSuno()`。所有 E2E 用 `?out=opfs`，用 `page.evaluate(() => navigator.storage.getDirectory())` 讀回檔案斷言。每個檔案獨立啟動 context（避免 storage 汙染）。

| ID | 檔案 | 案例 | 對應 |
|---|---|---|---|
| E-0 | `smoke` | extension 載入、SW 出現、app 分頁標題 | 1.3 |
| E-1 | `bridge` | ping/token/api 三個 op；header 含 authorization/device-id/browser-token；未登入回 `no-token` | 2.1 / C18 |
| E-2 | `doctor` | D1–D4、D6 ✓；未登入 D2 ✗ 文案；OPFS 模式 D5 ✓ | 2.3 |
| E-3 | `output-dir` | OPFS 實作契約（同 U-26 案例） | 3.2 |
| E-4 | `select` | 3 workspace（同名帶 id）；搜尋；4 clip 表；streaming 預設不勾；貼上選取；規劃檔名字串 | 4.1 |
| E-5 | `run` | 預覽零檔；開始 → 3/3；result 檔；停止 → stopped + result | 4.2 |
| E-6 | `resume` | 預置未完成 job → 橫幅 → 續傳完成 / 放棄清除；語言切換 | 4.3 |
| E-7 | `connection` | 未登入鎖按鈕；執行中關閉 suno 分頁 → stopped；401 後重試成功 | 5.1 |
| E-8 | `failures` | 截斷 + 403 → 文案；「重試失敗項」冪等 | 5.2 |
| E-9 | `screenshots` | 產 1280×800 三張到 `extension/store/screenshots/` | 6.1 |

**待驗證 V-E2E-1（Task 1.3）：** `context.route` 是否攔截 ISOLATED world content script 的 fetch。E-1 第一次跑就會回答。攔不到 → mock HTML 內覆寫 `window.fetch`，且 cs-bridge 改走 §3.2 後備（MAIN world fetch）。

## 4. Live smoke test（L）— 需真人登入

**前提與成本（每次執行前確認）：**
- 站長在 Chrome 登入 suno.com，付費方案（WAV 匯出需要）。
- 生成 credits：**0**（下載不生成）。
- 下載配額：Studio route **實測不計**（`docs/2026-09-suno-download-limits.md`），但要**先讀 allowance、後讀 allowance**並記錄；legacy route **每 clip 計 1**，L 測試**不跑 legacy**除非站長明示。
- 選一個 ≤ 3 clip 的 workspace（例如 `02 Lakeside Nocturne` 這類已用過的）。
- 執行者：站長本人，或 `/goal` 停下來請站長執行後回填 progress。

| ID | 步驟 | 通過條件 | 對應 |
|---|---|---|---|
| L-1 | Doctor 面板全跑 | D1–D4、D6 ✓；D3 顯示 route=studio、allowance；**記錄 D3 是否被 CSP 擋**（回填 §3.2） | 2.3 |
| L-2 | 選資料夾（repo 外的暫存目錄）→ 預覽 | 檔名清單與 `node download.mjs "<ws>" --out <tmp> --dry-run` 輸出**逐字相同** | 4.2 / C6 |
| L-3 | 開始下載 ≤ 3 clip | 全 ok；每檔 `ffprobe` 為 pcm_s16le 48000 Hz 2ch；sidecar 與 Node 版 `_download_result.json` 比對 clip key 相同；allowance before==after；**記錄 `download_url` host**（回填 D7／`permissions.md`） | 3.4, 5.1 |
| L-4 | 同資料夾再跑一次 | 全 skipped；sidecar 時間戳更新；零下載 | C7 |
| L-5 | 刪掉一個 wav 的後半（`truncate`）再跑 | 該檔重下載、其餘 skipped | C13 |
| L-6 | 關閉 app 分頁中途 → 重開 → 續傳 | `skipped + ok === selected`；**記錄 FSA 是否出現「每次都允許」提示**（回填 §3.3） | 5.3 |
| L-7 | 100+ clip workspace（只做一次，上架前） | 完成時間、429 次數（Doctor 記錄）、記憶體（Task Manager）；失敗 = 0 或全部可歸因 | §3.6 並行度定案 |

## 5. 手動 QA 清單（M）

| ID | 情境 | 期待 |
|---|---|---|
| M-1 | 首次安裝 | 自動開 app；顯示「本工具會做什麼」與「我了解」；未登入時狀態列 ✗ + 登入按鈕 |
| M-2 | 未選資料夾就按開始 | 按鈕 disabled，提示先選資料夾 |
| M-3 | 下載中關閉 app 分頁 | 重開有橫幅；續傳成功；OPFS/FSA 無半檔 |
| M-4 | 下載中重啟 Chrome | 重開 → 「重新授權 <dir>」→ 續傳成功 |
| M-5 | 下載中關閉 suno.com 分頁 | 30 s 內 stopped；重連後續傳 |
| M-6 | 下載中把 suno.com 分頁登出 | 401 → 重取 token 失敗 → stopped，文案「請重新登入」 |
| M-7 | Memory Saver 開啟、suno 分頁在背景 20 分鐘 | 分頁不被丟棄（autoDiscardable:false）；若被丟棄 → M-5 行為 |
| M-8 | 同時開兩個 app 分頁 | 第二個顯示「已有下載進行中」，不能開始（C20） |
| M-9 | workspace 名稱含 CJK / emoji / `/` | 檔名 sanitize 正確、CJK 保留 |
| M-10 | 標題 200+ 字元 | 去前綴 + warning 顯示 |
| M-11 | 某 clip 在 Suno 顯示 error 狀態 | 該 clip failed `status=error`，不阻塞 |
| M-12 | 免費方案帳號（若有） | 轉檔 401/403 → 文案「需要付費方案」；不會卡住 |
| M-13 | 語言：Chrome UI 語言 zh-TW / en | 預設語言正確；切換即時 |
| M-14 | 無障礙 | 全鍵盤可操作；勾選框有 label；進度有 `aria-live` |
| M-15 | 視窗寬 800px | 表格可橫向捲動，不破版 |

## 6. 上架前 Pre-flight（P）

`/goal` 最終 gate 逐項核對並產出 `docs/plans/2026-09-19-suno-download-chrome-extension.store-readiness-report.md`。

| ID | 項目 | 檢查方式 |
|---|---|---|
| P-1 | `npm test`、`npm run test:e2e`、`npm run check:ext` 全綠 | 指令輸出 |
| P-2 | manifest `version` 已 bump、`minimum_chrome_version` 122、`default_locale` en | U-20 |
| P-3 | 權限恰為 `storage` + 兩個 host（若 L-3 發現額外 WAV host，已加入且 `permissions.md` 有理由） | U-20、`permissions.md` |
| P-4 | 零遠端程式碼：`grep -rnE "https?://" extension/src extension/*.js` 只出現 suno.com / studio-api / S3 host 常數 | grep |
| P-5 | 隱私權政策公開 URL 可存取（站長確認 repo 公開或 Pages 已部署） | 瀏覽器開啟 |
| P-6 | 商店 privacy practices 表單答案與政策一致（草稿寫在 `store/README.md`：「收集使用者資料：否」「使用遠端程式碼：否」「認證資訊：透過使用者既有登入，不儲存」） | 對讀 |
| P-7 | 資產：icon 128、screenshots 1280×800 ≥1、promo 440×280 | U-29 |
| P-8 | listing 文案：無關鍵字堆砌、無匿名推薦、含 "Not affiliated"、單一目的一句話 | 人讀 |
| P-9 | zip：根目錄是 manifest.json；不含 test/、.DS_Store、node_modules；解壓後「載入未封裝」零錯誤 | `npm run build:ext` 輸出 + 手動 |
| P-10 | L-1～L-6 皆有日期與結果記錄在 progress 檔 | progress |
| P-11 | 開發者帳號：一次性註冊費（站長付費）、身分驗證完成 | 站長 |
| P-12 | `git tag ext-v<version>` 已打、zip SHA-256 記錄在 report | git |
| P-13 | 計畫 §0 三原則：`grep -rn "force" extension/src/app extension/src/engine` 只出現 `force: false` 或註解；UI 無任何繞過配額的控制項；`grep -rnE "https?://" extension/src` 無 suno.com / studio-api / S3 以外的主機；隱私權政策與 listing 含「只用官方前端的下載路徑、計費與官方網頁一致、資料不離開本機」三句 | grep + 人讀 |

## 7. 測試 ↔ Task 對照表

| Task | 單元 U | 整合 I | E2E E | Live L | 手動 M | Pre-flight P |
|---|---|---|---|---|---|---|
| 0.1 | U-0～U-8 | | | | | |
| 0.2 | U-9～U-18 | | | | | |
| 0.3 | U-19（+ 全部既有 45 個不變） | | | L-2 的 Node 端 | | |
| 1.1 | U-20 | | | | | P-2 |
| 1.2 | U-21 | | | | | P-9 |
| 1.3 | | | E-0 | | | |
| 2.1 | | | E-1 | | | |
| 2.2 | U-25 | | | | | |
| 2.3 | | | E-2 | L-1 | | |
| 3.1 | U-22～U-24 | | | | | |
| 3.2 | U-26 | | E-3 | | | |
| 3.3 | U-27 | | | | | |
| 3.4 | | I-1～I-13, I-16, I-17 | | L-3, L-4, L-5 | | |
| 3.5 | | I-14 | | | | |
| 4.1 | | | E-4 | L-2 | M-9, M-10 | |
| 4.2 | | | E-5 | | M-2, M-8, M-15 | |
| 4.3 | U-28 | | E-6 | | M-1, M-13 | |
| 5.1 | | I-17 | E-7 | | M-5, M-6, M-7 | |
| 5.2 | | | E-8 | | M-11, M-12 | |
| 5.3 | | | | L-6 | M-3, M-4 | |
| 5.4 | | I-15 | | | | |
| 6.1 | U-29 | | E-9 | | | P-7 |
| 6.2 | U-29 | | | | | P-5, P-6, P-8 |
| 6.3 | U-30 | | | | | P-9, P-12 |
| 6.4 | | | | | | P-1 |
| 最終 gate | | | | L-7 | M-14 | P-1～P-12 |

## 8. 驗收 subagent 的判準（給 `/goal` 用）

- **Opus 5 功能驗收**：跑該 task 對照表上的每個自動化測試；逐條對照計畫的「驗收標準」打 ✓/✗；抽查一個測試把斷言故意改壞應該會紅（防「測試不測東西」）；live/手動項若無法執行標 `pending-human` 而非 ✓。
- **兩者共同**：對照計畫 §0 三原則（官方計費路徑、無 force／繞過、只碰自己的資料且不外傳）逐條確認該 task 沒有違反；任一違反即 FAIL，不論其他項目。
- **Sonnet 5 品質驗收**：core 目錄無環境綁定（U-0）；測試名稱說明「為什麼」；無新增依賴；無 `git add -A`；commit 只含該 task 的檔案；字串走 i18n；權限無新增；每個 `catch {}` 都有理由註解（repo 慣例：靜默吞錯是 bug）；審核政策風險（遠端碼、權限、文案）。
- 兩者任一 ✗ → 回實作 subagent 修；最多 3 輪；第 3 輪仍 ✗ → progress 標 `blocked` 並停下來問站長。
