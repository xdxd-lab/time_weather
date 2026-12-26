# 何妨吟嘯且徐行 · Time Weather

**在同一頁看城市的當地時間、天氣、日月運行與前後一天的天地奇聞。** 搜尋城市或使用裝置定位，打開瀏覽器就能用。

[開啟 Time Weather](https://xdxd-lab.github.io/time_weather/) · [開發指南](CONTRIBUTING.md) · [版本紀錄](CHANGELOG.md)

<p>
  <a href="docs/images/screenshot-desktop.png"><img src="docs/images/screenshot-desktop.png" width="81%" alt="桌面淺色畫面，顯示台北的時鐘、逐時與七日預報、天地奇聞和日月運行" /></a>
  <a href="docs/images/screenshot-mobile-dark.png"><img src="docs/images/screenshot-mobile-dark.png" width="16%" alt="手機深色畫面，顯示收藏城市、台北夜景、跨午夜逐時預報與月相" /></a>
</p>

畫面使用固定範例資料，點選圖片可查看原尺寸。

## 使用方式

- **查城市**：輸入中英文地名，點選結果，或用上下鍵選擇後按 Enter。時鐘顯示該地時間，異地時區另標出 UTC 偏移。
- **看預報**　左右滑動或按箭頭分頁。點選時段、拖曳氣溫曲線，或用方向鍵、Home 和 End 查看氣溫及降雨機率。展開 7 日預報的日期，能看到當天的天氣、最高紫外線指數及日出日落時間。
- **看空氣品質**　17 座城市提供美國 AQI、分級和 PM2.5 濃度。卡片會分開標示當地的模型有效時間和快照產生時間。使用裝置定位時，請改用城市搜尋查看空品。
- **看天空**　日月運行圖使用所選城市的時間。月相、月出與月落為本機估算。觀星時段依夜間雲量、降雨機率及月光比較，未計入山勢與光害。
- **讀天地奇聞**　切換天文奇景、氣象奇景或航太動態，點選時間軸讀摘要與原文。收錄範圍為過去及未來各 24 小時，請留意資料擷取時間與預報標示。新聞依發布時間收錄，發射延期或狀態不明時請[核對來源](docs/sky-and-sound.md#核對新聞與發射異動)。
- **調整背景和音景**　風形按鈕可開關場景動畫，系統要求減少動態時會自動停用。按音波圖示後選曲、播放或調整音量。頁面隱藏時播放會停止。詳見[天地奇聞與自然音景](docs/sky-and-sound.md)。
- **收藏城市**：選取搜尋結果後，按地名旁的星號，最多可收藏 10 個城市。從頁首切換城市，按亮起的星號即可移除收藏。
- **使用目前位置**：允許定位後可查看附近天氣。首次定位等待較久或未獲授權時會先顯示台北，仍可手動選城。改用目前位置會保留收藏。
- **切換單位**：選擇 °C 或 °F，風速與降水量的單位會一起切換。此瀏覽器會記住選擇。

## 本機開發

[![CI](https://github.com/xdxd-lab/time_weather/actions/workflows/ci.yml/badge.svg)](https://github.com/xdxd-lab/time_weather/actions/workflows/ci.yml)

使用 [`.nvmrc`](.nvmrc) 指定的 Node.js 24 LTS；最低需求為 Node.js 22.13。

```bash
git clone https://github.com/xdxd-lab/time_weather.git
cd time_weather
npm ci
npm run dev
```

開啟 <http://127.0.0.1:4173/time_weather/>。本機開發伺服器沿用 GitHub Pages 的子路徑，以便提早發現資產路徑錯誤。可用 `npm run dev -- --port 8080` 改埠。

本機伺服器也能重現深層網址的 404 頁面。請勿直接以 `file://` 開啟網頁，瀏覽器可能阻擋 ES modules。定位需要 HTTPS 或 localhost 等安全來源。

| 指令 | 用途 |
| --- | --- |
| `npm run dev:live` | 本機預覽時由伺服器讀取公開奇聞來源，只在記憶體快取。預設 `npm run dev` 使用專案內的奇聞快照 |
| `npm run refresh:air` | 以固定 17 城公開座標更新 `src/air-data.js`，驗證失敗時保留舊檔。發布前手動執行，重新載入頁面後生效 |
| `npm run refresh:sky` | 重新擷取公開來源，產生 `src/sky-data.js`。發布前須核對資料，不會自動部署 |
| `npm run refresh:sky:strict` | 發布前選用。四個端點均成功才替換奇聞快照 |
| `npm run check:air < _site/air-freshness.json` | 檢查選用 Pages 產物的空品時效。17 城當期任一指標缺值、使用備援、時間異常或超過 3 小時即失敗 |
| `npm run check:air -- --snapshot _site/air-snapshot.json < _site/air-freshness.json` | 同時核對空品標記、快照批次、內容摘要與 48 小時完整性。詳見[發布監控](docs/sky-pages.md#空品刷新與備援) |
| `npm run check:sky` | 離線檢查快照完整性與擷取時間，超過 12 小時或晚於現在即失敗 |
| `npm run check` | 一次跑完 lint、格式、型別和單元測試 |
| `npm run test:coverage` | 執行單元測試並檢查覆蓋率 |
| `npm run test:e2e` | 以 Playwright 驗證真實瀏覽器操作；初次執行前先用 `npx playwright install chromium` 安裝瀏覽器 |
| `npm run test:visual` | 本機比對四種版面的全頁截圖。執行環境、只擷取候選圖與更新基準見[本機視覺回歸](docs/verification.md#本機視覺回歸) |

測試範圍、效能量測方式和重現檢查表請見[驗證與效能量測](docs/verification.md)。

## 專案結構

| 路徑 | 責任 |
| --- | --- |
| [`index.html`](index.html)、[`404.html`](404.html)、[`assets/`](assets/) | 語意化頁面、CSP、樣式及網站圖示 |
| [`src/main.js`](src/main.js)、[`src/app.js`](src/app.js) | 啟動應用程式；協調地點、預報、單位與更新狀態 |
| [`src/api/`](src/api/)、[`src/geolocation.js`](src/geolocation.js) | 外部 API、請求中止、資料驗證與瀏覽器定位 |
| [`src/ui/`](src/ui/)、[`src/i18n.js`](src/i18n.js) | 畫面、搜尋互動、圖示與介面文字 |
| [`src/config.js`](src/config.js)、[`src/format.js`](src/format.js)、[`src/storage.js`](src/storage.js) | 集中設定、時間與數值格式、本機偏好 |
| [`tests/`](tests/)、[`e2e/`](e2e/)、[`.github/workflows/ci.yml`](.github/workflows/ci.yml) | 單元與 HTML 契約測試、瀏覽器測試、持續整合 |

選用的[奇聞更新與 Pages 部署範本](docs/sky-pages.md)包含整站打包、獨立時效檢查及回退步驟，目前未啟用。商用前請先核對[資料與素材來源](docs/source-review.md)。

網站可**直接以靜態檔案提供，瀏覽器無執行期套件依賴**。本機開發、驗證和選用的發布工具使用 Node.js 24。[架構與部署](docs/architecture.md) 說明資料流、隱私邊界、設定和部署。

## 資料與限制

- 天氣與預報由 [Open-Meteo](https://open-meteo.com/) 提供，依 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 標示來源。地名來自 [GeoNames](https://www.geonames.org/)。地名搜尋的中文資料可能混用簡繁字或缺漏；找不到時可試 `Taipei`、`Kaohsiung`、`Taichung` 等英文名稱。
- 空品來自 [Open-Meteo 與 CAMS 全球及歐洲 ENSEMBLE 模型](https://open-meteo.com/en/docs/air-quality-api)。美國 AQI 取整數，PM2.5 顯示至多一位小數。這是城市代表點的模型估計，可能與附近測站不同。瀏覽器只讀本站快照，空品服務不會收到訪客座標。
- [城市清單](src/air-cities.js)涵蓋台北、新北、桃園、新竹、台中、台南、高雄、花蓮、東京、大阪、首爾、新加坡、倫敦、紐約、洛杉磯、巴黎及雪梨。僅預設台北及符合清單 GeoNames ID 的搜尋結果可用。即使同名或相鄰也不會套用其他地點的數值。
- 更新器限制解壓後的回應為 64 KiB，若當期 17 城均無任何讀值則保留舊檔。更新器核對回應網址、城市順序、網格、單位及 UTC 當日零時起的 48 筆逐時資料，再以同目錄暫存檔原子替換。缺值顯示「—」，快照滿 24 小時或超出預報範圍即停顯數值。目前的分支發布使用已提交的快照，需手動更新。選用的 [Pages 範本](docs/sky-pages.md)會另行刷新空品，核准跨整點遇到缺值時可顯示同城同時段的完整備援與原始產生時間。主資料缺值仍會獨立告警。範本目前未啟用。
- 預報為數值天氣模式資料。在台灣，警特報與災害性天氣請以[中央氣象署](https://www.cwa.gov.tw/)發布為準。
- 不使用 Cookie、分析或追蹤程式。預報請求會傳送四捨五入後的座標給 Open-Meteo。資料如何流動及如何修改 API 設定，見[架構與部署](docs/architecture.md)。
- 此瀏覽器會保存手動選擇的城市、單位、收藏與背景動畫偏好。清除網站資料會移除這些紀錄。裝置定位與預設台北的座標和預報都不會寫入儲存空間。
- 頁面載入後，可先顯示上次手動選擇城市的預報（最多保留 6 小時）。同地點更新失敗時會標示資料時間，恢復連線後自動更新。首次開啟網頁仍需連線。
- 建議使用近期 Chrome、Edge、Firefox 或 Safari（含 iOS）。CI 的端對端測試使用 Chromium；其他瀏覽器與實體裝置仍需實測。
- 公開網站使用非商業 API。商業部署前請確認 [Open-Meteo 使用條款](https://open-meteo.com/en/terms)，並在伺服器端處理 API 金鑰，勿把金鑰放在前端。

## 參與開發

請先閱讀[參與開發指南](CONTRIBUTING.md)再提交 Issue 或 Pull Request。安全性問題請依[安全性政策](SECURITY.md)私下回報。

[回報錯誤或建議功能](https://github.com/xdxd-lab/time_weather/issues/new/choose)時請勿提供精確位置。

後續規劃包含英文介面、視覺回歸測試，以及離線殼層與快取策略評估。已完成的功能以[版本紀錄](CHANGELOG.md)為準。

## 授權

本專案尚未指定開放原始碼授權，程式碼權利保留。資料提供者的授權與標示要求獨立於本專案程式碼。

> 莫聽穿林打葉聲，何妨吟嘯且徐行。—— 蘇軾〈定風波〉

![仿宋代風俗畫的河岸市集長卷，描繪火山、雷雨、冰雹與龍捲風](docs/images/weather-scroll.webp)
