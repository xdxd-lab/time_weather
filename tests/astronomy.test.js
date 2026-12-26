import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  dailySky,
  phaseIndex,
  localDay,
  observingHour,
  skyPosition,
  twilight,
} from "../src/astronomy.js";
import { buildForecastUrl, parseForecast } from "../src/api/forecast.js";
import { forecastResponse } from "./helpers/fixtures.js";

// Taipei Astronomical Museum, 2026 Astronomical Almanac, November lunar
// table. Event times are UTC+8. Illumination is tabulated at 12:00 UTC.
const taipei = { latitude: 25.09556, longitude: 121.51806 };
const zone = "Asia/Taipei";
const at = (day) => Date.parse(`2026-11-${day}T12:00Z`);
const toMinutes = (hhmm) => {
  const [hh, mm] = hhmm.split(":").map(Number);
  return hh * 60 + mm;
};

describe("Sun and Moon", () => {
  for (const [day, rise, set, fraction] of [
    [19, "13:16", "00:34", 0.7],
    [22, "14:59", "03:26", 0.94],
    [24, "16:31", "05:38", 1.0],
  ]) {
    it(`matches the Taipei almanac on Nov ${day}, including moonset before moonrise`, () => {
      const sky = dailySky(at(day), taipei, zone);
      assert.ok(Math.abs(toMinutes(sky.rise) - toMinutes(rise)) <= 5, sky.rise);
      assert.ok(Math.abs(toMinutes(sky.set) - toMinutes(set)) <= 5, sky.set);
      const { illumination } = skyPosition(at(day), taipei);
      assert.ok(
        Math.abs(illumination - fraction) < 0.015,
        String(illumination),
      );
    });
  }

  it("tracks all phases, including the wrap at new moon", () => {
    for (const [instant, expected] of [
      ["2026-11-09T07:02Z", 0],
      ["2026-11-17T11:48Z", 90],
      ["2026-11-24T14:53Z", 180],
    ]) {
      const { phase } = skyPosition(Date.parse(instant), taipei);
      assert.ok(Math.abs(((phase - expected + 540) % 360) - 180) < 1);
    }
  });

  it("covers actual short and long local days, independent of the device zone", () => {
    for (const [date, hours] of [
      ["2026-03-08", 23],
      ["2026-11-01", 25],
    ]) {
      const day = localDay(Date.parse(date + "T12:00Z"), "America/New_York");
      assert.equal(day.today, date);
      assert.equal(day.end - day.start, hours * 3600_000);
    }
    const kathmandu = localDay(
      Date.parse("2026-11-18T18:16Z"),
      "Asia/Kathmandu",
    );
    assert.equal(kathmandu.start, Date.parse("2026-11-18T18:15Z"));
  });

  it("does not invent a crossing at the pole", () => {
    const pole = { latitude: 90, longitude: 0 };
    const sky = dailySky(at(24), pole, "UTC");
    assert.equal(sky.rise, null);
    assert.equal(sky.set, null);
    assert.ok(sky.samples.every(({ moon }) => Number.isFinite(moon)));
  });
});

describe("stargazing", () => {
  it("uses forecast cloud cover and nighttime hours, with no extra request", () => {
    const url = buildForecastUrl({ ...taipei, units: "metric" });
    assert.match(url.searchParams.get("hourly"), /cloud_cover/);
    const data = forecastResponse();
    data.hourly.cloud_cover.fill(98);
    data.hourly.cloud_cover[11] = 0;
    data.hourly.cloud_cover[26] = 10;
    const { hourly } = parseForecast(data, "metric");
    const { best } = observingHour(
      Date.parse("2026-11-19T02:45Z"),
      taipei,
      zone,
      hourly,
    );
    assert.equal(best.time, "2026-11-20T02:00");
    assert.equal(best.clouds, 10);
    assert.equal(best.rain, 26);
    assert.equal(best.moonlight, 0);
  });

  it("keeps current and missing data distinct and handles polar daylight", () => {
    const data = forecastResponse();
    const slots = parseForecast(data, "metric").hourly.slice(10, 11);
    assert.equal(observingHour(at(19), taipei, zone, slots).best.current, true);
    delete data.hourly.cloud_cover;
    const missing = parseForecast(data, "metric").hourly;
    assert.equal(missing[0].cloudCover, null);
    assert.deepEqual(observingHour(at(19), taipei, zone, missing), {
      hasNight: true,
      best: null,
    });
    assert.deepEqual(
      observingHour(at(19), { latitude: -90, longitude: 0 }, "UTC", slots),
      { hasNight: false, best: null },
    );
  });
});

it("uses local sunrise and sunset inclusive of the 35-minute boundaries", () => {
  const day = parseForecast(forecastResponse(), "metric").daily[0];
  assert.equal(twilight("05:38", day), "dawn");
  assert.equal(twilight("06:48", day), "dawn");
  assert.equal(twilight("06:49", day), "");
  assert.equal(twilight("16:30", day), "dusk");
  assert.equal(twilight("17:41", day), "");
  assert.equal(twilight("17:05", { ...day, sunrise: null }), "");
  assert.equal(twilight("06:13", undefined), "");
});

it("distinguishes a gibbous moon from the brief first-quarter phase", () => {
  assert.deepEqual(
    [0, 45, 90, 110, 180, 225, 270, 315, 359].map(phaseIndex),
    [0, 1, 2, 3, 4, 5, 6, 7, 0],
  );
  assert.equal(
    phaseIndex(skyPosition(Date.parse("2026-11-19T02:45Z"), taipei).phase),
    3,
  );
});
