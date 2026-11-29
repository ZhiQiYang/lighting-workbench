# 正式來源與單檔建置

`src/` 是目前正式版本的來源入口；`app/` 裡的最新版 HTML 是建置產物。

## 目錄

```text
src/release.json
src/releases/v4.31/
  manifest.json
  template.html
  views/
    layout.html
    simulator.html
    space.html
    panel.html
  modules/
    layout/
    panel/
    shared/
    simulator/
    space/
```

### `src/release.json`

記錄目前正式版：

- 版本號
- artifact 路徑
- artifact bytes
- artifact SHA-256
- 正式來源資料夾
- 固定最新版入口
- 必須存在的四個頁面

### `template.html`

保留單一 HTML 的外框、樣式、啟動程式與各來源插槽。插槽格式是：

```text
@@LIGHTING_WORKBENCH_SOURCE:document:layout@@
@@LIGHTING_WORKBENCH_SOURCE:module:shared/project.js@@
```

不要手動更改標記名稱；每個標記必須只出現一次。

### `views/`

四頁原始 HTML：

- `layout.html`：燈具布局
- `simulator.html`：接線圖
- `space.html`：房間建模
- `panel.html`：配電盤

建置時會依 `tools/pack.py` 相同規則，編碼成 `<script type="application/json">` 內容。

### `modules/`

原本內嵌在 `data-project-bundle` 標籤裡的 JavaScript 模組。檔案路徑就是 `data-project-module` 名稱。

### `manifest.json`

固定模板、四頁與每個模組的 SHA-256，並記錄重建後 artifact 的 bytes 與 SHA-256。

## 開始下一個版本

1. 複製 `src/releases/v4.31/` 為 `src/releases/v4.32/`。在新來源的 `manifest.json` 把 `version` 和 `artifact` 改成 `4.32` 和 `app/lighting-layout-v4.32-<主題>.html`。
2. 複製 `src/release.json` 為 `src/release-v4.32.json`。填入相同的 `version` 和 `artifact`，並把 `sourceDir` 改為 `src/releases/v4.32`。
3. 修改草稿來源後執行下列命令。第二次重建同一草稿時加上 `--replace-unreleased`。

   ```bash
   npm run source:refresh -- --manifest src/release-v4.32.json
   python tools/release.py --manifest src/release-v4.32.json build --check
   npm test
   ```

`source:refresh` 先在記憶體建置和檢查輸出，再一併更新草稿 HTML 與兩份清單。任一替換失敗時，程式會回復先前的寫入。若回復也失敗，錯誤訊息會列出備份位置。

發布新版本時，將已驗收的草稿清單移到 `src/release.json`，同步更新 `index.html`、`app/latest.html` 與 README，並把新版本的產物路徑及 SHA-256 加入 `src/published-releases.json`。提交前執行 `npm run verify:release`。已發布版本的檔名與雜湊應永久保留。

## 從歷史單檔匯入

`bootstrap` 預設只建立全新的來源目錄。需要重抽既有目錄時，須明確使用 `--force`。工具會先在暫存目錄抽取並逐位元核對，通過後才替換來源目錄。替換失敗時會還原原目錄。

```bash
python tools/release.py bootstrap --force
```

## 建置與驗證

```bash
# 從來源重建正式單檔
npm run build

# 不寫檔，只確認重建結果與目前 artifact 完全相同
python tools/release.py build --check

# 完整發布檢查
npm run verify:release
```

`verify:release` 會阻擋：

- 任一來源檔雜湊不符
- 模組重複
- 四頁 JSON 不是標準編碼
- 重建後與 artifact 不同
- 版本與檔名不一致
- bytes 或 SHA-256 不一致
- 固定入口指錯版本
- 使用外部執行期資源

## 建立下一版

以 v4.32 為例：

1. 複製 `src/releases/v4.31/` 為 `src/releases/v4.32/`。
2. 更新新資料夾的 `manifest.json`：
   - `version`
   - `artifact`
3. 更新 `src/release.json`：
   - `version`
   - `artifact`
   - `sourceDir`
4. 更新 `app/latest.html` 的版本與目標檔名。
5. 修改 v4.32 來源。
6. 執行：

   ```bash
   npm run source:refresh
   npm run verify:release
   npm test
   ```

7. 舊版來源與舊版 artifact 保持不變。
