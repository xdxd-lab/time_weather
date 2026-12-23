/**
 * User-facing strings (Traditional Chinese, Taiwan). Keeping every string in
 * one table makes copy review easy and leaves a single seam for adding more
 * languages later.
 */

const MESSAGES = Object.freeze({
  "clock.local": "現在時間",
  "clock.remote": "當地時間",
  "place.device": "目前位置",
  "place.defaultSuffix": "（預設）",
  "place.locating": "正在取得位置…",
  "favorites.label": "收藏城市",
  "favorites.add": "將{name}加入收藏",
  "favorites.remove": "將{name}移出收藏",
  "favorites.full": "最多可收藏 {limit} 個城市，請先移除一個再加入。",
  "favorites.error": "無法儲存收藏，請檢查瀏覽器的網站儲存權限與可用空間。",
  "status.locating": "正在取得目前位置…",
  "status.loading": "正在更新天氣…",
  "status.updated": "最後更新 {time}",
  "status.stale": "目前顯示 {time} 的資料",
  "status.expired": "預報已過期",
  "status.offline": "目前離線，恢復連線後會自動更新",
  "status.retry": "可點「更新天氣」重試",
  "status.waitingLocation": "暫時顯示{name}，等待定位",
  "geo.denied": "未允許定位，改為顯示{name}",
  "geo.previous": "定位失敗，顯示上次位置",
  "geo.insecure": "定位需 HTTPS，改顯示{name}",
  "geo.unavailable": "無法定位，改為顯示{name}",
  "geo.timeout": "定位逾時，改為顯示{name}",
  "geo.unsupported": "不支援定位，改為顯示{name}",
  "error.timeout": "天氣服務回應逾時，請稍後再試",
  "error.network": "無法連線到天氣服務，請檢查網路",
  "error.http": "天氣服務暫時無法使用（HTTP {status}）",
  "error.parse": "天氣資料格式異常，請稍後再試",
  "error.unknown": "發生未預期的錯誤，請稍後再試",
  "forecast.unavailable": "暫時沒有預報資料",
  "weather.unavailable": "無法取得天氣",
  "weather.loading": "讀取天氣中…",
  "weather.estimated": "{condition}（預報推估）",
  "forecast.loading": "載入中…",
  "weather.range": "最高 {max}・最低 {min}",
  "weather.windFrom": "{direction}風",
  "weather.precipitationChance": "降雨機率",
  "refresh.idle": "更新天氣",
  "refresh.busy": "更新中…",
  "search.searching": "搜尋中…",
  "search.alternative": "找不到「{query}」，按搜尋鍵或 Enter 改查「{name}」",
  "search.empty": "找不到「{query}」，試試其他寫法或英文名稱",
  "search.error": "搜尋失敗，請稍後再試",
  "search.count": "找到 {count} 個地點，請選擇",
  "search.keyboard": "。使用上下鍵選擇，按 Enter 確認。",
  "search.tooShort": "請至少輸入 {min} 個字",
  "hourly.now": "現在",
  "daily.today": "今天",
  "daily.tomorrow": "明天",
  "daily.minimum": "最低溫度",
  "daily.maximum": "最高溫度",
  "daily.condition": "天氣狀況",
  "daily.uv": "最高紫外線",
  "daily.sunrise": "日出",
  "daily.sunset": "日落",
  "uv.low": "低",
  "uv.moderate": "中",
  "uv.high": "高",
  "uv.veryHigh": "過量",
  "uv.extreme": "危險",
  "wmo.0": "晴朗",
  "wmo.1": "大致晴朗",
  "wmo.2": "局部多雲",
  "wmo.3": "陰天",
  "wmo.45": "有霧",
  "wmo.48": "霧凇",
  "wmo.51": "微毛毛雨",
  "wmo.53": "毛毛雨",
  "wmo.55": "較強毛毛雨",
  "wmo.56": "凍毛毛雨",
  "wmo.57": "強凍毛毛雨",
  "wmo.61": "小雨",
  "wmo.63": "中雨",
  "wmo.65": "大雨",
  "wmo.66": "凍雨",
  "wmo.67": "強凍雨",
  "wmo.71": "小雪",
  "wmo.73": "中雪",
  "wmo.75": "大雪",
  "wmo.77": "雪粒",
  "wmo.80": "陣雨",
  "wmo.81": "較強陣雨",
  "wmo.82": "猛烈陣雨",
  "wmo.85": "陣雪",
  "wmo.86": "強陣雪",
  "wmo.95": "雷雨",
  "wmo.96": "雷雨伴冰雹",
  "wmo.99": "強雷雨伴冰雹",
  "wmo.unknown": "天氣代碼 {code}",
  "compass.n": "北",
  "compass.ne": "東北",
  "compass.e": "東",
  "compass.se": "東南",
  "compass.s": "南",
  "compass.sw": "西南",
  "compass.w": "西",
  "compass.nw": "西北",
  "document.title": "{temperature} {condition}・{place} — 時間與天氣",
  "document.titleDefault": "時間與天氣 · Time Weather",
});

/** @typedef {keyof typeof MESSAGES} MessageKey */

/**
 * Looks up a message and fills `{name}` placeholders. Unknown placeholders
 * are left as-is so a missing parameter is visible instead of silent.
 * @param {MessageKey} key
 * @param {Record<string, string | number>} [params]
 * @returns {string}
 */
export function t(key, params) {
  const template = MESSAGES[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}
