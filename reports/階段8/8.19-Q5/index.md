# Q5 驗收圖冊

每個項目都可打開手機 390 × 844 與桌面 1440 × 900 的修前、成品對照。圖中的畫面保留原始解析度，點開可放大。

測試瀏覽器為 專案內的 Chrome Headless Shell 159.0.8154.6（Playwright build 1255）。手機使用 Chromium 的手機視窗、觸控模式與觸控事件。

這次 npm 從專案原路徑 `.browsers/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe` 啟動瀏覽器。該目錄透過 NTFS 目錄接合點讀取本機 SSD 快取。搬移時比對原版、SSD 副本及經原路徑讀到的 291 個檔案，共 300,858,736 bytes，三處逐檔 SHA-256 相同。執行檔 SHA-256 為 `B23921F57BCFF971495917B208B63DF393788525120C6CE23A79C1E3E1583114`。 [瀏覽器原版與快取核對清單](browser-runtime.csv)

W3 的修前版本為 `947F3327EE4C301D7A7DF1681D3FC0425A460018ABE420E01B17FFA534F01AA3`。W1、W2 及 W4–W13 的修前版本為完成 W3 修改後凍結的 `9EB4C7C898943BB1FAA47ADCBB6A5017E85C38AEDEBB50F0F96AD484214BBE3D`。本圖冊各項的成品版本均為 `92FC1C164F735A873518A419F72B49D0A35C993EE8D99963C2494ECBB1DBA934`。上述值皆為 HTML 的 SHA-256。

[原始審查](../../審查-回修Q2-Q4.md) · [查看影像來源與 SHA-256](來源.json)

| 項目 | 查看的情境 | 手機 | 桌面 |
|---|---|---|---|
| [W3](W3.md) | 捲動停止後第一次點燈 | [手機](W3-rest-mobile-change.webp) | [桌面](W3-rest-desktop-change.webp) |
| [W1](W1.md) | 帶電導線直連 N 時的分路保護 | [手機](W1-before-confirm-mobile-change.webp) | [桌面](W1-before-confirm-desktop-change.webp) |
| [W2](W2.md) | 極性接反後關閉分路的帶電警告 | [手機](W2-panel-mobile-change.webp) | [桌面](W2-panel-desktop-change.webp) |
| [W4](W4.md) | 找出造成短路的實際線號 | [手機](W4-table-mobile-change.webp) | [桌面](W4-table-desktop-change.webp) |
| [W5](W5.md) | 24 盞施工圖的燈位與標記 | [手機](W5-plan-mobile-change.webp) | [桌面](W5-plan-desktop-change.webp) |
| [W6](W6.md) | 施工圖上的未接 IC 黑線（COM） | [手機](W6-table-mobile-change.webp) | [桌面](W6-table-desktop-change.webp) |
| [W7](W7.md) | 復原後的燈名卡與對應燈位 | [手機](W7-layout-undo-mobile-change.webp) | [桌面](W7-layout-undo-desktop-change.webp) |
| [W8](W8.md) | 密集排燈與斜牆的 IC 端字 | [手機](W8-layout-24-mobile-change.webp) | [桌面](W8-layout-24-desktop-change.webp) |
| [W9](W9.md) | 原頁復原後的提示與設備 | [手機](W9-one-room-mobile-change.webp) | [桌面](W9-one-room-desktop-change.webp) |
| [W10](W10.md) | 改接草稿的移動把手與選燈 | [手機](W10-draft-mobile-change.webp) | [桌面](W10-draft-desktop-change.webp) |
| [W11](W11.md) | 排燈時確認或撤回 IC 安裝點 | [手機](W11-list-mobile-change.webp) | [桌面](W11-list-desktop-change.webp) |
| [W12](W12.md) | 舊檔匯入時重新判定保護狀態 | [手機](W12-import-mobile-change.webp) | [桌面](W12-import-desktop-change.webp) |
| [W13](W13.md) | 四頁顯示相同的短路原因 | [手機](W13-layout-mobile-change.webp) | [桌面](W13-layout-desktop-change.webp) |

[Q5 逐項測試全文](q5-test.txt) · [完整 npm test 輸出](npm-test.txt)
