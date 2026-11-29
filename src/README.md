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

## 修改流程

1. 只修改 `src/releases/v4.31/` 裡的正式來源。
2. 能自動驗證的行為，先補 `tests/verify-*.js`。
3. 採納來源修改並重建單檔：

   ```bash
   npm run source:refresh
   ```

4. 驗證來源與 artifact 完整一致：

   ```bash
   npm run verify:release
   ```

5. 執行完整瀏覽器測試：

   ```bash
   npm test
   ```

`source:refresh` 會同步更新：

- `src/releases/v4.31/manifest.json` 的各檔 SHA-256
- 正式 artifact
- source manifest 的 artifact bytes／SHA-256
- `src/release.json` 的 artifact bytes／SHA-256

## 禁止事項

- 不直接修改目前正式的 `app/lighting-layout-v*.html`。
- 不手動偽造 manifest 雜湊。
- 不移除舊版本 HTML。
- 不加入外部執行期 CDN、字型、圖片、JavaScript 或 CSS。
- 不用 `bootstrap` 覆蓋已存在的正式來源。

## 歷史單檔匯入

`bootstrap` 只用於把一個歷史單檔第一次轉成正式來源：

```bash
python tools/release.py bootstrap
```

它會刪除並重建 `src/release.json` 指定的 `sourceDir`。正常開發請使用 `npm run source:refresh`，不要重新 bootstrap。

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
