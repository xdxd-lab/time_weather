# Time Weather 代理指南

開發環境見 [README](README.md#本機開發)，提交與審查流程見 [CONTRIBUTING](CONTRIBUTING.md)。設計取捨與測試方法分別見[架構與部署](docs/architecture.md)及[驗證與效能量測](docs/verification.md)。

## 驗證與提交

- 依 `.nvmrc` 使用 Node.js 24，執行 `npm ci` 安裝鎖定的開發工具。
- 執行 `npm run check`。覆蓋率要另跑 `npm run test:coverage`，瀏覽器互動要另跑 `npm run test:e2e`。
- 首次跑 e2e 前用 `npx playwright install chromium` 準備瀏覽器。每次執行前先確認 4173 埠空閒，因為 `playwright.config.js` 在本機啟用 `reuseExistingServer`，可能測到另一版網站。
- e2e 用固定資料攔截 API 請求。測試定位詢問遲遲未回應時，可沿用 `e2e/app.spec.js` 的 `ignorePermissionPrompt` 與 `answerPosition`。
- 每個 commit 都要能獨立通過驗證。回歸測試與它依賴的修正一起提交。

## 畫面與載入

- 首頁資產使用相對路徑。GitHub Pages 會在任意深度的網址送出 `404.html`，因此此頁的資產與首頁連結例外使用 `/time_weather/` 開頭的路徑，並保持無腳本。
- 新增或移除 `src/main.js` 直接或間接匯入的模組時，同步更新 `index.html` 的 `modulepreload`，由 `tests/markup.test.js` 核對。
- 不放寬 CSP，不加入行內腳本、樣式區塊或 `style` 屬性。動態樣式依 `src/ui/view.js` 的做法，用 `element.style.setProperty` 設定 CSS 變數。外部文字用 `textContent`。
- 動態介面文字放在 `src/i18n.js`。備援原因獨立成行，保留狀態列的 `white-space: pre-line` 與地區列的最小行高，避免更新時推動下方內容。
- 天氣數值用 `src/format.js` 的 `roundHalfAwayFromZero` 捨入，取整數時 2.5 取 3，−2.5 取 −3。
- 主卡、逐時第一格與趨勢圖起點共用 `current`，降雨機率取自逐時資料。午夜標示依預報地當地時間判斷。保持趨勢時間列的預留高度。
- 逐時捲動按鈕用 `aria-disabled` 保留鍵盤焦點，事件處理器須略過停用的操作。搜尋框清空或關閉時移除結果提示的關聯。
- 公開網址、分享圖或部署子路徑變動時，核對首頁的 canonical、Open Graph、404 連結與 `tests/markup.test.js`。

## 地點與隱私

- 在 `src/app.js` 切換地點時，地名與數值要一起換。可立即顯示符合該地點與單位的有效快取，否則用 `renderPending` 清掉舊值。
- 換地點時遞增 `selection`，讓遲到的定位結果失效。取消舊預報後仍要比對 `this.request`，避免舊回應改寫畫面或載入狀態。
- 等待定位時只允許刷新暫時顯示的預設台北。保留定位請求，若使用者已手動選城，以手動選擇為準。
- 只有 `source === "search"` 的地點與預報可寫入儲存。裝置位置與預設台北一律不存，手動搜尋選取的台北仍屬搜尋結果。
- 送出預報請求前用 `src/api/forecast.js` 的 `roundCoordinate` 將座標取到小數點後兩位。保留頁尾 Open-Meteo（CC BY 4.0）與 GeoNames 標示。
