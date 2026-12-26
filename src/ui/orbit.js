import {
  dailySky,
  phaseIndex,
  skyPosition,
  observingHour,
  twilight,
} from "../astronomy.js";
import {
  formatLocalTime,
  dateTimeFormatter,
  formatPercent,
  isValidTimeZone,
  PLACEHOLDER,
  roundHalfAwayFromZero,
} from "../format.js";
import { t } from "../i18n.js";
import { requireElement, setText } from "./dom.js";

/** @typedef {import("../types.js").Place} Place */
/** @typedef {import("../types.js").Forecast} Forecast */
/** @type {readonly import("../i18n.js").MessageKey[]} */
const PHASES = [
  "orbit.new",
  "orbit.crescent",
  "orbit.first",
  "orbit.waxing",
  "orbit.full",
  "orbit.waning",
  "orbit.last",
  "orbit.balsamic",
];

/** @param {number} degrees */
const graphY = (degrees) => 60 - degrees * 0.6;

/**
 * A half-disc bounded by an elliptical terminator. The lit side switches
 * from right to left after full Moon (conventional north-up illustration).
 * @param {number} phase
 * @param {number} illumination
 */
function litDisc(phase, illumination) {
  const right = phase < 180;
  const radius = Math.abs(1 - 2 * illumination) * 30;
  const sweep = right === illumination >= 0.5;
  return `M32 2A30 30 0 0 ${right ? 1 : 0} 32 62A${radius.toFixed(3)} 30 0 0 ${sweep ? 1 : 0} 32 2Z`;
}

export class Orbit {
  chart = requireElement("orbit-chart", SVGSVGElement);
  cursor = requireElement("orbit-cursor", HTMLElement);
  sunPath = requireElement("sun-path", SVGPathElement);
  moonPath = requireElement("moon-path", SVGPathElement);
  phase = requireElement("moon-phase", HTMLElement);
  fraction = requireElement("moon-lit", HTMLElement);
  face = requireElement("moon-face", SVGPathElement);
  rise = requireElement("moon-rise", HTMLElement);
  set = requireElement("moon-set", HTMLElement);
  sunrise = requireElement("orbit-sunrise", HTMLElement);
  sunset = requireElement("orbit-sunset", HTMLElement);
  start = requireElement("orbit-start", HTMLElement);
  middle = requireElement("orbit-middle", HTMLElement);
  altitude = requireElement("orbit-altitude", HTMLElement);
  observing = requireElement("observing-hour", HTMLElement);
  factors = requireElement("observing-factors", HTMLElement);
  minute = -1;
  /** @type {{place: Place, forecast: Forecast, day: ReturnType<typeof dailySky>} | null} */
  state = null;

  clear() {
    this.state = null;
    delete document.body.dataset.twilight;
    for (const node of [
      this.phase,
      this.fraction,
      this.rise,
      this.set,
      this.sunrise,
      this.sunset,
      this.observing,
    ]) {
      setText(node, PLACEHOLDER);
    }
    for (const node of [this.altitude, this.factors, this.start, this.middle]) {
      setText(node, "");
    }
    for (const path of [this.sunPath, this.moonPath, this.face]) {
      path.removeAttribute("d");
    }
    this.cursor.hidden = true;
    this.chart.setAttribute("aria-label", t("orbit.empty"));
  }

  /** @param {Place} place @param {Forecast} forecast */
  render(place, forecast) {
    const zone = forecast.timezone;
    if (!isValidTimeZone(zone)) {
      this.clear();
      return;
    }
    const now = Date.now();
    const day = dailySky(now, place, zone);
    this.state = { day, place, forecast };
    const today = forecast.daily.find((item) => item.date === day.today);
    setText(this.sunrise, formatLocalTime(today?.sunrise));
    setText(this.sunset, formatLocalTime(today?.sunset));
    setText(this.rise, day.rise ?? t("orbit.noRise"));
    setText(this.set, day.set ?? t("orbit.noSet"));
    setText(this.start, day.startLabel);
    setText(this.middle, day.midpoint);
    /** @param {"sun"|"moon"} key */
    const curve = (key) =>
      day.samples
        .map((point, i) => {
          const x = (i * 360) / (day.samples.length - 1);
          return `${i ? "L" : "M"}${x.toFixed(2)} ${graphY(point[key]).toFixed(2)}`;
        })
        .join(" ");
    this.sunPath.setAttribute("d", curve("sun"));
    this.moonPath.setAttribute("d", curve("moon"));
    this.minute = -1;
    this.update(now);
  }

  /** @param {number} now */
  update(now) {
    const minute = Math.floor(now / 60000);
    if (!this.state || minute === this.minute) return;
    const { place, forecast, day } = this.state;
    if (now < day.start || now >= day.end) {
      this.render(place, forecast);
      return;
    }
    this.minute = minute;
    const local = dateTimeFormatter("en-GB", {
      timeZone: forecast.timezone,
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
    }).format(now);
    const today = forecast.daily.find((entry) => entry.date === day.today);
    document.body.dataset.twilight = twilight(local, today);
    const { sun, moon, phase, illumination } = skyPosition(now, place);
    this.cursor.hidden = false;
    this.cursor.style.setProperty(
      "--elapsed",
      `${(100 * (now - day.start)) / (day.end - day.start)}%`,
    );
    this.cursor.style.setProperty("--sun-y", `${graphY(sun) / 1.2}%`);
    this.cursor.style.setProperty("--moon-y", `${graphY(moon) / 1.2}%`);
    setText(this.phase, t(PHASES[phaseIndex(phase)]));
    setText(
      this.fraction,
      t("orbit.lit", { fraction: formatPercent(illumination * 100) }),
    );
    this.face.setAttribute("d", litDisc(phase, illumination));
    const altitudes = t("orbit.altitude", {
      sun: roundHalfAwayFromZero(sun),
      moon: roundHalfAwayFromZero(moon),
    });
    setText(this.altitude, altitudes);
    this.chart.setAttribute("aria-label", t("orbit.path", { altitudes }));

    const { best, hasNight } = observingHour(
      now,
      place,
      forecast.timezone,
      forecast.hourly,
    );
    if (!best) {
      setText(this.observing, t(hasNight ? "orbit.missing" : "orbit.light"));
      setText(this.factors, "");
      return;
    }
    const label = t(
      best.time.startsWith(day.today) ? "daily.today" : "daily.tomorrow",
    );
    const when = best.current
      ? t("hourly.now")
      : label + " " + formatLocalTime(best.time);
    const quality =
      best.penalty > 75 || best.rain >= 50
        ? "orbit.poor"
        : best.penalty > 40
          ? "orbit.fair"
          : "orbit.best";
    setText(this.observing, t(quality, { when }));
    setText(
      this.factors,
      t("orbit.factors", {
        clouds: formatPercent(best.clouds),
        rain: formatPercent(best.rain),
        light: t(best.moonlight > 0.25 ? "orbit.glare" : "orbit.dim"),
      }),
    );
  }
}
