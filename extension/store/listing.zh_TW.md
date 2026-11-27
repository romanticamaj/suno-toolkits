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
把你自己 Suno 工作區裡的歌曲，以無損 WAV 連同完整 metadata，匯出到你自己選的資料夾。

【三個步驟】
① 選一個你的工作區
② 勾選你要的歌曲
③ 選好資料夾，按「開始匯出」，檔案就寫進去

【你會得到】
• 無損 WAV：48 kHz／16-bit 立體聲，就是 Suno 算出來的那份
• 每個 WAV 旁邊一個同名 JSON：標題、prompt、風格、模型、長度、各種 id，內容就是 Suno 回傳的原樣；另有一個 _download_result.json 記錄整次匯出
• 預覽：開始前先看會寫出哪些檔案、總長度、預估大小
• 續傳：關掉分頁、重新整理或斷線後，按「續傳」接著跑；已下載並驗證過的檔案會直接跳過
• 篩選與挑選：搜尋標題、風格與歌詞，依長度、風格、模型、按讚篩選，或「每個標題留一首」
• 診斷面板：花任何額度之前，先確認登入、方案與額度、工作區清單、輸出資料夾都沒問題
• 介面支援 English 與繁體中文，深色與淺色主題

【運作方式】
擴充功能使用你在同一個瀏覽器裡已登入的 Suno 帳號，從 suno.com 分頁呼叫 Suno 自己的 API，計費方式依 Suno 的規則。資料不會送到任何其他地方：沒有帳號、沒有伺服器、沒有分析工具。歌曲只會寫進你選的資料夾。確切存了什麼、存在哪裡，請看隱私權政策。

【安裝前請注意】
匯出 WAV 需要你的 Suno 方案包含 WAV 下載。本擴充功能無法授予、延長或繞過你方案允許的範圍，也沒有任何「強制」或「略過」選項。走會計數的一般下載（legacy）路徑時，它會先讀取剩餘的下載次數，批次超過就拒絕開始；不論走哪條路徑，匯出過程中都會持續核對下載計數，一旦出現預期外的變動就立刻停止。

本工具為非官方工具，與 Suno, Inc. 無關聯，亦未經其背書或贊助。「Suno」是 Suno, Inc. 的商標。你使用 Suno 仍受 Suno 服務條款約束。

開放原始碼，MIT 授權：https://github.com/romanticamaj/suno-toolkits
<!-- /description -->
