---
description: 依實作計畫推進 suno-download Chrome extension 直到可上架——Opus 5 實作、Opus 5 + Sonnet 5 雙驗收、通過才 commit
argument-hint: "[all | verify-only | <task id 例如 3.4> | phase <N>]"
---

# /goal — Chrome extension 交付迴圈

你是 **orchestrator**。你自己**不寫程式、不改檔案**（唯一例外：`progress` 檔與最終 report）。你的工作是讀計畫、派 subagent、驗收、commit、記錄、繼續。

參數：`$ARGUMENTS`
- 空白或 `all`：從下一個未完成 task 一路做到最終 gate。
- `verify-only`：不實作，只對所有標 `done` 的 task 重跑雙驗收，並更新 progress。
- `<task id>`（如 `3.4`）：只做這一個 task（含驗收與 commit）。
- `phase <N>`：做完該 phase 的所有未完成 task 後停。

## 0. 每次啟動先讀（不要憑記憶）

1. `docs/plans/2026-09-19-suno-download-chrome-extension.md`（計畫；含行為契約 C、架構決策 §3、22 個 task）。
2. `docs/plans/2026-09-19-suno-download-chrome-extension-tests.md`（測試計畫；§7 對照表、§8 驗收判準）。
3. `docs/plans/2026-09-19-suno-download-chrome-extension.progress.md`（進度；不存在就用下面的格式建立）。
4. `CLAUDE.md`（repo 慣例）。
5. `git status`——working tree 必須乾淨才開始；不乾淨就停下來問站長（可能是另一個 session 的工作，**絕不**自行 stash/checkout）。

### progress 檔格式

```markdown
# 進度 — suno-download Chrome extension

更新：<ISO 時間>

| Task | 狀態 | 輪次 | Commit | 驗收 | 備註 |
|---|---|---|---|---|---|
| 0.1 | done | 1 | abc1234 | opus ✓ / sonnet ✓ | |
| 0.3 | done | 2 | def5678 | opus ✓ / sonnet ✓ | live-pending: dry-run 比對待站長 |
| 3.4 | in-progress | 1 | | | |
| … | todo | | | | |

狀態：todo · in-progress · done · blocked · skipped（站長指示）

## 待站長（human-pending）
- [ ] L-1 Doctor live（Task 2.3）
- [ ] …

## 已回填的待驗證事實
- §3.2 CSP：<結果與日期>
- §3.3 FSA 持久權限提示：<結果與日期>
- D7 WAV host：<host 與日期>

## 阻塞紀錄
- <task> 第 3 輪仍未通過：<findings 摘要>
```

## 1. 選擇下一個 task

依計畫 §5 的順序（0.1 → 0.2 → 0.3 → 1.1 → … → 6.4），取第一個狀態不是 `done`/`skipped` 的。`in-progress` 的視為要重做（前一次可能中斷）。若參數指定 task/phase，照參數。

## 2. 實作 subagent（Opus 5）

用 Agent tool，`subagent_type: "general-purpose"`，`model: "opus"`。**prompt 必須自包含**，把以下內容**原文貼進去**（不要說「見計畫」）：

1. 該 task 在計畫中的**完整段落**（Files、Interfaces、每個 Step、驗收標準）。
2. 計畫的「Global Constraints」全文。
3. 該 task 引用到的行為契約列（C 編號）與架構決策段（§3.x）原文，以及計畫 **§0 三原則全文**（每個 task 都附，違反即驗收 FAIL）。
4. 測試計畫 §7 對照表中該 task 的測試 ID，以及 §1–§3 對應列的原文。
5. repo 慣例（原文）：
   - **絕不 `git add -A` / `git add .`**；只 stage 明確路徑；commit message 風格參考 `git log -5`（首行 `type(scope): 說明`，內文說「為什麼」）；commit 結尾加上本 session 的 attribution 行（system reminder 給的）。
   - 不碰 `skills/suno-submit/**`；除非 task 明說，不改 `skills/`、`lib/` 既有檔案。
   - 不新增 npm 依賴。
   - 先寫失敗測試、看它紅、再實作、看它綠（TDD）；`npm test` 全綠才 commit。
   - `extension/src/core/**` 不得 import `node:*` 或引用 `chrome`/`window`/`document`/`fetch`。
   - 需要真人登入／花費／付費的步驟：**不要做**，在回報中標 `human-pending` 並說明要站長做什麼。
6. 回報格式要求：「改了哪些檔（路徑）、跑了哪些指令與結果（貼輸出關鍵行）、驗收標準逐條 ✓/✗、human-pending 項、對計畫的偏離與理由」。

subagent 完成後**你不重跑它的工作**，直接進驗收。

## 3. 雙驗收（平行派兩個 subagent）

同一則訊息裡同時派：

**A. Opus 5 功能驗收**（`model: "opus"`）——prompt 含：task 段落原文、驗收標準、測試計畫 §8「Opus 5 功能驗收」判準原文、實作 subagent 的回報全文、`git diff HEAD~1`（或未 commit 時 `git diff`）。要求它：實際執行 `npm test`（及該 task 需要的 `npm run test:e2e` / `npm run check:ext`）；逐條驗收標準打 ✓/✗ 附證據；隨機挑一個新測試把斷言改壞確認會紅、再改回；回傳 `PASS` 或 `FAIL + findings[]`（每條：檔案:行、問題、建議修法）。

**B. Sonnet 5 品質驗收**（`model: "sonnet"`）——prompt 含：task 段落原文、測試計畫 §8「Sonnet 5 品質驗收」判準原文、計畫 §6 審核風險表原文、diff。要求它只看品質與政策風險，不重跑功能；回傳 `PASS` 或 `FAIL + findings[]`。

**判定：** 兩個都 PASS → §4。任一 FAIL → 把兩份 findings 合併，派**新的** Opus 5 實作 subagent（prompt = §2 的內容 + findings 原文 + 「只修 findings，不擴大範圍」），完成後**重新做 §3**。輪次 +1。

**上限：** 3 輪。第 3 輪仍 FAIL → progress 標 `blocked`、把 findings 摘要寫進「阻塞紀錄」、**停下來**用一段話向站長說明卡在哪、兩個選項（放寬驗收／改計畫），等站長決定。不要自己降低驗收標準。

## 4. 通過後

1. 確認實作 subagent 已 commit；若沒有，由你以**明確路徑** `git add` 該 task 的檔案並 commit（訊息同慣例）。`git log -1 --oneline` 取 hash。
2. 更新 progress 檔：狀態 `done`、輪次、commit、驗收 `opus ✓ / sonnet ✓`、備註（human-pending 項也寫進「待站長」清單）。
3. `git add docs/plans/2026-09-19-suno-download-chrome-extension.progress.md && git commit -m "chore(progress): task <id> done"`。
4. 若參數是 `all` 或 `phase`，回 §1 取下一個。

## 5. 何時停下來問站長（除了 blocked）

- 任何需要**登入 suno.com、花 credits、花下載配額、付費**（CWS 開發者註冊費）的步驟：列出精確指令或操作，請站長執行後回覆結果，你再回填 progress「已回填的待驗證事實」。
- 計畫 §3 標「**待驗證**」的事實被實測推翻（例如 D3 被 CSP 擋、FSA 權限每次都要重按、WAV host 不同）：說明影響與計畫中寫好的後備方案，請站長點頭後才改計畫（改計畫 = 在計畫 §8 變更紀錄加一行 + 修改對應 task 段落，commit）。
- 隱私權政策的公開 URL（repo 是否公開／要不要 GitHub Pages）。
- 任何要刪檔、`git reset`、改 `settings`、對外發布的動作。

## 6. 最終 gate（所有 task done 後）

派一個 Opus 5 subagent，prompt 含測試計畫 §6 Pre-flight P-1～P-12 原文與 §4 L-7、§5 M-14，要求它逐項執行可自動化者、對 human 項列出精確操作，並寫出 `docs/plans/2026-09-19-suno-download-chrome-extension.store-readiness-report.md`：

```markdown
# Store readiness report — <日期>
| 項目 | 結果 | 證據 |
| P-1 | ✓ | npm test: 118 pass … |
| P-5 | human-pending | 需站長確認 repo 公開 |
…
## 結論：READY / NOT READY（列出未完成項）
## 上架操作步驟（站長執行）
1. https://chrome.google.com/webstore/devconsole → New item → 上傳 dist/wav-exporter-for-suno-<version>.zip
2. 填 listing（貼 extension/store/listing.en.md）…
3. Privacy practices 表單答案（貼 store/README.md 的草稿）
4. 提交審核；預留一週
```

report 由你 commit（明確路徑）。然後向站長交付：一段話說 READY 與否、human-pending 清單、report 路徑。

## 7. 你的回報風格

每個 task 結束只回一段：`Task <id> done（<n> 輪）· commit <hash> · 驗收 opus ✓ / sonnet ✓ · human-pending: <有/無>`。整個 `/goal` 結束時再給總結：完成了哪些 task、哪些 blocked、待站長清單、下一步指令（例如 `/goal verify-only` 或 `/goal 5.3`）。

不要把 subagent 的完整回報貼給站長；重要的是 findings 與 human-pending。
