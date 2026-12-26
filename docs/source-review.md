# 資料與素材的商用前檢查

2026-12-26 盤點。各項許可需依營運地區、使用方式與實際方案確認。條款可能改變，簽約及上線前應重新確認並保存適用版本。

## 實際使用與優先行動

1. **Open-Meteo**：商用前取得適用的商用方案，核對預報及地名搜尋都涵蓋、額度與服務端金鑰處理。按來源顯示位置補齊署名及修改提示。
2. **timeanddate 食象、Launch Library 2**：目前並未找到明確涵蓋本專案「擷取、整理並在商業網站重發布」的授權。上線前取得書面確認，或改用授權清楚、獨立建立的來源。連結來源本身不等於取得內容重發布許可。
3. **IMO**：官方允許商用其年曆資料的短摘錄，但要求在資料出現處顯示指定來源與連結，相關時標明年版。核對目前僅顯示「IMO」及指向 PDF 是否符合，建議明確補充 `Source: International Meteor Organization (IMO) – www.imo.net`，連至 https://www.imo.net，並標明 2027 年版和自行計算的值。
4. **音樂、插畫**：保留各素材產生記錄與適用合約，確認 Sound 工具輸出的商用及網站公開播放權。其他無明確產生紀錄的圖片逐檔追溯。下文一般條款不足以確定個別 Sound 產品適用條款。

## 天氣、空品與地點

- **目前網站**：`src/config.js` 指向 Open-Meteo forecast 與 geocoding 的免費端點。`index.html` 頁尾有 Open-Meteo、CC BY 4.0、GeoNames 連結。1.6.0 之後新增的 `scripts/refresh-air.mjs` 由維護者使用固定城市座標呼叫免費空品端點。前端讀取同站快照，卡片附 Open-Meteo、CAMS 與授權連結，註明模型估計及取整處理。
- **已確認**：Open-Meteo 免費 API 限非商業。官方列廣告、訂閱、商業產品或推廣為商業用途。商業方案列含天氣、空品與地理編碼。使用量須按變數與時長計算，不一定一個 HTTP 請求等於一次計費呼叫。API 資料 CC BY 4.0 不等於免費 API 服務可商用。官方授權頁要求適當署名、授權連結、指出變更，並在展示 Open-Meteo 資料的地方附近放連結。現有頁尾是否符合各顯示位置及變更說明仍待審核。參考 https://open-meteo.com/en/terms 、https://open-meteo.com/en/pricing 、https://open-meteo.com/en/license 、https://creativecommons.org/licenses/by/4.0/ 。
- **空品條件**：官方空品文件要求清楚標示 CAMS ENSEMBLE 資料提供者與 Open-Meteo。商用 API key 與 customer- 端點亦見文件。商用前須按所選 model/domain 對照其 citation 和來源條款，並向供應商確認全球域的具體署名。不要直接沿用單一 Open-Meteo 頁尾推論充分。https://open-meteo.com/en/docs/air-quality-api
- **GeoNames**：其官方資料頁明示 CC BY、允許商用、需署名並連結或其他方式引用 GeoNames。Open-Meteo 地名服務也受其服務條件約束，不能套用 GeoNames 自己的服務配額至 Open-Meteo。現有頁尾已鏈向 GeoNames，仍應核對實際適用版本、資料修改說明及上游特殊來源。https://www.geonames.org/export 、https://open-meteo.com/en/docs/geocoding-api

## 奇聞與年曆

- **NASA RSS**：`scripts/refresh-sky.mjs` 擷取標題、日期、連結而非整篇文章。官方內容原則可用於事實呈現，需標明 NASA 並避免暗示背書，第三方版權素材不能因 NASA 展示就視為已獲轉授權。對 RSS 標題自動聚合及特定 APOD 的第三方權利，未見專門涵蓋本用法的明確授權，應向 NASA 詢問。不要直接採用新聞圖片。https://www.nasa.gov/feed/ 、https://www.nasa.gov/nasa-brand-center/images-and-media/
- **NOAA SWPC**：目前將行星 K 指數資料篩選並轉成事件，指向 NOAA 產品頁。NOAA NCCOS 官方頁說其網站公共資訊可複製散布，除另有註記。此聲明不是 SWPC 該 JSON 端點專屬授權。已找到的 NOAA 指南不足以確定該 feed 的商用、衍生和重發布條件。請向 SWPC 確認、保留來源、資料時間與預報／估計／實測區分，不暗示背書。https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json 、https://www.swpc.noaa.gov/products/planetary-k-index 、https://coastalscience.noaa.gov/website-disclaimer/
- **Launch Library 2**：擷取最近與未來發射的名稱、地點、窗口和狀態，再生成快照。官方頁說資料庫免費開放、無 key 每小時 15 次。免費公開並不證明商用重發布授權。官方頁未找到足以確認本用途的資料許可和署名細則，應向 The Space Devs 問明商用展示、持久快照、兩端點定時取得、修改與署名。保留書面回覆。https://thespacedevs.com/llapi 、https://ll.thespacedevs.com/2.3.0/
- **IMO 年曆**：官方允許商業服務使用發表的資料，包括流星雨年曆短摘錄，要求標明 IMO、連首頁、適當標明年份、不暗示背書、區別自算值並合理更新。整份或實質部分複製、完整資料集再發佈、照片文章則先詢問。https://www.imo.net/about/using-imo-data/ 、https://www.imo.net/files/data/calendar/cal2027.pdf
- **timeanddate**：`scripts/almanac.mjs` 手工整理食象時間與區域，來源註為 timeanddate。其網站政策對內容與資訊集合保留權利。取得資料與事實是否構成受保護重製需具體評估，不能只因連結就斷言獲授權。建議請該公司書面確認這些手工選錄的公開顯示或改用已確認權利的來源。API 條款與 FAQ 限制資料轉讓、向第三方提供資料庫或衍生物須詢問，但目前程式不是使用該 API，不應把 API 限制直接當作本案既定契約。https://www.timeanddate.com/information/copyright.html 、https://dev.timeanddate.com/terms 、https://dev.timeanddate.com/faq

## 圖片與音樂

- 專案 `docs/sky-and-sound.md` 記載三張天文臺／衛星／極光插畫以 OpenAI 圖像工具生成，五段聲音由 OpenAI Sound 生成並交叉淡化。文檔所述是來源證據，並非逐檔權利證明。檢查其餘網站圖示、分享圖、截圖及 README 長卷來源，保留生成紀錄、輸入、字型和第三方素材的授權。
- OpenAI 一般使用條款規定在 OpenAI 與使用者之間，依適用法律使用者擁有輸出，但輸出可能不唯一、使用者仍對內容負責，不能保證沒有第三方權利。依實際帳號、建立時產品、合約與外掛條款確認音樂能否商業公開播放及分發。不要將 ChatGPT 語音對話輸出的非商用限制直接套用到 Sound 音樂，亦不能因此推定 Sound 無限制。https://openai.com/policies/row-terms-of-use/ 、https://openai.com/policies/service-terms/ 、https://openai.com/policies/services-agreement/

## 發布紀錄

每項來源私下保存核對日期、條款版本、使用範圍、負責人、期限與往來證明。公開文件只記錄可公開的來源與限制。未能確認授權時，先停用受影響內容或改用已確認的來源。每次更換資料商、展示方式、收費模式或素材時重新核對。

正式金鑰只保存在伺服端。使用代理時僅允許必要的上游、欄位及參數，保留座標取到小數點後兩位的限制，避免把定位、收藏或原始請求寫入日誌。測試超額、逾時與上游錯誤時的顯示，確認錯誤訊息不含金鑰。
