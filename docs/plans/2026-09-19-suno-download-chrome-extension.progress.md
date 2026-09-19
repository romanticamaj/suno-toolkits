# 進度 — suno-download Chrome extension

更新：2026-09-19T08:59:35.610Z

| Task | 狀態 | 輪次 | Commit | 驗收 | 備註 |
|---|---|---|---|---|---|
| 0.1 | done | 2 | 92c2571, 5cfac2f | opus ✓ / sonnet ✓ | 第 1 輪 sonnet 兩條 findings 裁決為計畫明定（§3.6 DOWNLOAD_POOL=6；介面 applyOnly([]) 回原陣列），第 2 輪僅揭露＋釘測試 |
| 0.2 | done | 1 | 1118c2e | opus ✓ / sonnet ✓ | ffprobe 複驗 make-wav 產物 OK |
| 0.3 | done | 2 | a0dffab, 77fec62 | opus ✓ / sonnet ✓ | live-pending: L-2 dry-run 比對待站長；第 2 輪修 tripwire 重讀不可讀→明確停（舊版靠 NaN 意外停）；plugin.json 0.10.0 涵蓋整個 task |
| 1.1 | in-progress | 1 | | | |
| 1.2 | todo | | | | |
| 1.3 | todo | | | | |
| 2.1 | todo | | | | |
| 2.2 | todo | | | | |
| 2.3 | todo | | | | |
| 3.1 | todo | | | | |
| 3.2 | todo | | | | |
| 3.3 | todo | | | | |
| 3.4 | todo | | | | |
| 3.5 | todo | | | | |
| 4.1 | todo | | | | |
| 4.2 | todo | | | | |
| 4.3 | todo | | | | |
| 5.1 | todo | | | | |
| 5.2 | todo | | | | |
| 5.3 | todo | | | | |
| 5.4 | todo | | | | |
| 6.1 | todo | | | | |
| 6.2 | todo | | | | |
| 6.3 | todo | | | | |
| 6.4 | todo | | | | |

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

## 已回填的待驗證事實
- §3.2 CSP：
- §3.3 FSA 持久權限提示：
- D7 WAV host：

## 帶入後續 task 的約束
- Task 0.3：download.mjs 不得改接 DOWNLOAD_POOL（維持 8）；planFiles 傳 { maxFileChars: 240 - OUT_DIR.length - 5 } 並把 warnings 印成原文；--only "," → [] 仍須以 nothing matched --only 退出（呼叫 applyOnly 前自行守）；matchWorkspace 三種 error 還原成原 console.error + throw 文案。
- Task 0.3：verifyWav 失敗路徑的 idVerified 恆 false，不代表「有比對且不符」；Node 的 checkQuotaTripwire 外層條件（studio route、!FORCE、TRIPWIRE_AFTER、fired-set）留在呼叫端。
- Task 3.4（引擎）：tripwire 重讀 billing 若 current_period_downloads_used 非 number → 視為不可讀，停批次並明示；!now（HTTP 錯）維持不視為證據。
- 測試強化（可併入 3.5 或 5.2）：checkWavSize 上界 1.05 尚無測試；readEmbeddedId 的奇數 pad byte 需 make-wav 產生奇數長度 top-level chunk 才能釘住。
- Task 4.1：零勾選時 disable 開始鈕，不得把 [] 傳進 applyOnly。

## 阻塞紀錄
