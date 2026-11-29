# Lighting Workbench｜住宅照明工作台

一套可離線使用的住宅照明規劃工具，讓規劃者、水電師傅／工班與學習者，在施工前把燈位、接線、房間、配電盤與施工圖放在同一份專案裡確認。

## 最新正式版

目前正式版是 **v4.31**。

| 用途 | 入口 |
| --- | --- |
| 下載整個儲存庫後開啟 | [`index.html`](index.html) |
| 固定的最新版入口 | [`app/latest.html`](app/latest.html) |
| 可單獨傳給師傅的完整離線檔 | [`app/lighting-layout-v4.31-product-art.html`](app/lighting-layout-v4.31-product-art.html) |

入口關係固定為：

```text
index.html
  → app/latest.html
    → app/lighting-layout-v4.31-product-art.html
```

`index.html` 與 `app/latest.html` 是導向檔，必須和 `app/` 資料夾一起保留。真正可單獨交付、斷網開啟的檔案，是版本化的 `lighting-layout-v*.html`。

v4.31 固定值：

```text
bytes   4,501,861
SHA-256 bda66a6412c0d5451b04d754f565e1d0cda930e7e0fb8ba9287d33d50683d589
```

## 能做什麼

- **燈具布局**：安排燈位、間距、房間輪廓與障礙物。
- **接線圖**：查看 IC 分段控制、牆壁開關、N 線、缺線、短路與跳脫結果。
- **房間建模**：從空間角度查看燈具與房間的關係。
- **配電盤**：安排照明分路、斷路器、漏電斷路器、中性排、接地排與端子。
- **四頁連動**：同一盞燈、同一條線與同一分路在不同頁面保持同一身分。
- **施工圖**：依房間或分路產生適合手機閱讀的施工資料。
- **離線使用**：正式單檔不依賴外部 JavaScript、CSS、圖片或伺服器。

## 使用方式

### 一般使用

1. 下載儲存庫 ZIP 並解壓縮。
2. 雙擊根目錄的 `index.html`。
3. 建立新專案或開啟示範專案。
4. 需要交給師傅時，使用 App 內的施工圖匯出功能，或直接傳送正式版本 HTML。

### 只交付一個檔案

傳送：

```text
app/lighting-layout-v4.31-product-art.html
```

不要只傳 `index.html` 或 `app/latest.html`，因為這兩個檔案只負責導向最新版。

## 電氣檢查範圍

工作台會依專案接線模擬：

- 是否導通與亮燈
- 缺線
- 火線與 N 短路
- 分路或漏電斷路器跳脫
- IC 段位與燈具之間的因果

工作台**不取代電氣設計與法規審查**，目前不檢查：

- 線徑
- 容量配置
- 壓降
- 法規符合性
- 現場施工安全

正式施工仍應由合格專業人員確認。

## 儲存庫結構

```text
app/                         版本化的離線單檔產物
src/release.json             目前正式版、固定入口與雜湊
src/releases/v4.31/          v4.31 的正式模組來源
tests/                       Node + Playwright 驗收
reports/                     階段報告、審查與畫面證據
references/                  設計稿、型錄與參考資料（只讀）
tools/release.py             拆分、建置與發布完整性驗證
tools/refresh_source.py      採納來源修改並重建正式單檔
tools/pack.py                歷史單檔的四頁拆裝工具
```

## 開發環境

第一次安裝：

```bash
npm ci
npm run setup
```

常用命令：

```bash
# 驗證版本、雜湊、固定入口、離線資源與可重現建置
npm run verify:release

# 只確認目前 artifact 可由來源重建，不寫檔
python tools/release.py build --check

# 修改未發布版本的來源後，更新草稿雜湊並重建單檔
npm run source:refresh -- --manifest src/release-v4.32.json

# 執行全部瀏覽器驗收
npm test

# 依序執行發布完整性與全部瀏覽器驗收
npm run test:ci
```

## 正式來源與產物規則

從這個版本開始：

- `src/releases/v4.31/template.html`
- `src/releases/v4.31/views/`
- `src/releases/v4.31/modules/`

保留 v4.31 的來源。新功能從新的版本開始，例如 v4.32。

`src/published-releases.json` 記錄已發布版本的檔名和 SHA-256。建置與來源更新都會保護這些檔案，並在寫入前確認版本和輸出路徑。重新使用既有的草稿檔名需明確加上 `--replace-unreleased`。

建置工具會確認重建結果與正式 HTML **byte-for-byte 相同**，並固定每個頁面與模組的 SHA-256。

更完整的來源維護方式請看 [`src/README.md`](src/README.md)。

## GitHub Actions

分支 push 與 Pull Request 更新時會自動執行三項驗收。

1. **Release integrity**
   - Python 語法
   - 模組來源可重現建置
   - 版本與檔名一致
   - artifact bytes 與 SHA-256
   - 四頁 JSON 往返完整性
   - 固定最新版入口
   - 靜態外部資源檢查與發布工具回歸驗收

2. **Windows clean checkout**
   - 使用 `core.autocrlf=true` 重新 checkout，驗證固定雜湊和逐位元建置。

3. **Browser acceptance**
   - 在 Windows 安裝固定版 Playwright Chromium 並執行完整 `npm test`。
   - 從正式單檔開啟四個頁面，攔截外部 HTTP 和 WebSocket。
   - 失敗時上傳 `reports/latest-shots/` 作為診斷證據。

workflow 負責執行驗收。要由 GitHub 阻擋紅燈合併，須在儲存庫設定對 `master` 要求 PR，並把上述三個工作設為 required status checks。此私有儲存庫須有支援分支保護的 GitHub 方案才能強制執行。

## 重要文件

- [`docs/產品方向.md`](docs/產品方向.md)：產品目的、使用者與範圍
- [`docs/決策紀錄.md`](docs/決策紀錄.md)：已拍板且不可任意推翻的決定
- [`docs/路線圖.md`](docs/路線圖.md)：功能階段與驗收方式
- [`AGENTS.md`](AGENTS.md)：Codex／開發代理人的工作守則
- [`reports/階段7-報告.md`](reports/階段7-報告.md)：v4.31 外觀與完整測試報告
