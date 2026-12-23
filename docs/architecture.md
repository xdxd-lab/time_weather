# 架構與部署

[返回 README](../README.md) · [驗證與效能量測](verification.md)

## 資料怎麼流動

頁面載入 `src/main.js`，再由 `App` 建立控制器，綁定介面事件、啟動時鐘與預報更新。搜尋、定位和刷新只改變 App 所持有的應用程式狀態；畫面由 `WeatherView` 渲染，搜尋元件只管理自己的輸入、清單與焦點。

```mermaid
flowchart LR
  HTML["index.html"] --> Main["src/main.js"]
  Main --> App["src/app.js"]
  App --> View["src/ui/view.js"]
  App --> Search["src/ui/search.js"]
  Search -->|"選擇地點"| App
  App --> Geo["src/geolocation.js"]
  App --> Storage["src/storage.js"]
  App --> Forecast["src/api/forecast.js"]
  Search -->|"使用 App 注入的查詢"| Geocoding["src/api/geocoding.js"]
  Forecast --> HTTP["src/api/http.js"]
  Geocoding --> HTTP
  HTTP --> OpenMeteo["Open-Meteo"]
```

| 邊界 | 要保護的行為 |
| --- | --- |
| 外部資料進 App | 請求逾時、可中止；驗證 JSON 形狀後才轉成預報或地點資料。請求取消不應顯示為網路錯誤。網路錯誤與 HTTP 502／503／504 以退避重試一次；逾時與 4xx 不重試。 |
| 非同步工作交錯 | 開始新的預報請求會取消上一個，回應抵達後還會核對請求身分。定位等待時選了城市，舊定位結果不得覆蓋新選擇。首次開啟時若權限未授予且 1.5 秒內沒有位置，先暫時顯示預設地點但不取消定位；位置晚到時切換並捨棄預設地點進行中的請求。 |
| 資料過期或請求失敗 | 同地點刷新失敗保留最後一筆成功預報，並顯示更新時間；切換地點先清空舊資料，避免地名與天氣錯配。切換單位失敗時，單位按鈕退回畫面資料的單位。自動刷新失敗後依 1、2、4… 分鐘退避（上限為刷新間隔）。 |
| 當地時間 | API 以地點時區回傳當地時間。逐時預報按地點的時間字串篩選，不把不帶偏移的時間字串當成使用者裝置時區。時鐘另以 `Intl` 格式化，遠端時區的 UTC 偏移每分鐘重算以跟上夏令時間。當地整點一過，逐時與每日資料往前移；「現在」改用該小時的預報並標示「預報推估」，沒有預報值的欄位顯示「--」，同時排一次背景更新。 |
| 輸出與儲存 | API 文字以安全 DOM API 寫入。瀏覽器只記住單位、手動選擇的搜尋地點、收藏的搜尋結果與單一城市最近一次預報。讀回時重新驗證並略過過舊的預報。裝置定位與預設地點都不寫入。 |

## 收藏城市

搜尋結果與收藏列的按鈕共用 `App.selectCity`。切換時記住城市，透過 `showPlace` 取消舊定位與預報、清除舊數值或顯示相符的快取，並將焦點移到地名。單純編輯收藏不會切換地點或發出天氣請求。

`time-weather:favorites:v1` 與偏好和快取分開。陣列依加入順序保留最多 10 個搜尋地點，包含地名、城市座標及時區等欄位。讀回時用 `sanitizePlace` 逐筆驗證，依 `id` 去重。寫入前重讀清單，只加入或移除指定城市。其他分頁透過 `storage` 事件重新讀取清單。

選城、切換單位與增刪收藏都在事件處理期間同步寫入 `localStorage`，避免重新載入或關頁時遺失排隊中的寫入。偏好在寫入前重讀，只合併這次更動的欄位。收藏寫入時在記憶體保留這次變動的前後清單。下一個收藏儲存事件若顯示另一頁從同一份舊清單改了不同城市，且儲存內容仍符合事件，便把本頁被覆蓋的操作合併回去。清除資料或針對同一城市的後續變動不會觸發補寫。跨分頁的讀取與寫入並非單一原子操作，無法保證多頁同時連續改寫或關頁前來不及處理事件的情況。

## 設定在哪裡

[`src/config.js`](../src/config.js) 集中管理 API 主機、逾時、定位快取、刷新門檻、預報長度、搜尋限制及預設地點。畫面文字在 [`src/i18n.js`](../src/i18n.js)，天氣分類在 [`src/weather-codes.js`](../src/weather-codes.js)。

更換 API 位址時，要一併更新 [`index.html`](../index.html) 的 CSP `connect-src` 並執行 [HTML 契約測試](../tests/markup.test.js)。預報傳出的座標會四捨五入，搜尋會傳送使用者輸入的查詢文字。不要將裝置座標、個人位置資料或金鑰寫入日誌、測試追蹤或任何持久儲存。

商業部署需另確認 [Open-Meteo 使用條款](https://open-meteo.com/en/terms)。需要 API 金鑰時，讓服務端代理加上金鑰，把前端端點及 CSP 改指代理，保留 Open-Meteo／GeoNames 的來源標示。不把金鑰加到任何瀏覽器可讀的檔案。

## 靜態部署

GitHub Pages 提供 `main` 根目錄的靜態檔案，`.nojekyll` 讓檔案按原樣發佈。沒有打包或轉譯步驟，所以 [`index.html`](../index.html) 以 `modulepreload` 列出 `src/main.js` 引用的全部模組，讓瀏覽器並行下載，而不是每層 import 等一次往返；新增或移除模組時要同步更新，[HTML 契約測試](../tests/markup.test.js)會檢查兩者一致。保持 `/time_weather/` 子路徑相容，不在頁面用從網域根目錄開始的內部資產 URL。網站必須透過 HTTPS 或受支援的本機安全來源才能測試地理定位。

若部署到可以控制 HTTP 標頭的靜態主機，可用標頭設定 CSP 和頁面框架限制，並按主機政策加入 HSTS 與 `X-Content-Type-Options: nosniff`。確認所設標頭不會改變本機允許的對外連線或使原生 ES modules 載入失敗。
