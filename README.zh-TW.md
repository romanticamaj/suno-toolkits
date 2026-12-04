<div align="center">

# suno-toolkits

**把你的 Suno 歌曲存成無損 WAV — 用 Chrome 擴充功能，或用 Claude Code。**

[English](README.md) · 繁體中文

在 suno.com 上，WAV 只能一首一首下載，而且做出這首歌的風格提示詞、歌詞、滑桿設定都留在網站上。
這個工具一次匯出整個工作區：48 kHz / 16-bit WAV，逐檔驗證，每個檔案旁邊都存好提示詞、歌詞和所有設定。
不用 API key、沒有伺服器、不做任何反偵測：它走的就是你已經登入的那個 Suno 工作階段。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/jhaellkdpkjjhehlkbnkngmdkeahpnne?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white&color=4c8dff)](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne)
![No telemetry](https://img.shields.io/badge/telemetry-none-2ea043)

<img src="docs/images/zh-tw.png" alt="WAV Exporter for Suno 繁體中文介面" width="900">

**▶ [看 40 秒示範影片](https://www.youtube.com/watch?v=JjcYutUrbYs)** ·
[加到 Chrome](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne) ·
[專案頁](https://www.garyhsieh.com/suno-toolkits)

</div>

---

## 兩種用法

| | 🧩 **Chrome 擴充功能** | 🤖 **Claude Code skills** |
|---|---|---|
| **適合** | 任何用 Chrome 的人 | 大量產歌的 Claude Code 使用者 |
| **安裝** | Chrome 線上應用程式商店，或載入未封裝項目 | `/plugin install` + `npm install` |
| **下載 WAV + metadata** | ✅ 點一點就好 | ✅ `/suno-download <工作區>` |
| **批次送出 prompt** | — | ✅ `/suno-submit <資料夾>` |
| **需要 Node / Claude Code** | 不用 | 要 |

兩者共用同一套核心（[`extension/src/core/`](extension/src/core)）：命名、take 選擇、WAV 解析、驗證、
下載額度的邏輯都只寫一次，所以不管用哪種方式匯出，同一首歌的檔名和檢查都一樣。

WAV 匯出需要 **Suno 付費方案** — 這是 Suno 的功能限制，這個工具改變不了。

---

## 🧩 Chrome 擴充功能

**WAV Exporter for Suno** — 選工作區、勾 take、匯出。

### 你會得到

- **無損 WAV**，48 kHz / 16-bit 立體聲，跟 Suno 渲染出來的一模一樣，用檔案大小和檔內嵌的 clip id 驗證。
- **每個工作區一個資料夾**，放在你選的資料夾裡，專案不會混在一起。
- **每個 `.wav` 旁邊一個 `.json`**（Suno 回傳的完整 metadata）**和一個 `.txt`**（人看得懂的筆記：
  風格提示詞、排除風格、滑桿、模型、長度、歌詞），每次匯出再加一個 `_download_result.json`。

  真實匯出的樣子（一個工作區、六個 take）：

  ```
  Music/Suno/                                                  ← 你選的資料夾
  └─ Jazzhop Cafe 20260824/                                    ← 一個工作區一個資料夾
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_111 淡水 慢板_a.wav   ← 32 MB，無損、已驗證
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_111 淡水 慢板_a.json  ← Suno 回傳的全部資料
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_111 淡水 慢板_a.txt   ← 製作筆記：風格、滑桿、歌詞
     ├─ Jazzhop Cafe 20260824 - Jazzhop Cafe_110 竹圍 慢板_a.wav
     ├─ …
     └─ _download_result.json                                  ← 這次匯出每個 take 的結果
  ```

  檔名格式是 `<工作區> - <歌名>_<take>`，`_a`、`_b` 區分同一個 prompt 生出來的不同 take。
- **分頁外也看得到進度**：工具列圖示顯示進度，分頁標題顯示數量，結束時跳一則系統通知。
- **對 Suno 溫和**：WAV 請求一次一個，間隔約兩秒。
- **可續傳**：分頁關掉、重新整理、斷網都能接著做，已驗證的檔案會跳過。
- **Doctor 自我檢查**：花任何額度之前先跑七項檢查（連線、登入、帳號、工作區清單、輸出資料夾、WAV 主機權限、實際下載主機）。
- **看得懂額度**：在 Suno 會計次的下載路徑上，超過剩餘額度的批次會直接拒絕；任何路徑上都會一路盯著計數，一有異動就停。
- 鍵盤操作（`/` 搜尋 · `K`/`J` 移動 · `X` 勾選 · `I` 詳情）、可調欄寬、英文與繁體中文、深色與淺色主題。

### 安裝

- **[Chrome 線上應用程式商店](https://chromewebstore.google.com/detail/wav-exporter-for-suno/jhaellkdpkjjhehlkbnkngmdkeahpnne)** — 按 **加到 Chrome**。
- **載入未封裝項目**（跑最新的程式碼）— clone 這個 repo → `chrome://extensions` → 開啟 **開發人員模式** →
  **載入未封裝項目** → 選 `extension/` 資料夾。

需要 **Chrome 122 以上**。打開擴充功能，如果還沒登入就在它開的分頁登入 suno.com，選工作區、選資料夾，按 **開始匯出**。

<details>
<summary><b>隱私，簡單說</b></summary>

- 只連 Suno 自己的主機。沒有帳號、沒有伺服器、沒有分析追蹤、沒有遠端程式碼。
- 工作階段 token 是從 suno.com 自己發出的請求裡讀的，只留在那個頁面的記憶體，從不儲存、記錄或送到 Suno 以外的地方。
- 檔案只寫到你用 Chrome 自己的資料夾選擇器選的那個資料夾。

完整政策：[`extension/store/privacy-policy.md`](extension/store/privacy-policy.md)（下半部是中文）。
</details>

---

## 🤖 Claude Code skills

一個 Claude Code plugin，兩個 skill。**每個 skill 都是一支你啟動的腳本，不是讓模型一步一步去點網頁**：
模型準備參數、啟動一個 Node 程序、讀結果檔，就這樣。

| Skill | 做什麼 |
|---|---|
| **`suno-submit`** | 批次送出一個資料夾的 `prompts.json`：建立工作區，逐一填好 Suno 進階建立表單（風格、歌詞、排除、模型、Weirdness / Style Influence、人聲性別）並按 Create。`--only` 只送一部分。 |
| **`suno-download`** | 把整個工作區下載成無損 WAV + 每首一個 metadata 檔：會等還在渲染的 clip、逐檔驗證、可續傳。 |

**為什麼用腳本：** 送 36 個 prompt 大約 **4 個模型回合，而不是 ~110 個**；下載 60 個 clip **~2 個而不是 ~25 個** —
同樣的工作，token 大約只要十五分之一。

```
/plugin marketplace add romanticamaj/suno-toolkits
/plugin install suno-toolkits@romanticamaj
```

安裝、使用方式和腳本參數的細節請看[英文 README](README.md#-claude-code-skills)。

---

## 常見問題

<details><summary><b>這是官方的嗎？</b></summary>

不是。跟 Suno, Inc. 沒有關係，也沒有受其背書或贊助。「Suno」是 Suno, Inc. 的商標。你使用 Suno 仍須遵守 Suno 的服務條款。
</details>

<details><summary><b>可以讓我下載超過方案允許的數量嗎？</b></summary>

不行。它沒有任何「強制」或「繞過」選項。它會讀你的額度，在會計次的路徑上拒絕超量的批次，計數一有異動就停止。
</details>

<details><summary><b>大量匯出會不會讓我的 Suno 帳號被標記？</b></summary>

它的節奏刻意設計得像一個有耐心的人，而不是腳本：WAV 請求一次一個、間隔約兩秒加隨機抖動，Suno 一回「請求太多」就退避（2 秒到 30 秒），也絕不同時跑兩個匯出。
沒有人能替 Suno 保證它怎麼判斷流量，但這樣的請求頻率跟你自己點下載差不多。
</details>

<details><summary><b>Suno 改版怎麼辦？</b></summary>

因為 Suno 沒有公開 API，總有一天會壞。先跑擴充功能的 **Doctor**，它會指出是哪一項檢查失敗。修好會以一般的 Chrome 商店更新推出。
</details>

---

## 授權

MIT — 見 [LICENSE](LICENSE)。作者 [Gary Hsieh](https://garyhsieh.com)。
