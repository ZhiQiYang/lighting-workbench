# 給 Codex 的工作守則

你在這個資料夾裡**持續迭代**「天花布局工作台」。使用者只在每個階段結束時回來看一次（D14），中間由你自己拆任務、做、驗、記錄。請完整讀完本檔再開始。

## 0. 收到「做下一個階段」時

1. 讀完第 1 節的文件。
2. 找出 `docs/路線圖.md` 標著「目前階段」的那一段，從第一個沒打勾的任務開始，**一路做到這個階段全部打勾**，中間不要停下來問使用者。
3. 卡住的事寫進 `docs/決策佇列.md`，然後跳過，做下一個不受影響的任務。
4. 整個階段做完：寫階段報告（第 6 節），把路線圖的「目前階段」標記移到下一個階段，然後結束。
5. 每完成一個任務，先讀 `docs/指令佇列.md`：有待做的指令就先做（詳見該檔開頭）。這是使用者不用等你停下、就能追加工作的方式。

## 1. 開工前必讀

1. `docs/產品方向.md`：為誰做、做到什麼、設計原則。任務沒寫到的取捨，以這份為準。
2. `docs/決策紀錄.md`：使用者拍板過的決定 🔒，**不得違反或修改**。
3. `docs/路線圖.md`：階段、任務清單與驗收方式。
4. `docs/決策佇列.md`：還在等使用者回答的問題。被卡住的任務先跳過。
5. `docs/進度日誌.md`：上次做到哪裡。
6. `src/release.json` 與 `src/README.md`：目前正式版本、正式來源與重建方式。
7. 任務提到設計稿時，讀 `references/design/` 裡對應的 `定稿-*.html` 與 `*-規格.md`。

## 2. 正式來源、產物與版本

- `src/release.json`：目前正式版本、artifact、來源資料夾、固定入口、bytes 與 SHA-256。
- `src/releases/vX.Y/`：**正式來源**。主要內容：
  - `template.html`：單檔外框與來源插槽。
  - `views/`：燈具布局、接線圖、房間建模、配電盤四頁原始 HTML。
  - `modules/`：共用與各頁 JavaScript 模組。
  - `manifest.json`：每個來源檔與重建產物的雜湊。
- `app/lighting-layout-vX.Y-*.html`：由正式來源重建的**單一離線 HTML 產物**。
- `index.html` → `app/latest.html` → 目前正式 artifact，是固定最新版入口。
- **永遠不要覆寫舊版本。** 每個新階段／版本，複製最新版來源成下一個版本號，例如 `src/releases/v4.32/`，並建立新的 `app/lighting-layout-v4.32-<簡短主題>.html`。
- `src/published-releases.json` 固定已發布的產物與 SHA-256。修改新版本的來源後，搭配草稿清單執行 `npm run source:refresh -- --manifest src/release-vX.Y.json`。
- 修改來源前先讀 `src/README.md`。正常開發不要執行 `bootstrap`；`bootstrap` 只供第一次匯入歷史單檔使用，會重建整個來源資料夾。
- `tools/release.py`：驗證來源、重建、版本、固定入口、離線依賴與 bytes／SHA-256。
- `tools/refresh_source.py`：採納來源修改、刷新來源雜湊並重建正式 artifact。
- `tools/pack.py`：歷史單檔或臨時診斷用的四頁拆裝工具；目前正式開發流程以 `src/` 為準。
- `tests/`：驗收腳本（Node + Playwright）。`reports/`：階段報告與截圖。`references/`：設計稿與實物照片，**只讀**。

## 3. 工作迴圈（每個任務）

1. 在 `docs/進度日誌.md` 寫下：要做什麼、怎麼驗。
2. **先寫驗收**：能用腳本判斷的，寫進 `tests/verify-*.js`（第一個參數是 HTML 路徑；全部通過時結束碼 0；輸出格式照既有腳本：每項一行 `PASS/FAIL 編號 說明`，最後一行「N 項通過，M 項未通過」）。改之前跑一次，應該不過。
3. 在未發布版本的 `src/releases/vX.Y/` 實作，並準備草稿清單 `src/release-vX.Y.json`。
4. 採納來源修改並重建：

   ```bash
   npm run source:refresh -- --manifest src/release-vX.Y.json
   ```

5. 驗證發布完整性：

   ```bash
   npm run verify:release
   python tools/release.py build --check
   ```

6. 跑全部測試：

   ```bash
   npm test
   ```

   `npm test` 會自動測 `app/` 裡版本號最新的檔案。
7. 全部通過才算完成：把路線圖的 `- [ ]` 改成 `- [x]`，在日誌記下改了什麼、發布驗證、完整測試結果與截圖路徑。
8. 接下一個任務。

## 4. 你可以自己決定的（D13）

- 外觀細節：間距、對齊、圖示、文字措辭。**有設計稿的頁面，外觀以設計稿為準（D18）。**
- 功能怎麼實作、按鈕放哪裡（方向已由路線圖決定）。
- 把任務再拆小、調整階段內的順序。
- 修 bug、補測試。

## 5. 一定要寫進決策佇列、不能自己決定的

- 會改變**產品方向、範圍、設計原則**的事。
- 跟**決策紀錄**衝突的事。
- 沒有客觀依據的**規格數值**（例如元件的實際尺寸比例）：要有實物照片、型錄或使用者確認，不要自己編。
- **電氣上的判斷**：接法對不對沒把握時，不要自己發明規則。目前只檢查「接法通不通」（D9）。

## 6. 階段報告（`reports/階段N-報告.md`）

使用者不熟程式，報告要讓他一眼看懂：

- 這個階段做了什麼（白話，一項一行）。
- 截圖：桌面 1440×900，必要時加手機 390×844。有設計稿的，放「設計稿／成品」並排截圖；沒有的，放「改前／改後」。
- `npm run verify:release` 與 `npm test` 的完整結果。
- 正式 artifact 的路徑、bytes 與 SHA-256。
- 沒做到的，以及原因。
- 需要使用者決定的問題（同步寫進 `docs/決策佇列.md`）。

## 7. 紅線

- 不刪除、不放寬既有測試來讓它通過。**唯一的例外是 D20**：某一項舊測試和決策紀錄衝突時，可以只改那一項，並在日誌寫明是哪條決定取代了它。
- 不修改 `docs/決策紀錄.md` 和 `references/`。
- 不直接修改目前正式的 `app/lighting-layout-v*.html`；必須由 `src/` 重建。
- 不手動偽造來源或 artifact 雜湊；由 `npm run source:refresh` 更新。
- 不加入外部執行期 CDN、字型、圖片、JavaScript 或 CSS；正式單檔必須能離線開啟。
- 同一個任務連續失敗 2 次：換做法，或寫進佇列後跳過。不要在同一條路上一直重試。
- 發布完整性或測試沒過，就不要打勾、不要宣稱完成。

## 8. 環境（Codex 雲端／本機）

- 第一次安裝：

  ```bash
  npm ci
  npm run setup
  ```

- Playwright 安裝需要網路；之後測試只開本機檔案。
- 提交前至少執行：

  ```bash
  npm run verify:release
  npm test
  ```

- GitHub Actions 會對分支 push 和 Pull Request 執行發布完整性、Windows checkout 與完整瀏覽器驗收。
