import { airCities } from "./air-cities.js";
import { roundHalfAwayFromZero } from "./format.js";
import { t } from "./i18n.js";

export const airHour = 3600000;
export const airMaxAge = 24 * airHour;
/** @typedef {import("./types.js").Place} Place */
/** @typedef {{aqi: (number|null)[], pm25: (number|null)[]}} AirSeries */
/** @typedef {{id:string, time:number, updated:number, aqi:number, pm25:number}} AirBackup */
/** @typedef {{start:number, updated:number, cities:Record<string,AirSeries>, backups?:AirBackup[]}} AirSnapshot */

/** @param {Pick<Place,"source"|"id">} place */
export function airCity(place) {
  const id =
    place.source === "default" && place.id === "default-taipei"
      ? "geo-1668341"
      : place.source === "search"
        ? place.id
        : null;
  return airCities.find((city) => city.id === id);
}

/** @param {number} index */
export function airLevel(index) {
  if (index <= 50) return t("air.good");
  if (index <= 100) return t("air.moderate");
  if (index <= 150) return t("air.sensitive");
  if (index <= 200) return t("air.unhealthy");
  if (index <= 300) return t("air.veryUnhealthy");
  return t("air.hazardous");
}

/** @param {number|null} value */
function valid(value) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 10000
  );
}

/** @param {AirSnapshot} data @param {string} id @param {number} now */
export function airReading(data, id, now) {
  const series = data?.cities?.[id];
  if (
    !series ||
    !Number.isSafeInteger(data.start) ||
    data.start % airHour !== 0 ||
    !Number.isSafeInteger(data.updated) ||
    data.updated <= 0 ||
    data.updated > now ||
    !Array.isArray(series.aqi) ||
    !Array.isArray(series.pm25) ||
    series.aqi.length !== 48 ||
    series.pm25.length !== 48
  ) {
    return { status: t("air.error") };
  }
  const slot = Math.floor((now - data.start) / airHour);
  const time = data.start + slot * airHour;
  const expired = now - data.updated >= airMaxAge || slot < 0 || slot >= 48;
  const a = series.aqi[slot];
  const p = series.pm25[slot];
  // A pair must come from one run for this exact city and UTC hour.
  if (expired || !valid(a) || !valid(p)) {
    const backup = data.backups?.find(
      (entry) => entry.id === id && entry.time === time,
    );
    if (
      backup &&
      Number.isSafeInteger(backup.updated) &&
      backup.updated > 0 &&
      backup.updated <= now &&
      now - backup.updated < airMaxAge &&
      valid(backup.aqi) &&
      valid(backup.pm25)
    ) {
      return {
        aqi: roundHalfAwayFromZero(backup.aqi),
        pm25: roundHalfAwayFromZero(backup.pm25, 1),
        updated: backup.updated,
        time,
        status: t("air.backup"),
      };
    }
  }
  if (expired) {
    return { status: t("air.expired"), updated: data.updated };
  }
  const aqi = a !== null && valid(a) ? roundHalfAwayFromZero(a) : null;
  const pm25 = p !== null && valid(p) ? roundHalfAwayFromZero(p, 1) : null;
  return {
    aqi,
    pm25,
    updated: data.updated,
    time,
    status:
      aqi === null && pm25 === null
        ? t("air.missing")
        : aqi === null
          ? t("air.noIndex")
          : pm25 === null
            ? t("air.noParticles")
            : "",
  };
}
