# 03 施工圖截圖冊

每張圖左半為實際操作的目標稿，右半為相同狀態的成品。手機單側 390 × 844，桌面單側 1440 × 900。並排後逐半讀回，與原始螢幕截圖比對完整 RGB 像素。手機由 Chromium 開啟行動與觸控模式，用點觸操作。桌面用滑鼠與鍵盤。

[成品 HTML](../../../../app/lighting-layout-v4.30-review-fixes.html) 的 SHA-256 為 `64525EC8E2411355FA79315C862532496265067A19F6449786E0DE5AC318F29F`。[圖檔、資料來源與雜湊清單](manifest.json)

兩間房都使用 WS-5003 C 型。房間 1 由客廳照明 d2 供應六盞燈；臥室由房間照明 d3 供應兩盞同名「主燈」，第二盞缺 B 端。兩分路皆 20 A。製作每組原圖前，從首次開啟畫面選取對應專案 JSON 再確認匯入；03 是從檔案選單實際另存、重新開啟的唯讀 HTML。

工作台的 IC 有獨立黑入端，保留一條由 N 接到黑入端的真線。兩房實際為 15／6 條，目標稿示意為 14／5 條。唯讀師傅檔依 D30 顯示下載時間及房間與分路，不提供編輯入口。01、02、12 的工作台頁首以修正稿 04 為準。

可從工作台「匯入專案資料」開啟本次原始案例。[白色 N](案例/two-20a-reference.json) ・ [黑色 N](案例/two-20a-black.json) ・ [保留 1／3 號](案例/two-20a-retained.json) ・ [A 接 N、B 接藍](案例/two-20a-reversed.json)

## 規格狀態

| 狀態 | 手機 | 桌面 |
| --- | --- | --- |
| 01-shell 工作台的施工圖入口 | [並排圖](mobile-01-shell.png) | [並排圖](desktop-01-shell.png) |
| 02-menu 檔案選單 | [並排圖](mobile-02-menu.png) | [並排圖](desktop-02-menu.png) |
| 03-handoff 開啟下載的師傅檔 | [並排圖](mobile-03-handoff.png) | [並排圖](desktop-03-handoff.png) |
| 04-room 房間 1 平面圖 | [並排圖](mobile-04-room.png) | [並排圖](desktop-04-room.png) |
| 05-lamp 燈具 2 接法 | [並排圖](mobile-05-lamp.png) | [並排圖](desktop-05-lamp.png) |
| 06-table 逐線起點與終點 | [並排圖](mobile-06-table.png) | [並排圖](desktop-06-table.png) |
| 07-lamps 燈具清單與驗收段數 | [並排圖](mobile-07-lamps.png) | [並排圖](desktop-07-lamps.png) |
| 08-bedroom 同名主燈與缺接端 | [並排圖](mobile-08-bedroom.png) | [並排圖](desktop-08-bedroom.png) |
| 09-branch 客廳照明分路 | [並排圖](mobile-09-branch.png) | [並排圖](desktop-09-branch.png) |
| 10-zoom 平面圖放大至 200% | [並排圖](mobile-10-zoom.png) | [並排圖](desktop-10-zoom.png) |
| 11-nblack 黑色 N 線 | [並排圖](mobile-11-nblack.png) | [並排圖](desktop-11-nblack.png) |
| 12-back 在燈具 2 開始返回 | [並排圖](mobile-12-back.png) | [並排圖](desktop-12-back.png) |
| 12-back-1-room 第一次返回房間 | [並排圖](mobile-12-back-1-room.png) | [並排圖](desktop-12-back-1-room.png) |
| 12-back-2-home 第二次返回施工圖首頁 | [並排圖](mobile-12-back-2-home.png) | [並排圖](desktop-12-back-2-home.png) |
| 12-back-3-shell 第三次返回原來工作台 | [並排圖](mobile-12-back-3-shell.png) | [並排圖](desktop-12-back-3-shell.png) |

## 補充操作

| 狀態 | 手機 | 桌面 |
| --- | --- | --- |
| filter-lamp 接線表只看燈具 2 | [並排圖](mobile-filter-lamp.png) | [並排圖](desktop-filter-lamp.png) |
| highlight-w6 從接線表標出燈 2 至燈 5 的黃線 | [並排圖](mobile-highlight-w6.png) | [並排圖](desktop-highlight-w6.png) |
| extra-black-table 黑色 N 的接線表 | [並排圖](mobile-extra-black-table.png) | [並排圖](desktop-extra-black-table.png) |
| extra-standalone-lamp5 師傅檔離線查看燈具 5 | [並排圖](mobile-extra-standalone-lamp5.png) | [並排圖](desktop-extra-standalone-lamp5.png) |
| extra-standalone-back 師傅檔首頁第一次返回的提示 | [並排圖](mobile-extra-standalone-back.png) | [並排圖](desktop-extra-standalone-back.png) |
| extra-pinch 雙指放大平面圖 | [並排圖](mobile-extra-pinch.png) | 手機手勢 |

## 相容性與四頁入口

下列為同檔實拍。目標稿沒有逐頁示意或倒接專案的對應畫面。若連至 8.15 的圖片，已將本次實拍與該圖逐像素核對。

| 操作 | 手機 | 桌面 |
| --- | --- | --- |
| 燈具布局 · 頁首 | [實拍](實拍/mobile-entry-layout.png) | [實拍](實拍/desktop-entry-layout.png) |
| 配電盤 · 頁首 | [實拍](實拍/mobile-entry-panel.png) | [實拍](實拍/desktop-entry-panel.png) |
| 接線圖 · 頁首 | [實拍](實拍/mobile-entry-simulator.png) | [實拍](實拍/desktop-entry-simulator.png) |
| 房間建模 · 頁首 | [實拍](實拍/mobile-entry-space.png) | [實拍](實拍/desktop-entry-space.png) |
| 刪除2號後的1與3號同名燈 · 燈卡 | [實拍](實拍/mobile-extra-retained-lamp.png) | [實拍](實拍/desktop-extra-retained-lamp.png) |
| 刪除2號後的1與3號同名燈 · 缺B端 | [實拍](實拍/mobile-extra-retained-missing.png) | [實拍](實拍/desktop-extra-retained-missing.png) |
| 刪除2號後的1與3號同名燈 · 平面圖 | [實拍](實拍/mobile-extra-retained-plan.png) | [實拍](實拍/desktop-extra-retained-plan.png) |
| 刪除2號後的1與3號同名燈 · 接線表 | [實拍](實拍/mobile-extra-retained-table.png) | [實拍](實拍/desktop-extra-retained-table.png) |
| A接N、B接藍的倒接案 · 燈卡 | [實拍](實拍/mobile-extra-reversed-lamp.png) | [實拍](實拍/desktop-extra-reversed-lamp.png) |
| A接N、B接藍的倒接案 · 缺B端 | [實拍](實拍/mobile-extra-reversed-missing.png) | [實拍](實拍/desktop-extra-reversed-missing.png) |
| A接N、B接藍的倒接案 · 平面圖 | [實拍](實拍/mobile-extra-reversed-plan.png) | [實拍](實拍/desktop-extra-reversed-plan.png) |
| A接N、B接藍的倒接案 · 接線表 | [實拍](實拍/mobile-extra-reversed-table.png) | [實拍](實拍/desktop-extra-reversed-table.png) |
| 由工作台進入施工圖首頁 | [實拍](實拍/mobile-home.png) | [實拍](實拍/desktop-home.png) |
| 燈具布局 · 檔案選單 | [實拍](實拍/mobile-menu-layout.png) | [實拍](實拍/desktop-menu-layout.png) |
| 配電盤 · 檔案選單 | [實拍](實拍/mobile-menu-panel.png) | [實拍](實拍/desktop-menu-panel.png) |
| 接線圖 · 檔案選單 | [實拍](實拍/mobile-menu-simulator.png) | [實拍](實拍/desktop-menu-simulator.png) |
| 房間建模 · 檔案選單 | [實拍](實拍/mobile-menu-space.png) | [實拍](實拍/desktop-menu-space.png) |
| 燈具布局 · 進入施工圖 | [實拍](實拍/mobile-opened-layout.png) | [實拍](實拍/desktop-opened-layout.png) |
| 配電盤 · 進入施工圖 | [實拍](實拍/mobile-opened-panel.png) | [實拍](實拍/desktop-opened-panel.png) |
| 接線圖 · 進入施工圖 | [實拍](實拍/mobile-opened-simulator.png) | [實拍](實拍/desktop-opened-simulator.png) |
| 房間建模 · 進入施工圖 | [實拍](實拍/mobile-opened-space.png) | [實拍](實拍/desktop-opened-space.png) |

部分圖的接線盒、控制器和線路數目隨實際專案而變。判讀燈具 5 時，其 A 端黃線由燈具 2 A 端接來；B 端與燈具 2 B 端同在 N 線。
