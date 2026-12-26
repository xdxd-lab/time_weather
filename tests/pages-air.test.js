import assert from "node:assert/strict";
import { it } from "node:test";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stageAir } from "../scripts/pages-air.mjs";
import { checkFreshness } from "../scripts/check-freshness.mjs";
import { airCities } from "../src/air-cities.js";
import { airUrl } from "../scripts/refresh-air.mjs";
import { airReading } from "../src/air.js";

const hour = 3600000;
const start = Date.UTC(2026, 11, 26);
const now = start + 9 * hour;
const readings = { aqi: Array(48).fill(42), pm25: Array(48).fill(8) };
const snapshot = {
  start,
  updated: now - hour,
  cities: Object.fromEntries(airCities.map(({ id }) => [id, readings])),
};
const moduleText = (data) =>
  "// prettier-ignore\nexport default " + JSON.stringify(data) + ";\n";
const headers = new Headers({ "content-type": "application/json" });

async function run(ctx, request, local = snapshot) {
  const site = await mkdtemp(join(tmpdir(), "tw-air-"));
  ctx.after(() => rm(site, { recursive: true, force: true }));
  await mkdir(join(site, "src"));
  await stageAir(site, {
    request,
    readLocal: () => moduleText(local),
    now: () => now,
  });
  const read = (path) => readFile(join(site, path), "utf8");
  const data = JSON.parse(await read("air-snapshot.json"));
  assert.equal(await read("src/air-data.js"), moduleText(data));
  return { data, marker: JSON.parse(await read("air-freshness.json")) };
}

function providerRows() {
  return airCities.map((city, location_id) => ({
    ...city,
    location_id,
    timezone: "GMT",
    utc_offset_seconds: 0,
    hourly_units: { time: "unixtime", us_aqi: "USAQI", pm2_5: "μg/m³" },
    hourly: {
      time: readings.aqi.map((_, index) => (start + index * hour) / 1000),
      us_aqi: [...readings.aqi],
      pm2_5: [...readings.pm25],
    },
  }));
}

const complete = "1".repeat(48);
const provider =
  (rows, padding = 0) =>
  async (url) => ({
    url,
    ok: true,
    headers,
    body: [Buffer.from(JSON.stringify(rows)), Buffer.alloc(padding, 32)],
  });

it("publishes validated provider readings and an independent marker", async (ctx) => {
  const { data, marker } = await run(ctx, provider(providerRows()));
  assert.deepEqual(data, { ...snapshot, updated: now });
  assert.deepEqual(marker, { source: "fresh", updated: now, complete });
});

it("falls back when all current readings are missing or the provider stream overflows", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const rows = providerRows();
  for (const { hourly } of rows) hourly.us_aqi[9] = hourly.pm2_5[9] = null;
  for (const request of [provider(rows), provider(providerRows(), 65536)]) {
    const { data, marker } = await run(ctx, request);
    assert.deepEqual(data, snapshot);
    assert.deepEqual(marker, { updated: snapshot.updated, source: "local" });
    await assert.rejects(checkFreshness([JSON.stringify(marker)], now, "air"));
  }
});

it("preserves zero and partial readings but alerts for a missing metric or city", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const rows = providerRows();
  const { hourly } = rows[0];
  hourly.us_aqi[9] = 0;
  hourly.pm2_5[9] = 0;
  assert.equal((await run(ctx, provider(rows))).marker.source, "fresh");
  hourly.pm2_5[9] = null;
  for (const value of [0, null]) {
    hourly.us_aqi[9] = value;
    const { data, marker } = await run(ctx, provider(rows));
    assert.equal(data.cities[airCities[0].id].aqi[9], value);
    assert.equal(marker.source, "partial");
    assert.equal(marker.complete[9], "0");
    await assert.rejects(checkFreshness([JSON.stringify(marker)], now, "air"));
  }
});

it("checks the actual monitoring hour across UTC midnight", async (ctx) => {
  const rows = providerRows();
  rows[0].hourly.us_aqi[24] = null;
  const { marker } = await run(ctx, provider(rows));
  assert.equal(marker.source, "fresh");
  const updated = start + 24 * hour - 1;
  const check = (time) =>
    checkFreshness([JSON.stringify({ ...marker, updated })], time, "air");
  await check(updated);
  await assert.rejects(check(updated + 1), /Incomplete/);
  await check(updated + 1 + hour);
});

function failedWith(body, overrides = {}) {
  return async (url, options) => {
    if (url === airUrl().href) throw new Error("offline");
    assert.equal(
      url,
      "https://xdxd-lab.github.io/time_weather/air-snapshot.json",
    );
    assert.equal(options.redirect, "error");
    return {
      ok: true,
      url,
      headers,
      body: [Buffer.from(JSON.stringify(body))],
      ...overrides,
    };
  };
}
it("keeps the newest validated fallback without carrying arbitrary text into the module", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const newer = { ...snapshot, updated: now - 1000 };
  const { data, marker } = await run(
    ctx,
    failedWith({ ...newer, extra: "</script>" }),
  );
  assert.deepEqual(data, newer);
  assert.deepEqual(marker, { source: "previous", updated: newer.updated });
  for (const request of [
    failedWith({ ...snapshot, updated: now - 2 * hour }),
    failedWith({ ...snapshot, updated: now + 1 }),
    failedWith({ ...newer, cities: {} }),
    failedWith(newer, { url: "https://example.org/" }),
    failedWith(newer, { body: [Buffer.alloc(65537)] }),
    failedWith(newer, {
      headers: new Headers({ "content-type": "text/html" }),
    }),
  ]) {
    const result = await run(ctx, request);
    assert.deepEqual(result.marker, {
      source: "local",
      updated: snapshot.updated,
    });
    assert.deepEqual(result.data, snapshot);
  }
});
it("preserves expired times or emits an unavailable module without stopping Pages", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const stale = {
    ...snapshot,
    start: start - 24 * hour,
    updated: now - 24 * hour,
  };
  const { data, marker } = await run(ctx, failedWith(null), stale);
  assert.equal(marker.updated, stale.updated);
  assert.match(airReading(data, airCities[0].id, now).status, /過期/);
  assert.deepEqual(await run(ctx, failedWith(null), null), {
    data: null,
    marker: { updated: null, source: "unavailable" },
  });
});
it("fails air monitoring independently of a healthy sky marker", async () => {
  const check = (obj) => checkFreshness([JSON.stringify(obj)], now, "air");
  const fresh = { updated: now - 3 * hour, source: "fresh", complete };
  assert.equal(await check(fresh), new Date(fresh.updated).toISOString());
  assert.equal(
    await checkFreshness([JSON.stringify({ updated: now })], now),
    new Date(now).toISOString(),
  );
  for (const bad of [
    { updated: now },
    { updated: now, source: "fresh" },
    ...[
      null,
      complete.slice(1),
      complete + "1",
      "x" + complete.slice(1),
      "0".repeat(48),
    ].map((complete) => ({ ...fresh, complete })),
    { ...fresh, extra: true },
    { ...fresh, updated: now + 1 },
    { ...fresh, updated: fresh.updated - 1 },
    ...["previous", "local", "unavailable"].map((source) => ({
      updated: now,
      source,
    })),
  ]) {
    await assert.rejects(check(bad));
  }
});

it("monitors published air independently of the build without deployment access", async () => {
  const recipe = await readFile(
    new URL("../docs/templates/air-monitor.yml", import.meta.url),
    "utf8",
  );
  assert.match(recipe, /cron: "47 \* \* \* \*"/);
  assert.match(recipe, /persist-credentials: false/);
  assert.match(recipe, /set -o pipefail/);
  assert.match(recipe, /--max-filesize 1024/);
  assert.match(
    recipe,
    /air-freshness\.json \| node scripts\/check-freshness\.mjs --air/,
  );
  assert.doesNotMatch(
    recipe,
    /needs:|: write|deploy-pages|pull_request|air-data\.js/,
  );
});
