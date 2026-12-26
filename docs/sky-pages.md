# 選用的 Pages 奇聞與空品更新流程

目前 Pages 仍從 `main` 根目錄發布。[Sky Pages 範本](templates/sky-pages.yml) 在工作流程目錄外，合併本文件不會啟用排程，也不會修改 Pages 設定。啟用後改為發布整站 artifact，奇聞與空品只會更新在線上產物中。分支內的 `src/sky-data.js` 仍由[手動流程](sky-and-sound.md)維護。

## 啟用前與切換

1. 由維護者確認[資料來源、額度和素材權利](source-review.md)、Actions 用量、公開網址與聯絡人。記下目前 Pages 來源、最後正常的提交 SHA、線上快照擷取時間。先通過既有 CI 並保護 `main`。本範本獨立執行 `npm run check`，不等待其他 workflow 的瀏覽器測試。
2. 確認預設分支是 `main`，允許範本列出的 GitHub 官方 actions，在 Environments 將 `github-pages` 限制為受保護的 `main`。若要求人工核准，每小時的部署也會等待。先排除其他會寫入 Pages 的 workflow。
3. 在審查分支執行 `mkdir -p .github/workflows`，再執行 `cp docs/templates/sky-pages.yml .github/workflows/sky-pages.yml`。保留原範本，往後同步維護兩份。經授權後，在切換時段把 Settings → Pages → Build and deployment → Source 改為 **GitHub Actions**，隨即合併已審查的 PR。來源切換到首次成功部署前可能有空窗。詳見 [GitHub Pages 自訂工作流程](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。
4. 首次由 push 觸發，也可在 Actions → Sky Pages → Run workflow 選 `main`。確認 build、deploy、環境紀錄與最新 SHA。開啟 `https://xdxd-lab.github.io/time_weather/`，核對奇聞時間、語系、音景、圖示與分享圖。開啟不存在的多層路徑確認 HTTP 404、樣式、回首頁連結與兩頁 CSP，最後檢查下方時間標記。

## 產物與權限

- 僅接受本庫 `main` 的推送、手動與每小時第 17 分（UTC）的排程。並行控制會讓部署依序進行，待執行項目可能被更新的項目替換。上傳前及部署前各比對一次最新 `main` SHA。若等待核准或重試使產物超過 3 小時，部署也會中止，需重新執行完整流程。比對和發布並非原子操作，仍須核對最終的版本。
- build 僅讀取內容，checkout 不保存憑證。Node 24 依鎖檔安裝工具並停用套件安裝腳本。deploy 不簽出程式，只用 `contents: read` 查 SHA、`pages: write` 與 `id-token: write` 部署。兩者都不能推送。更新 action 時核對官方版本與完整提交 SHA。
- `npm run build:pages` 會連外取得四個奇聞端點及一次 17 城空品批次預報，僅在不存在的 `_site/` 產生整站。請用乾淨副本或先移走舊產物。輸出以 `index.html` 為根，不再包一層 `time_weather/`。新增靜態資產時同步維護 [檔案白名單](../scripts/build-pages.mjs)。只包含首頁、404、manifest、分享圖、必要的程式與素材、快照和時間標記。拒絕連結檔案，檢查路徑和 CSP。測試可用 `node --test tests/pages.test.js` 離線執行。
- 任一奇聞端點失敗、兩個發射端點任一沒有可解析任務、NOAA 無有效三小時資料列涵蓋快照產生時刻、來源連結或快照時間無效，都會阻止部署。NOAA 時段以 UTC 計算，起點包含在內，終點歸入下一期。地磁平靜仍可發布，僅有過去或未來的有效列則視為當期缺漏。站內資料模組只用固定程式碼解析序列化 JSON，來源文字不放進 shell、工作流程指令或 HTML。擷取成功不能保證上游內容即時或正確，年度天象資料仍須人工維護。

## 空品刷新與備援

首次成功部署並確認兩份公開標記及空品 JSON 後，可另將 [發布監控範本](templates/air-monitor.yml) 複製至 `.github/workflows/air-monitor.yml`，經審查後啟用。檔名沿用 air-monitor。它在每小時第 47 分（UTC）分步檢查空品和奇聞，亦可手動執行，不依賴建置或部署成功。空品失敗仍檢查奇聞，取消時不續跑。訂閱這個工作流程的失敗通知。回到分支部署前，請在 Actions 停用此監控。兩份範本都受 GitHub 排程延遲與停用影響，建議另設外部監看。

每次建置都用固定清單重新取得空品。請先確認 [API 條款、模型署名與用量](source-review.md)，免費端點限非商業用途。啟用範本前，仍要在分支手動執行 `npm run refresh:air` 並審查、提交快照。

- 成功時只在產物寫入新的 `src/air-data.js`、可供下次建置讀取的 `air-snapshot.json` 和獨立標記 `air-freshness.json`。標記的 `updated` 是空品快照原始產生時間（UTC 毫秒）。奇聞的 `freshness.json` 不代表空品狀態。
- 空品 API 與已發布快照均以串流讀取，解壓後最多 64 KiB，超限即中止。若當下 UTC 整點的 17 城 AQI 和 PM2.5 全部缺失，即使其他時段有值也視為擷取失敗。任一城市的任一指標整條 48 小時序列都缺值時，仍依原驗證規則拒收。
- 通過驗證的新資料若當期 17 城兩項指標齊全，`source` 為 `fresh`。若當期僅部分缺值則保留可用數值，標為 `partial` 並告警。零值屬有效數值。兩者均附 `complete`，從快照產生當日 UTC 零時起的 48 個字元逐時表示全城兩項指標是否齊全（`1` 齊全、`0` 有缺）。監控同時核對產生當時與檢查當時的時段，跨日仍會偵測新缺口。舊版標記缺少此欄會告警，請先發布新版產物再切換監控。
- 空品端點失敗時，比較分支快照（`local`）和同站上次發布的 JSON（`previous`），先排除結構無效或時間在未來的資料，再以同一檢查時刻計算當期可顯示的指標數（17 城各兩項，共 34 項，零值計入，滿 24 小時一律計為零）。優先選可顯示項目較多者，同數時取較新者，同時取分支版。兩份都沒有可顯示的數值時仍保留較新的有效快照供介面標示缺值或過期。同一城市同一小時的兩項數值不跨批次拼接。只接受固定網址，不追蹤轉址或執行遠端模組。首次部署、站點改址或快取延遲時，可能僅有分支備援可用。重包裝不重設時效。滿 24 小時卡片停顯數值並標示過期，兩份都無法驗證則顯示空品無法讀取（`unavailable`，`updated` 為 `null`）。
- 新版 `fresh` 和 `partial` 標記還包含 `sha256`。建置與發布後監控都會將健康標記與 `air-snapshot.json` 配對。驗證 17 城時間軸與讀值後，以固定欄位及城市順序將有效資料（含選用的 `backups`）序列化，重算 SHA-256 和 48 個時段的完整性，並核對原始 `updated`。即使批次時間相同，數值不同也會告警。這只檢查兩份 JSON 的一致性，無法證明上游資料正確或兩檔未被同時替換。監控不下載線上的 JavaScript，模組與 JSON 一致性由離線產物測試核對。
- 舊版僅有 `updated`、`source`、`complete` 的健康標記仍可單獨檢查，但配對檢查會因缺少摘要失敗。先發布含摘要的產物，再更新發布監控範本。舊監控會拒絕新增欄位，切換時可能短暫告警。
- 空品擷取失敗、部分缺值或標記與快照不一致時 build 記錄警告，獨立的 `air-monitor` 工作會失敗並使 workflow 呈紅色。deploy 只依賴 build，可照常發布天氣與奇聞。先查 deploy 結果再決定是否重試。磁碟寫入、整站驗證或奇聞建置失敗仍會阻止整站部署。
- 在獨立監看主機分開執行下方空品指令和下一節的奇聞指令，分別接到告警。空品使用備援會立即告警。遺失、格式錯誤、未來時間或超過 3 小時也會失敗，可發現排程未觸發。維護者檢查服務配額及來源後，從最新 main 重跑。若回到分支部署，停用兩個產物監看並恢復手動維護。

```bash
# 在專案根目錄以獨立 Bash 腳本執行
set -euo pipefail
snapshot=$(mktemp)
trap 'rm -f "$snapshot"' EXIT
curl --fail --silent --show-error --location --max-redirs 0 --max-time 15 --max-filesize 65536 \
  https://xdxd-lab.github.io/time_weather/air-snapshot.json -o "$snapshot"
curl --fail --silent --show-error --location --max-redirs 0 --max-time 15 --max-filesize 1024 \
  https://xdxd-lab.github.io/time_weather/air-freshness.json | node scripts/check-freshness.mjs --air --snapshot "$snapshot"
```

本機已有產物時，在專案根目錄執行 `npm run check:air -- --snapshot _site/air-snapshot.json < _site/air-freshness.json`。若失敗，單獨跑 `npm run check:air < _site/air-freshness.json`。只有配對檢查失敗時，先核對 JSON 是否存在、大小是否超過 64 KiB、標記是否含摘要、兩檔的 `updated` 和 48 小時完整性。線上切版或 CDN 快取可能短暫混用新舊檔案，請重新取得兩檔再查。持續不一致時核對同次建置的產物，不要單獨修改公開標記。

### 核准跨整點時

假設建置時是 UTC 23:59，17 城都有資料，隔日 00:00 的台北 PM2.5 卻是空值。核准在 00:01 才完成時，卡片會尋找 **00:00 的台北完整數值**，不沿用 23:00，不以其他城市補值。即使備援可用，主快照的 `complete[24]` 仍為 `0`，發布後檢查仍會告警。

- 建置涵蓋當下至後四個 UTC 整點，包含三小時核准上限和最多十五分鐘部署可能碰到的五個時段。有缺口或主快照將在這段期間到期時，才會為成功擷取的快照另讀分支與上次發布的 JSON（同站請求上限五秒）。讀取失敗不阻止發布。
- `air-snapshot.json` 與 `src/air-data.js` 內的 `backups` 最多 85 筆。每個城市、有效小時只保留一組可用的 AQI 和 PM2.5，取原始產生時間最新的完整一對。上次產物的備援可以續用，仍保留原始時間。主資料齊全且未過期時優先使用。主資料缺任一項時，若有完整備援，兩項一起換並顯示備援提示及其產生時間。沒有可用備援時仍顯示主資料中可用的項目。各批資料各自滿 24 小時即失效，即使在整點之間也會重新判斷。已開啟的分頁只會在已載入的資料內切換，請重新整理以取得新部署。
- 建置檢查通過且部署成功後，唯讀的 `published-air` 會比較公開標記原始檔與此次建置的 SHA-256，再以當時 UTC 小時執行配對檢查。第一次失敗後等 10 秒重抓，再失敗等 30 秒做最後一次檢查。若持續失敗，先分辨新時段缺值、已超過三小時、CDN 仍提供完整舊版或混版。比對同次建置的 `sha256sum _site/air-freshness.json` 與下載的公開標記，再依上方指令檢查兩份 JSON。若建置時已告警，由 `air-monitor` 負責，略過這次額外檢查。兩者都不會阻止或回滾部署。第 47 分的獨立監控仍負責後續缺值與排程失效。
- 舊版配對檢查沒有把備援納入摘要，可能在切換期間告警。請一併更新監控用的程式碼。可在本機執行 `node --test tests/pages-air.test.js tests/pages.test.js`，另以 `npm run test:e2e -- e2e/air.spec.js` 檢查卡片時效。

## 奇聞失敗監控與獨立檢查

建置失敗時不呼叫 deploy，線上保留上一版。失敗步驟會留下錯誤註記與執行摘要。摘要不保證送達通知，取消、逾時或未觸發也可能沒有摘要。請讓排程負責人（最後修改 cron 的人）在 GitHub 通知設定啟用 Actions 失敗通知，安排第二位維護者定期檢查最近成功時間與連續失敗。排程可能延遲或略過，公開庫連續 60 天沒有活動會自動停用排程，必要時從 Actions 重新啟用。參閱 [GitHub 排程限制與通知](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)。

切換後，從獨立於 GitHub Actions 的監看主機執行以下指令，將非零退出碼接到既有告警管道。本專案沒有設定外部排程或收件人。

```bash
set -o pipefail
curl --fail --silent --show-error --location --max-redirs 0 --max-time 15 --max-filesize 1024 \
  https://xdxd-lab.github.io/time_weather/freshness.json | node scripts/check-freshness.mjs
```

也可用 `npm run check:freshness < _site/freshness.json` 離線檢查。標記只有 UTC 毫秒 `updated`，代表擷取時間。工具只解析 JSON，拒絕缺漏、額外欄位、未來時間與超過 3 小時的標記，為排程延誤留出緩衝。此門檻比手動快照的 12 小時更早告警。請校準監看主機時鐘，留意 CDN 快取。現有分支部署沒有此標記。

## 停用、排障與回退

- 若連續兩次失敗或外部檢查告警，先核對 Actions 最近成功時間、失敗的來源名稱、服務配額、環境核准和線上內容。排除後從最新 `main` 手動執行一次。若只需暫停定時刷新，透過 PR 移除啟用檔的 `schedule`，保留推送和手動觸發。
- 若部署已送出後失敗或中斷，先確認 Pages 實際生效版本。平台端結果無法由建置程式保證。需要緊急凍結時，在 Actions 停用 Sky Pages，核對並處理仍在執行或等待核准的工作。停用後不會自動恢復分支發布。
- 回到已知正常的版本時，用審查過的 revert 修復 `main`，確認分支快照可用，必要時依手動流程刷新並審查。移除啟用檔，將 Pages Source 改回 **Deploy from a branch → main → /(root)**。確認分支部署成功並重做首頁與深層 404 驗收，停用對時間標記的檢查。分支快照可能早於上一個 artifact，故回退時務必記錄差異。
