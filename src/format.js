/**
 * Pure formatting helpers. Nothing here touches the DOM, so every function is
 * unit-tested in Node.
 */

import { t } from "./i18n.js";

/** @typedef {import("./types.js").UnitSystem} UnitSystem */
/** @typedef {import("./i18n.js").MessageKey} MessageKey */

/** Shown wherever a value is missing. */
export const PLACEHOLDER = "--";

const UNIT_LABELS = Object.freeze({
  metric: Object.freeze({ temperature: "°C", wind: "km/h", rain: "mm" }),
  imperial: Object.freeze({ temperature: "°F", wind: "mph", rain: "in" }),
});

/**
 * @param {number | null | undefined} value
 * @returns {value is number}
 */
function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Rounds half away from zero to `digits` decimals, as people (and weather
 * services) expect: 2.5 → 3 and −2.5 → −3, where Math.round gives −2. Shifting
 * by decimal exponent instead of multiplying avoids binary artefacts, so 1.005
 * rounds to 1.01 and 0.15 to 0.2. Never returns −0.
 * @param {number} value
 * @param {number} [digits]
 */
export function roundHalfAwayFromZero(value, digits = 0) {
  const magnitude = Math.abs(value);
  // Exponent shifting needs plain decimal notation; values that print in
  // exponent form (below 1e-6 or above 1e21) have no such artefacts anyway.
  const rounded = String(magnitude).includes("e")
    ? Math.round(magnitude * 10 ** digits) / 10 ** digits
    : Number(`${Math.round(Number(`${magnitude}e${digits}`))}e-${digits}`);
  return Math.sign(value) * rounded || 0;
}

/** @param {number} value */
function roundInteger(value) {
  return roundHalfAwayFromZero(value);
}

/**
 * "23°" (compact) or "23°C" (with unit).
 * @param {number | null | undefined} value
 * @param {{ units?: UnitSystem, withUnit?: boolean }} [options]
 */
export function formatTemperature(value, options = {}) {
  const { units = "metric", withUnit = false } = options;
  const suffix = withUnit ? UNIT_LABELS[units].temperature : "°";
  return isNumber(value) ? `${roundInteger(value)}${suffix}` : PLACEHOLDER;
}

/**
 * @param {number | null | undefined} value
 * @param {UnitSystem} units
 */
export function formatWindSpeed(value, units) {
  return isNumber(value)
    ? `${roundInteger(value)} ${UNIT_LABELS[units].wind}`
    : PLACEHOLDER;
}

/**
 * Metric precipitation keeps one decimal (0.4 mm); imperial keeps two
 * (0.02 in), because an inch is 25× larger.
 * @param {number | null | undefined} value
 * @param {UnitSystem} units
 */
export function formatPrecipitation(value, units) {
  if (!isNumber(value)) return PLACEHOLDER;
  const digits = units === "imperial" ? 2 : 1;
  // Precipitation cannot be negative; clamp model noise so "-0.0" never shows.
  const amount = roundHalfAwayFromZero(Math.max(value, 0), digits);
  return `${amount.toFixed(digits)} ${UNIT_LABELS[units].rain}`;
}

/**
 * Humidity and precipitation chance, clamped to 0–100%.
 * @param {number | null | undefined} value
 */
export function formatPercent(value) {
  if (!isNumber(value)) return PLACEHOLDER;
  return `${roundInteger(Math.min(Math.max(value, 0), 100))}%`;
}

/** @param {number | null | undefined} value Pressure in hPa. */
export function formatPressure(value) {
  return isNumber(value) ? `${roundInteger(value)} hPa` : PLACEHOLDER;
}

/** @type {ReadonlyArray<MessageKey>} */
const COMPASS_POINTS = Object.freeze([
  "compass.n",
  "compass.ne",
  "compass.e",
  "compass.se",
  "compass.s",
  "compass.sw",
  "compass.w",
  "compass.nw",
]);

/**
 * Converts degrees to one of eight compass points (0° and 360° are north).
 * @param {number} degrees
 */
export function compassPoint(degrees) {
  const normalized = ((degrees % 360) + 360) % 360;
  return t(COMPASS_POINTS[Math.round(normalized / 45) % 8]);
}

/**
 * "12 km/h 東北風": speed plus the direction the wind blows from.
 * @param {number | null | undefined} speed
 * @param {number | null | undefined} direction Degrees.
 * @param {UnitSystem} units
 */
export function formatWind(speed, direction, units) {
  const speedText = formatWindSpeed(speed, units);
  if (!isNumber(direction) || !isNumber(speed) || speed < 1) return speedText;
  const directionText = t("weather.windFrom", {
    direction: compassPoint(direction),
  });
  return `${speedText} ${directionText}`;
}

/** @type {ReadonlyArray<readonly [number, MessageKey]>} */
const UV_LEVELS = [
  [2, "uv.low"],
  [5, "uv.moderate"],
  [7, "uv.high"],
  [10, "uv.veryHigh"],
];

/**
 * Exposure categories as used by the WHO and Taiwan's Ministry of
 * Environment: 0–2 low, 3–5 moderate, 6–7 high, 8–10 very high, 11+ extreme.
 * @param {number | null | undefined} value
 */
export function formatUvIndex(value) {
  if (!isNumber(value)) return PLACEHOLDER;
  const index = roundInteger(value);
  const level = UV_LEVELS.find(([max]) => index <= max)?.[1] ?? "uv.extreme";
  return `${index}（${t(level)}）`;
}

/**
 * Extracts "HH:MM" from a local "YYYY-MM-DDTHH:MM" timestamp. The API already
 * returns times in the location's own time zone, so no conversion is needed.
 * @param {string | null | undefined} localDateTime
 */
export function formatLocalTime(localDateTime) {
  if (typeof localDateTime !== "string") return PLACEHOLDER;
  const match = /T(\d{2}:\d{2})/.exec(localDateTime);
  return match ? match[1] : PLACEHOLDER;
}

/**
 * Parses "YYYY-MM-DD" as a UTC midnight timestamp (calendar arithmetic only).
 * @param {string} date
 * @returns {number} NaN for invalid input.
 */
function calendarDay(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

const DAY_MS = 86_400_000;

/**
 * Whole days from `fromDate` to `toDate` (both "YYYY-MM-DD").
 * @param {string} fromDate
 * @param {string} toDate
 */
export function daysBetween(fromDate, toDate) {
  return Math.round((calendarDay(toDate) - calendarDay(fromDate)) / DAY_MS);
}

// Search can visit arbitrarily many zones over a long session. A small FIFO
// cache bounds retained Intl objects without evicting normal recent use.
const MAX_FORMAT_CACHE_SIZE = 64;

/**
 * @template T
 * @param {Map<string, T>} cache
 * @param {string} key
 * @param {T} value
 */
function remember(cache, key, value) {
  if (cache.size >= MAX_FORMAT_CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

/** @type {Map<string, Intl.DateTimeFormat>} */
const formatterCache = new Map();

/**
 * Intl formatters are relatively expensive to create, and the clock formats
 * every second, so cache them by locale + options.
 * @param {string} locale
 * @param {Intl.DateTimeFormatOptions} options
 */
export function dateTimeFormatter(locale, options) {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    remember(formatterCache, key, formatter);
  }
  return formatter;
}

/** @type {Intl.DateTimeFormatOptions} */
const WEEKDAY_OPTIONS = { weekday: "short", timeZone: "UTC" };

/**
 * Labels for a day in the daily forecast: "今天", "明天", otherwise the short
 * weekday ("週六"), plus a numeric month/day ("11/21").
 * @param {string} date "YYYY-MM-DD" in the location's time zone.
 * @param {string} today "YYYY-MM-DD" in the location's time zone.
 * @param {string} locale
 * @returns {{ name: string, date: string }}
 */
export function formatDayLabel(date, today, locale) {
  const timestamp = calendarDay(date);
  if (Number.isNaN(timestamp)) return { name: PLACEHOLDER, date: "" };
  const utc = new Date(timestamp);
  const monthDay = `${utc.getUTCMonth() + 1}/${utc.getUTCDate()}`;
  const offset = Math.round((timestamp - calendarDay(today)) / DAY_MS);
  if (offset === 0) return { name: t("daily.today"), date: monthDay };
  if (offset === 1) return { name: t("daily.tomorrow"), date: monthDay };
  const weekday = dateTimeFormatter(locale, WEEKDAY_OPTIONS).format(utc);
  return { name: weekday, date: monthDay };
}

/** @type {Map<string, string | null>} */
const resolvedZones = new Map();

/**
 * Resolve both sides of a zone comparison with the same ICU data. Different
 * cities sharing today's UTC offset need not share a time zone.
 * @param {string} timeZone
 */
export function resolveTimeZone(timeZone) {
  let zone = resolvedZones.get(timeZone);
  if (zone === undefined) {
    try {
      zone = new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions()
        .timeZone;
    } catch {
      zone = null;
    }
    remember(resolvedZones, timeZone, zone);
  }
  return zone;
}

/**
 * Whether the runtime's Intl implementation knows an IANA time zone.
 * @param {string | null | undefined} timeZone
 * @returns {timeZone is string}
 */
export function isValidTimeZone(timeZone) {
  return typeof timeZone === "string" && resolveTimeZone(timeZone) !== null;
}

/** The device's IANA time zone, e.g. "Asia/Taipei". */
export function deviceTimeZone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * "UTC+8", "UTC+5:30", "UTC−3" (with a real minus sign), "UTC".
 * @param {number} offsetSeconds
 */
export function formatUtcOffset(offsetSeconds) {
  if (!Number.isFinite(offsetSeconds) || offsetSeconds === 0) return "UTC";
  const sign = offsetSeconds > 0 ? "+" : "−";
  const totalMinutes = Math.round(Math.abs(offsetSeconds) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const minuteText = minutes ? `:${String(minutes).padStart(2, "0")}` : "";
  return `UTC${sign}${hours}${minuteText}`;
}

/**
 * The visible clock generally keeps one locale and zone. Keep its formatter
 * pair ready so each second need not rebuild options and JSON cache keys.
 * @type {{ locale: string, timeZone?: string, time: Intl.DateTimeFormat, date: Intl.DateTimeFormat } | undefined}
 */
let clockFormats;

/**
 * Time and long date for the clock, in the given (valid) time zone.
 * @param {Date} now
 * @param {string} locale
 * @param {string} [timeZone] Defaults to the device's time zone.
 * @returns {{ time: string, date: string }}
 */
export function formatClock(now, locale, timeZone) {
  if (clockFormats?.locale !== locale || clockFormats.timeZone !== timeZone) {
    const zone = isValidTimeZone(timeZone) ? { timeZone } : {};
    clockFormats = {
      locale,
      timeZone,
      time: dateTimeFormatter(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
        ...zone,
      }),
      date: dateTimeFormatter(locale, {
        year: "numeric",
        month: "long",
        day: "numeric",
        weekday: "long",
        ...zone,
      }),
    };
  }
  return {
    time: clockFormats.time.format(now),
    date: clockFormats.date.format(now),
  };
}

/**
 * Wall-clock "HH:MM" on this device, for "last updated" messages.
 * @param {Date | number} moment
 * @param {string} locale
 */
export function formatDeviceTime(moment, locale) {
  return dateTimeFormatter(locale, {
    timeZone: deviceTimeZone(),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(moment);
}

/**
 * "12/7 21:05" on this device, for data from an earlier day.
 * @param {Date | number} moment
 * @param {string} locale
 */
export function formatDeviceDateTime(moment, locale) {
  return dateTimeFormatter(locale, {
    timeZone: deviceTimeZone(),
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(moment);
}

/** @type {Intl.DateTimeFormatOptions} */
const LOCAL_HOUR_PARTS = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
};

/**
 * The wall-clock hour in a time zone as "YYYY-MM-DDTHH", the same shape as
 * the API's local timestamps. Follows DST, unlike a fixed UTC offset.
 * @param {number} nowMs
 * @param {string} timeZone A valid IANA zone.
 */
export function localDateHour(nowMs, timeZone) {
  const parts = Object.fromEntries(
    dateTimeFormatter("en-US", { ...LOCAL_HOUR_PARTS, timeZone })
      .formatToParts(nowMs)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}`;
}

/**
 * The current UTC offset of a time zone, e.g. "UTC+9" or "UTC−3:30". Unlike
 * a fixed offset from the API, this follows daylight-saving changes.
 * @param {Date} date
 * @param {string} timeZone
 * @returns {string | null} null if the runtime cannot resolve the zone.
 */
export function formatZoneOffset(date, timeZone) {
  try {
    const parts = dateTimeFormatter("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(date);
    const name = parts.find((part) => part.type === "timeZoneName")?.value;
    // "GMT", "GMT+9", "GMT-3:30"; some ICU versions write UTC as "GMT+0".
    const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name ?? "");
    if (!match) return null;
    const [, sign, hours = "0", minutes = "0"] = match;
    const seconds = (Number(hours) * 60 + Number(minutes)) * 60;
    return formatUtcOffset(sign === "-" ? -seconds : seconds);
  } catch {
    return null;
  }
}
