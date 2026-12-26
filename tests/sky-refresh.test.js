import { it } from "node:test";
import assert from "node:assert/strict";
import { almanac } from "../scripts/almanac.mjs";
import {
  snapshot,
  parseKp,
  checkSnapshot,
  feeds,
  refresh,
} from "../scripts/refresh-sky.mjs";
it("keeps valid feeds when other providers fail and stops before publishing when all fail", () => {
  assert.throws(() => snapshot({}, 0), /No valid sky feeds/);
  const weather = [
    {
      time_tag: "2026-12-25T03:00:00",
      observed: "estimated",
      kp: 4.67,
      noaa_scale: "G1",
    },
  ];
  const partial = snapshot({ weather }, Date.parse("2026-12-25T05:00Z"));
  assert.deepEqual(partial.incomplete, ["recent", "launches", "nasa"]);
  assert.equal(partial.events[0].kind, "estimated");
  assert.equal(parseKp([{ ...weather[0], noaa_scale: null }]).length, 0);
});
it("retains predicted maxima independently of publication timestamps", () => {
  assert.ok(almanac.length >= 9);
  for (const entry of almanac) {
    assert.ok(Number.isFinite(entry.time) && entry.end >= entry.time);
    assert.match(entry.url, /^https:\/\/www\.(imo\.net|timeanddate\.com)\//u);
  }
});

it("checks retrieval time offline, including the exact 12-hour boundary", () => {
  const now = Date.parse("2026-12-26T12:00Z");
  const limit = now - 12 * 3600000;
  const data = { updated: limit, incomplete: [], events: almanac };
  checkSnapshot(data, now);
  checkSnapshot({ ...data, updated: now }, now);
  assert.throws(
    () => checkSnapshot({ ...data, updated: limit - 1 }, now),
    /older than 12 hours/,
  );
  assert.throws(
    () => checkSnapshot({ ...data, updated: now + 1 }, now),
    /future/,
  );
  assert.throws(
    () => checkSnapshot({ ...data, incomplete: ["recent"] }, now),
    /Missing sources: recent/,
  );
  for (const invalid of [
    null,
    { ...data, updated: NaN },
    { ...data, updated: "today" },
    { ...data, incomplete: null },
    { ...data, events: null },
  ]) {
    assert.throws(() => checkSnapshot(invalid, now), /Invalid sky snapshot/);
  }
});

function fixture(url) {
  if (url === feeds.nasa) {
    return "<item><title>News</title><link>https://www.nasa.gov/story/</link><pubDate>2026-12-25T03:00Z</pubDate></item>";
  }
  if (url === feeds.weather) {
    return [{ time_tag: "2026-12-25T03:00:00", observed: "estimated", kp: 1 }];
  }
  return { results: [] };
}

it("rejects any missing endpoint before saving, while manual refresh still accepts partial data", async (ctx) => {
  ctx.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-25T04:00Z"),
  });
  ctx.mock.method(console, "warn", () => {});
  ctx.mock.method(console, "info", () => {});
  const saved = [];
  const save = (data) => saved.push(data);
  for (const [key, missing] of Object.entries(feeds)) {
    const load = (url) => {
      if (url === missing) throw new Error("offline");
      return fixture(url);
    };
    await assert.rejects(
      refresh({ strict: true, load, save }),
      new RegExp("Missing sources: " + key, "u"),
    );
  }
  const invalid = (url) => (url === feeds.nasa ? "" : fixture(url));
  await assert.rejects(
    refresh({ strict: true, load: invalid, save }),
    /Missing sources: nasa/,
  );
  await assert.rejects(
    refresh({ strict: true, load: () => null, save }),
    /No valid sky feeds/,
  );
  assert.equal(saved.length, 0);
  await refresh({ load: invalid, save });
  await refresh({ strict: true, load: fixture, save });
  assert.deepEqual(
    saved.map((data) => data.incomplete),
    [["nasa"], []],
  );
});

it("requires a current NOAA interval even when quiet and rejects a gap between valid rows", async (ctx) => {
  const start = Date.parse("2026-12-25T03:00Z");
  const end = start + 3 * 3600000;
  const quiet = fixture(feeds.weather)[0];
  assert.deepEqual(parseKp([quiet], start), []);
  assert.deepEqual(parseKp([quiet], end - 1), []);
  assert.throws(() => parseKp([quiet], start - 1), /NOAA/);
  const gap = [
    { ...quiet, kp: 6 },
    { ...quiet, time_tag: "2026-12-25T06:00:00", observed: "unknown" },
    { ...quiet, time_tag: "2026-12-25T09:00:00", observed: "predicted" },
  ];
  assert.throws(() => parseKp(gap, end), /NOAA/);
  ctx.mock.timers.enable({ apis: ["Date"], now: end });
  ctx.mock.method(console, "warn", () => {});
  ctx.mock.method(console, "info", () => {});
  const saved = [];
  const options = {
    load: (url) => (url === feeds.weather ? gap : fixture(url)),
    save: (data) => saved.push(data),
  };
  await assert.rejects(
    refresh({ ...options, strict: true }),
    /Missing sources: weather/,
  );
  assert.equal(saved.length, 0);
  await refresh(options);
  assert.deepEqual(saved[0].incomplete, ["weather"]);
  assert.ok(!saved[0].events.some((event) => event.source === "NOAA SWPC"));
});
