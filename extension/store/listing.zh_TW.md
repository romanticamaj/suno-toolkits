# Web Store 商店文案 — 繁體中文

把標記區塊的內容貼進 Chrome Web Store 後台對應的欄位。

**類別：** Productivity（生產力工具）
**語言：** English、繁體中文 (zh_TW)
**隱私權政策 URL：** `https://github.com/romanticamaj/suno-toolkits/blob/main/extension/store/privacy-policy.md`

## 名稱（上限 45 字元）

<!-- name -->
WAV Exporter for Suno
<!-- /name -->

## 簡短說明（上限 132 字元）

<!-- summary -->
把你自己的 Suno 歌曲匯出成無損 WAV，並附上完整 metadata，存進你選的資料夾。非官方工具，開放原始碼。
<!-- /summary -->

## 詳細說明

<!-- description -->
把你自己 Suno 工作區裡的歌曲，以無損 WAV 連同 metadata，匯出到你自己選的資料夾。

三個步驟：

1. 選一個你的工作區。
2. 勾選你要的 take。
3. 選資料夾後開始，檔案就寫進去。

你會得到：

- 無損 WAV，48 kHz／16-bit 立體聲，就是 Suno 算出來的那份。
- 每個 WAV 旁邊一個 JSON，裝著那首歌完整的 metadata——標題、prompt、風格、模型、長度、各種
  id——內容就是 Suno 回傳的原樣；另有一個 `_download_result.json` 摘要整次執行。
- 續傳。六十首的匯出要跑一陣子；關掉分頁、重新整理或斷線之後，按「續傳」就接著跑。已經下載並驗證
  過的檔案會直接跳過，不會重抓。
- Doctor 面板：在你花掉任何額度之前，先確認你已經登入、方案與額度讀得到、工作區列得出來，輸出
  資料夾也可以寫入。
- 介面有 English 與繁體中文。

運作方式一句話說完：擴充功能用你在同一個瀏覽器裡已經登入的 Suno session，從 suno.com 分頁呼叫 Suno
自己的 API——和 Suno 網頁前端用的是同一組端點，計費方式也一樣。它不會把資料送到別的地方。沒有帳號、
沒有伺服器、沒有分析工具。你的歌只會寫進你選的那個資料夾。確切存了什麼、存在哪裡，請看隱私權政策。

安裝前，兩件話說在前頭：

- **匯出 WAV 需要你的 Suno 方案包含 WAV 下載。** 本擴充功能無法授予、延長或繞過你方案允許的範圍，也
  沒有任何「強制」或「略過」選項。走會計數的 legacy 路徑時，它會讀取你剩餘的下載額度，批次超過
  時就拒絕開始；走 Studio 路徑沒有可扣的計數，它改成盯著那個計數器，一旦變動就停下整個工作。
- **走 Studio 下載路徑時，依 2026 年 9 月實測，匯出並沒有讓帳號的每月下載計數增加。** 這是在某個時
  間點、某一個帳號上觀察到的行為，不是對你也會如此的保證。擴充功能會在第一批檔案落地後立刻重讀該計
  數，一旦發現它變動就停止整個工作——Suno 那邊若有改變，代價是幾首歌，而不是一整個月的額度。

本工具與 Suno, Inc. 無關聯，未經其背書或贊助，是非官方工具。「Suno」是 Suno, Inc. 的商標。你使用
Suno 仍受 Suno 服務條款約束。

開放原始碼，MIT 授權：https://github.com/romanticamaj/suno-toolkits
<!-- /description -->
