/**
 * WMO weather interpretation codes (WW) as returned by Open-Meteo, mapped to
 * a label (text lives in i18n.js), an icon kind and a background "sky" theme.
 * @see https://open-meteo.com/en/docs (section "WMO Weather interpretation codes")
 */

import { t } from "./i18n.js";

/** @typedef {import("./i18n.js").MessageKey} MessageKey */

/**
 * Icon drawn for a condition. "clear" and "partly-cloudy" have night variants.
 * @typedef {"clear" | "partly-cloudy" | "cloudy" | "fog" | "drizzle" | "rain"
 *   | "sleet" | "snow" | "thunderstorm"} IconKind
 */

/**
 * Background theme for a condition.
 * @typedef {"clear" | "cloudy" | "fog" | "rain" | "snow" | "storm"} SkyKind
 */

/**
 * @typedef {object} WeatherDescription
 * @property {number} code
 * @property {string} label
 * @property {IconKind} icon
 * @property {SkyKind} sky
 */

/** @type {Readonly<Record<number, readonly [MessageKey, IconKind, SkyKind]>>} */
const WMO_CODES = Object.freeze({
  0: ["wmo.0", "clear", "clear"],
  1: ["wmo.1", "clear", "clear"],
  2: ["wmo.2", "partly-cloudy", "cloudy"],
  3: ["wmo.3", "cloudy", "cloudy"],
  45: ["wmo.45", "fog", "fog"],
  48: ["wmo.48", "fog", "fog"],
  51: ["wmo.51", "drizzle", "rain"],
  53: ["wmo.53", "drizzle", "rain"],
  55: ["wmo.55", "drizzle", "rain"],
  56: ["wmo.56", "sleet", "rain"],
  57: ["wmo.57", "sleet", "rain"],
  61: ["wmo.61", "rain", "rain"],
  63: ["wmo.63", "rain", "rain"],
  65: ["wmo.65", "rain", "rain"],
  66: ["wmo.66", "sleet", "rain"],
  67: ["wmo.67", "sleet", "rain"],
  71: ["wmo.71", "snow", "snow"],
  73: ["wmo.73", "snow", "snow"],
  75: ["wmo.75", "snow", "snow"],
  77: ["wmo.77", "snow", "snow"],
  80: ["wmo.80", "rain", "rain"],
  81: ["wmo.81", "rain", "rain"],
  82: ["wmo.82", "rain", "storm"],
  85: ["wmo.85", "snow", "snow"],
  86: ["wmo.86", "snow", "snow"],
  95: ["wmo.95", "thunderstorm", "storm"],
  96: ["wmo.96", "thunderstorm", "storm"],
  99: ["wmo.99", "thunderstorm", "storm"],
});

/** Every code this module knows (integer keys enumerate in ascending order). */
export const KNOWN_WEATHER_CODES = Object.freeze(
  Object.keys(WMO_CODES).map(Number),
);

/**
 * Describes a WMO weather code. Unknown codes degrade gracefully instead of
 * throwing, because the API may add codes in the future.
 * @param {number} code
 * @returns {WeatherDescription}
 */
export function describeWeather(code) {
  const entry = WMO_CODES[code];
  if (!entry) {
    return {
      code,
      label: t("wmo.unknown", { code }),
      icon: "cloudy",
      sky: "cloudy",
    };
  }
  const [key, icon, sky] = entry;
  return { code, label: t(key), icon, sky };
}
