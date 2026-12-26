import { airCity, airHour, airLevel, airMaxAge, airReading } from "../air.js";
import { t } from "../i18n.js";
import { requireElement, setText } from "./dom.js";

/** @typedef {import("../types.js").Place} Place */
/** @typedef {import("../air.js").AirSnapshot} AirSnapshot */

export class AirCard {
  aqi = requireElement("air-aqi", HTMLElement);
  pm25 = requireElement("air-pm25", HTMLElement);
  level = requireElement("air-level", HTMLElement);
  status = requireElement("air-status", HTMLElement);
  time = requireElement("air-time", HTMLElement);
  updated = requireElement("air-updated", HTMLElement);
  cityName = requireElement("air-city", HTMLElement);
  /** @type {ReturnType<typeof airCity>} */
  city;
  /** @type {AirSnapshot | undefined} */
  data;
  nextUpdate = 0;
  renderedAt = 0;

  /** @param {Place|null} place */
  select(place) {
    this.city = place ? airCity(place) : undefined;
    setText(this.cityName, place?.name ?? "");
    if (!this.city) {
      this.paint({
        status: !place
          ? t("place.locating")
          : place.source === "device"
            ? t("air.device")
            : t("air.unsupported"),
      });
      return;
    }
    if (this.data) {
      this.render(Date.now());
      return;
    }
    this.paint({ status: t("air.loading") });
    // Resolve against the current selection even if it changed during import.
    void import("../air-data.js")
      .then(({ default: data }) => {
        if (!data) throw new Error("Missing air snapshot");
        this.data = data;
        if (this.city) this.render(Date.now());
      })
      .catch(() => {
        if (this.city) this.paint({ status: t("air.error") });
      });
  }

  /** @param {number} now */
  update(now) {
    if (
      this.city &&
      this.data &&
      (now >= this.nextUpdate || now < this.renderedAt)
    ) {
      this.render(now);
    }
  }

  /** @param {number} now */
  render(now) {
    if (!this.city || !this.data) return;
    const reading = airReading(this.data, this.city.id, now);
    this.renderedAt = now;
    this.nextUpdate =
      reading.time === undefined
        ? now + 60000
        : Math.min(reading.time + airHour, this.data.updated + airMaxAge);
    this.paint(reading);
  }

  /** @param {ReturnType<typeof airReading>} reading */
  paint(reading) {
    const { aqi, pm25, status, time, updated } = reading;
    setText(this.aqi, String(aqi ?? "—"));
    setText(this.pm25, String(pm25 ?? "—"));
    setText(this.level, typeof aqi === "number" ? airLevel(aqi) : "");
    this.level.classList.toggle(
      "air-elevated",
      typeof aqi === "number" && aqi > 100,
    );
    setText(this.status, status);
    const format = new Intl.DateTimeFormat("zh-TW", {
      timeZone: this.city?.timezone,
      year: time === undefined ? "numeric" : undefined,
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "shortOffset",
    });
    setText(
      this.time,
      time === undefined ? "" : t("air.time", { time: format.format(time) }),
    );
    setText(
      this.updated,
      updated === undefined
        ? ""
        : t("air.updated", { time: format.format(updated) }),
    );
  }
}
