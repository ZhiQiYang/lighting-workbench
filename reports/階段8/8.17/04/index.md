# 04 頁首、復原與房間管理截圖冊

每張圖左半為實際操作的目標稿，右半為相同狀態的成品。手機單側 390 × 844，桌面單側 1440 × 900。並排後逐半讀回，與原始螢幕截圖比對完整 RGB 像素。手機由 Chromium 開啟行動與觸控模式，用點觸操作。桌面用滑鼠與鍵盤。

[成品 HTML](../../../../app/lighting-layout-v4.30-review-fixes.html) 的 SHA-256 為 `64525EC8E2411355FA79315C862532496265067A19F6449786E0DE5AC318F29F`。[圖檔、資料來源與雜湊清單](manifest.json)

房管與排燈採實際首次開啟的示範案，房間 1 有六盞、臥室有四盞；空白案從首次選擇進入。11、12 開啟已保存的三燈房間，保留固定號碼 1、3、5，再從房間管理實際切至「房間照明」。操作紀錄、跨頁復原與重新整理使用兩房 v6 存檔，實際在布局、接線圖及配電盤編輯。這些畫面的房名、燈數、分路及歷程沿用各該情境的資料。

02 的兩張重新整理前後對照沿用狀態 16 的配電盤頁首目標，右半為拔線後兩個不同時間點的成品；02「已復原」左半沿用目標 02 的操作紀錄範例。08 桌面沿用左側工具列的現場設定，手機為「更多」。15、16 的頁首以本稿為準，接線圖與配電盤本體分別以修正稿 01、02 為準。

手機 06、11 的目標提示在圖面上緣。成品在這兩個視角將提示放到圖面下方、縮放與段位列上方，讓接線盒、IC 和燈名可見；12 定位後的提示位在圖面上緣。02 的成品在配電盤頁打開真實三筆編輯紀錄。可另參照 [R10 提示遮到設備的原審查](../../../審查-8.2-8.10.md)。

可重現案例與操作見[頁首與跨頁復原](../../../../tests/verify-header.js)、[房間管理](../../../../tests/verify-review-room-journey.js)、[排燈與建模](../../../../tests/verify-review-arrange-journey.js)。

## 規格狀態

| 狀態 | 手機 | 桌面 |
| --- | --- | --- |
| 01-home 燈具布局首頁 | [並排圖](mobile-01-home.png) | [並排圖](desktop-01-home.png) |
| 02-history 三頁編輯後打開操作紀錄 | [並排圖](mobile-02-history.png) | [並排圖](desktop-02-history.png) |
| 03-rooms 示範專案的房間清單 | [並排圖](mobile-03-rooms.png) | [並排圖](desktop-03-rooms.png) |
| 04-newroom 新增房間 2 後命名 | [並排圖](mobile-04-newroom.png) | [並排圖](desktop-04-newroom.png) |
| 05-delete 刪除四盞燈的臥室前確認 | [並排圖](mobile-05-delete.png) | [並排圖](desktop-05-delete.png) |
| 06-deleted 刪除後可復原 | [並排圖](mobile-06-deleted.png) | [並排圖](desktop-06-deleted.png) |
| 07-welcome 無存檔的首次開啟畫面 | [並排圖](mobile-07-welcome.png) | [並排圖](desktop-07-welcome.png) |
| 08-more 布局工具與現場設定 | [並排圖](mobile-08-more.png) | [並排圖](desktop-08-more.png) |
| 09-arrange 同時草擬尺寸與燈位 | [並排圖](mobile-09-arrange.png) | [並排圖](desktop-09-arrange.png) |
| 10-applied 一起套用後查看全圖 | [並排圖](mobile-10-applied.png) | [並排圖](desktop-10-applied.png) |
| 11-notice 三盞燈從房間管理改分路 | [並排圖](mobile-11-notice.png) | [並排圖](desktop-11-notice.png) |
| 12-located 定位所有變更的三盞燈 | [並排圖](mobile-12-located.png) | [並排圖](desktop-12-located.png) |
| 13-space 房間建模工具列 | [並排圖](mobile-13-space.png) | [並排圖](desktop-13-space.png) |
| 14-spacedisp 建模的顯示選項 | [並排圖](mobile-14-spacedisp.png) | [並排圖](desktop-14-spacedisp.png) |
| 15-wiring 接線圖頁首 | [並排圖](mobile-15-wiring.png) | [並排圖](desktop-15-wiring.png) |
| 16-panel 配電盤頁首 | [並排圖](mobile-16-panel.png) | [並排圖](desktop-16-panel.png) |
| 17-file 共用檔案選單 | [並排圖](mobile-17-file.png) | [並排圖](desktop-17-file.png) |

## 補充操作

| 狀態 | 手機 | 桌面 |
| --- | --- | --- |
| 09-keep 保留房間尺寸，只排燈 | [並排圖](mobile-09-keep.png) | [並排圖](desktop-09-keep.png) |
| 13-help 房間建模操作說明 | [並排圖](mobile-13-help.png) | [並排圖](desktop-13-help.png) |
| 07-empty 首次選擇空白案後的排燈入口 | [並排圖](mobile-07-empty.png) | [並排圖](desktop-07-empty.png) |
| 07-demo 首次選擇示範後的兩房專案 | [並排圖](mobile-07-demo.png) | [並排圖](desktop-07-demo.png) |
| 02-redo 已復原的三筆紀錄 | [並排圖](mobile-02-redo.png) | [並排圖](desktop-02-redo.png) |
| 02-switch-before 拔線後切配電盤，復原可用 | [並排圖](mobile-02-switch-before.png) | [並排圖](desktop-02-switch-before.png) |
| 02-switch-after 重新整理後，復原仍可用 | [並排圖](mobile-02-switch-after.png) | [並排圖](desktop-02-switch-after.png) |
| 02-undo-toast 實際復原後的跨頁提示 | [並排圖](mobile-02-undo-toast.png) | [並排圖](desktop-02-undo-toast.png) |
