/**
 * Approximate solar and lunar positions for a level horizon at sea level.
 * Angles in degrees, east longitude positive. Low-order periodic terms from
 * Meeus, Astronomical Algorithms, ch. 47. Solar coordinates and thresholds:
 * https://aa.usno.navy.mil/faq/sun_approx
 * https://aa.usno.navy.mil/faq/RST_defs
 * This is a local observing guide, not a navigation ephemeris.
 */
import { dateTimeFormatter, localDateHour } from "./format.js";

/** @typedef {Pick<import("./types.js").Place, "latitude" | "longitude">} Observer */
const RAD = Math.PI / 180;
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const J2000 = Date.UTC(2000, 0, 1, 12);

/** @param {number} angle */
const sin = (angle) => Math.sin(angle * RAD);
/** @param {number} angle */
const cos = (angle) => Math.cos(angle * RAD);

/**
 * @param {number} ms UTC instant
 * @param {Observer} place
 */
export function skyPosition(ms, place) {
  const d = (ms - J2000) / DAY;
  const tilt = 23.4393 - 0.00000036 * d;
  const meridian = 280.46062 + 360.985647366 * d + place.longitude;
  const anomaly = 357.529 + 0.98560028 * d;
  const solar =
    280.459 + 0.98564736 * d + 1.915 * sin(anomaly) + 0.02 * sin(2 * anomaly);

  const elongation = 297.8502 + 12.19074912 * d;
  const m = 134.9634 + 13.06499295 * d;
  const f = 93.2721 + 13.22935024 * d;
  const e = 2 * elongation;
  const lunar =
    218.31645 +
    13.17639648 * d +
    6.289 * sin(m) +
    1.274 * sin(e - m) +
    0.658 * sin(e) +
    0.214 * sin(2 * m) -
    0.186 * sin(anomaly) -
    0.114 * sin(2 * f) +
    0.059 * sin(e - 2 * m) +
    0.057 * sin(e - anomaly - m) +
    0.053 * sin(e + m) +
    0.046 * sin(e - anomaly) -
    0.041 * sin(anomaly - m) -
    0.035 * sin(elongation) -
    0.031 * sin(anomaly + m) -
    0.015 * sin(2 * f - e);
  const latitude =
    5.128 * sin(f) +
    0.28 * sin(m + f) +
    0.277 * sin(m - f) +
    0.173 * sin(e - f) +
    0.055 * sin(e - m + f) +
    0.046 * sin(e - m - f) +
    0.033 * sin(e + f) +
    0.017 * sin(2 * m + f);

  // Rotate each ecliptic unit vector into the equatorial frame, then take
  // its dot product with the local zenith. No pole or hour-angle division.
  /** @param {number} lon @param {number} lat */
  function altitude(lon, lat) {
    const x = cos(lat) * cos(lon);
    const y = cos(lat) * sin(lon) * cos(tilt) - sin(lat) * sin(tilt);
    const z = cos(lat) * sin(lon) * sin(tilt) + sin(lat) * cos(tilt);
    const vertical =
      sin(place.latitude) * z +
      cos(place.latitude) * (x * cos(meridian) + y * sin(meridian));
    return Math.asin(Math.max(-1, Math.min(1, vertical))) / RAD;
  }
  const phase = (((lunar - solar) % 360) + 360) % 360;
  const distance = 385001 - 20905 * cos(m) - 3699 * cos(e - m) - 2956 * cos(e);
  const horizon = (Math.asin(6378 / distance) / RAD) * 0.7275 - 0.5666;
  return {
    sun: altitude(solar, 0),
    moon: altitude(lunar, latitude) - horizon,
    phase,
    illumination: (1 - cos(phase) * cos(latitude)) / 2,
  };
}

/**
 * Find the boundary by calendar date. A civil day can start at 01:00 and
 * may have 23, 24, 25 or even a non-integer number of hours.
 * @param {number} now
 * @param {string} zone Valid IANA time zone
 */
export function localDay(now, zone) {
  const today = localDateHour(now, zone).slice(0, 10);
  /** @param {boolean} after */
  function boundary(after) {
    let lo = Math.floor(now / MINUTE) - 36 * 60;
    let hi = lo + 72 * 60;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const date = localDateHour(mid * MINUTE, zone).slice(0, 10);
      if (date < today || (after && date === today)) lo = mid;
      else hi = mid;
    }
    return hi * MINUTE;
  }
  return { start: boundary(false), end: boundary(true), today };
}

/**
 * Sample the actual elapsed day, interpolating each horizon crossing.
 * A moonset can precede moonrise, and either or both can be absent.
 * @param {number} now
 * @param {Observer} place
 * @param {string} zone
 */
export function dailySky(now, place, zone) {
  const day = localDay(now, zone);
  const clock = dateTimeFormatter("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  });
  const count = Math.ceil((day.end - day.start) / (10 * MINUTE));
  const step = (day.end - day.start) / count;
  const samples = Array.from({ length: count + 1 }, (_, index) =>
    skyPosition(day.start + step * index, place),
  );
  let rise = null;
  let set = null;
  for (let i = 1; i <= count; i++) {
    const a = samples[i - 1].moon;
    const b = samples[i].moon;
    if (a < 0 === b < 0) continue;
    const when = day.start + step * (i - 1 + a / (a - b));
    const label = clock.format(Math.min(day.end - 1, when + MINUTE / 2));
    if (a < 0) rise ??= label;
    else set ??= label;
  }
  return {
    ...day,
    samples,
    rise,
    set,
    startLabel: clock.format(day.start),
    midpoint: clock.format((day.start + day.end) / 2),
  };
}

/**
 * Pick a dark forecast hour using cloud, precipitation and moonlight.
 * Scores are only a ranking heuristic, never probabilities. Match wall
 * hours to real instants, including fractional offsets and DST boundaries.
 * @param {number} now
 * @param {Observer} place
 * @param {string} zone
 * @param {import("./types.js").HourlySlot[]} slots
 */
export function observingHour(now, place, zone, slots) {
  const byHour = new Map(slots.map((slot) => [slot.time.slice(0, 13), slot]));
  const minutes = Number(
    dateTimeFormatter("en-GB", { timeZone: zone, minute: "2-digit" }).format(
      now,
    ),
  );
  const hourStart = (Math.floor(now / MINUTE) - minutes) * MINUTE;
  let best = null;
  let hasNight = false;
  for (let i = 0; i < 24; i++) {
    const instant = i === 0 ? now : hourStart + i * 60 * MINUTE;
    const position = skyPosition(instant, place);
    if (position.sun > -18) continue;
    hasNight = true;
    const slot = byHour.get(localDateHour(instant, zone));
    if (
      !slot ||
      slot.cloudCover === null ||
      slot.precipitationProbability === null
    ) {
      continue;
    }
    const clouds = slot.cloudCover;
    const rain = slot.precipitationProbability;
    const moonlight = position.illumination * Math.max(0, sin(position.moon));
    const penalty = clouds + rain * 0.5 + moonlight * 35;
    if (!best || penalty < best.penalty) {
      best = {
        time: slot.time,
        current: i === 0,
        clouds,
        rain,
        moonlight,
        penalty,
      };
    }
  }
  return { best, hasNight };
}

/** Both operands use the forecast city's wall time. Missing polar events
 * never produce a synthetic sunrise or sunset.
 * @param {string} local HH:mm
 * @param {import("./types.js").DailyForecast | undefined} today
 */
export function twilight(local, today) {
  if (!today?.sunrise || !today.sunset) return "";
  /** @param {string} time */
  const minutes = (time) =>
    Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const clock = minutes(local);
  const dawn = Math.abs(minutes(today.sunrise.slice(11)) - clock);
  const dusk = Math.abs(minutes(today.sunset.slice(11)) - clock);
  if (Math.min(dawn, dusk) <= 35) return dawn < dusk ? "dawn" : "dusk";
  return "";
}

/**
 * Even indices are the four principal phases. Give each a roughly one-day
 * label (±6° at the mean synodic rate), using crescent/gibbous in between.
 * @param {number} degrees Elongation in [0, 360).
 */
export function phaseIndex(degrees) {
  const quadrant = Math.floor(degrees / 90);
  const offset = degrees % 90;
  if (offset <= 6) return quadrant * 2;
  if (offset >= 84) return (quadrant * 2 + 2) % 8;
  return quadrant * 2 + 1;
}
