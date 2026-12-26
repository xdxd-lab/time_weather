import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { it } from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { stageAir } from "../scripts/pages-air.mjs";
import { checkFreshness } from "../scripts/check-freshness.mjs";
import { airCities } from "../src/air-cities.js";
import { airUrl, validateAirSnapshot } from "../scripts/refresh-air.mjs";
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

async function run(ctx, request, local = snapshot, at = now) {
  const site = await mkdtemp(join(tmpdir(), "tw-air-"));
  ctx.after(() => rm(site, { recursive: true, force: true }));
  await mkdir(join(site, "src"));
  await stageAir(site, {
    request,
    readLocal: () => moduleText(local),
    now: () => at,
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

const digest = (data) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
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
  assert.deepEqual(marker, {
    source: "fresh",
    updated: now,
    complete,
    sha256: digest(data),
  });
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
    /--max-filesize 65536[^]*air-snapshot\.json -o "\$RUNNER_TEMP\/air-snapshot\.json"/,
  );
  assert.match(recipe, /--air --snapshot "\$RUNNER_TEMP\/air-snapshot\.json"/);
  assert.match(
    recipe,
    /if: \$\{\{ !cancelled\(\) \}\}[^]*time_weather\/freshness\.json \| node scripts\/check-freshness\.mjs/,
  );
  assert.equal(recipe.match(/--location --max-redirs 0/g)?.length, 3);
  assert.match(
    recipe,
    /air-freshness\.json \| node scripts\/check-freshness\.mjs --air/,
  );
  assert.doesNotMatch(
    recipe,
    /needs:|: write|deploy-pages|pull_request|air-data\.js/,
  );
});

it("avoids a newer fallback with no usable readings at the current UTC hour", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const empty = JSON.parse(JSON.stringify(snapshot));
  empty.updated = now - 1000;
  for (const { aqi, pm25 } of Object.values(empty.cities)) {
    aqi[9] = pm25[9] = null;
  }
  const previous = {
    ...snapshot,
    start: start - 24 * hour,
    updated: now - 23 * hour,
  };
  const result = await run(ctx, failedWith(previous), empty);
  const { backups, ...primary } = result.data;
  assert.deepEqual(primary, previous);
  assert.equal(backups.length, 4 * airCities.length);
  assert.equal(
    airReading(result.data, airCities[0].id, now + hour).updated,
    empty.updated,
  );
  assert.deepEqual(result.marker, {
    source: "previous",
    updated: previous.updated,
  });
  await assert.rejects(
    checkFreshness([JSON.stringify(result.marker)], now, "air"),
  );
  assert.equal((await run(ctx, failedWith(empty))).marker.source, "local");
  // At exactly 24h the otherwise complete older copy cannot help the UI.
  previous.updated = now - 24 * hour;
  assert.deepEqual((await run(ctx, failedWith(previous), empty)).data, empty);
  // Prefer a full slot to one zero, but one zero beats an empty slot.
  empty.cities[airCities[0].id].aqi[9] = 0;
  assert.deepEqual(
    (await run(ctx, failedWith(snapshot), empty)).data,
    snapshot,
  );
  const newer = JSON.parse(JSON.stringify(empty));
  newer.updated = now;
  newer.cities[airCities[0].id].aqi[9] = null;
  assert.deepEqual((await run(ctx, failedWith(newer), empty)).data, empty);
});

it("rejects mixed releases and inconsistent 48-hour coverage even with a healthy current marker", async (ctx) => {
  const { data, marker } = await run(ctx, provider(providerRows()));
  const check = (value) =>
    checkFreshness([JSON.stringify(marker)], now, "air", () => [
      Buffer.from(JSON.stringify(value)),
    ]);
  assert.equal(await check(data), new Date(now).toISOString());
  await assert.rejects(check({ ...data, updated: now - 1 }), /disagree/);
  await assert.rejects(check({ ...data, cities: {} }));
  await assert.rejects(check(null));
  const city = data.cities[airCities.at(-1).id];
  city.pm25[47] = 3;
  await assert.rejects(check(data), /disagree/);
  await assert.rejects(
    checkFreshness(
      [JSON.stringify({ ...marker, sha256: undefined })],
      now,
      "air",
      () => [],
    ),
    /digest/,
  );
  await assert.rejects(
    checkFreshness([JSON.stringify({ ...marker, sha256: "bad" })], now, "air"),
    /digest/,
  );
  city.pm25[47] = null;
  // A matching digest alone cannot excuse incorrect hourly metadata.
  await assert.rejects(
    checkFreshness(
      [JSON.stringify({ ...marker, sha256: digest(data) })],
      now,
      "air",
      () => [Buffer.from(JSON.stringify(data))],
    ),
    /disagree/,
  );
  city.pm25[47] = 0;
  city.aqi[9] = null;
  await assert.rejects(check(data), /disagree/);
  await assert.rejects(
    checkFreshness([JSON.stringify(marker)], now, "air", () => [
      Buffer.alloc(65537),
    ]),
    /Oversized/,
  );
  await assert.rejects(
    checkFreshness(["台".repeat(342)], now, "air"),
    /Oversized/,
  );
});

it("runs the paired air CLI offline and fails closed on missing or mismatched files", async (ctx) => {
  const dir = await mkdtemp(join(tmpdir(), "tw-marker-"));
  ctx.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "air-snapshot.json");
  const script = fileURLToPath(
    new URL("../scripts/check-freshness.mjs", import.meta.url),
  );
  const updated = Date.now();
  const start = Math.floor(updated / 86400000) * 86400000;
  const data = { updated, start, cities: snapshot.cities };
  const input = JSON.stringify({
    updated,
    complete,
    source: "fresh",
    sha256: digest(data),
  });
  const run = (...args) =>
    spawnSync(process.execPath, [script, "--air", ...args], {
      input,
      encoding: "utf8",
    });
  for (const [change, message] of [
    [{ source: "partial" }, /Partial air readings/],
    [{ source: "previous" }, /fallback active/],
    [{ updated: updated - 4 * hour }, /older than three hours/],
  ]) {
    const alert = spawnSync(process.execPath, [script, "--air"], {
      input: JSON.stringify({ ...JSON.parse(input), ...change }),
      encoding: "utf8",
    });
    assert.equal(alert.status, 1);
    assert.match(alert.stderr, message);
  }
  assert.equal(run().status, 0);
  assert.equal(run("--snapshot").status, 1);
  assert.equal(run("--snapshot", file).status, 1);
  await writeFile(file, JSON.stringify(data));
  const ok = run("--snapshot", file);
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes(new Date(updated).toISOString()));
  await writeFile(file, JSON.stringify({ ...data, updated: updated - 1 }));
  assert.equal(run("--snapshot", file).status, 1);
  await writeFile(file, "::warning::untrusted");
  const invalid = run("--snapshot", file);
  assert.equal(invalid.status, 1);
  assert.doesNotMatch(invalid.stderr, /untrusted/);
});

it("serves a same-hour pair from a previous UTC day without clearing the primary alert", async (ctx) => {
  const rows = providerRows();
  const id = airCities[0].id;
  rows[0].hourly.pm2_5[10] = null;
  rows[0].hourly.us_aqi[13] = null;
  rows[0].hourly.us_aqi[14] = null;
  const local = JSON.parse(JSON.stringify(snapshot));
  local.start -= 24 * hour;
  local.updated = now - 22 * hour + 123;
  local.cities[id].aqi[34] = 0;
  local.cities[id].pm25[34] = 3.25;
  const { data, marker } = await run(ctx, provider(rows), local);
  const time = now + hour;
  assert.deepEqual(data.backups, [
    { id, time, updated: local.updated, aqi: 0, pm25: 3.25 },
  ]);
  assert.equal(marker.source, "fresh");
  assert.equal(marker.complete[10], "0");
  const check = (at) =>
    checkFreshness([JSON.stringify(marker)], at, "air", () => [
      Buffer.from(JSON.stringify(data)),
    ]);
  await check(time - 1);
  await assert.rejects(check(time), /Incomplete/);
  assert.equal(airReading(data, id, time - 1).updated, now);
  assert.deepEqual(airReading(data, id, time), {
    time,
    updated: local.updated,
    aqi: 0,
    pm25: 3.3,
    status: "目前顯示同時段的備援快照。",
  });
  assert.equal(airReading(data, airCities[1].id, time).updated, now);
  assert.equal(airReading(data, id, time + hour).updated, now);
  data.backups[0].aqi = 1;
  await assert.rejects(check(now), /disagree/);
});

it("keeps the latest complete pair through repeated builds and expires it mid-hour", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const id = airCities[0].id;
  const rows = providerRows();
  for (let i = 9; i <= 14; i++) rows[0].hourly.us_aqi[i] = null;
  const previous = { ...snapshot, updated: now - 5 };
  const request = (url, options) =>
    url === airUrl().href
      ? provider(rows)(url)
      : failedWith(previous)(url, options);
  const { data, marker } = await run(ctx, request);
  assert.equal(marker.source, "partial");
  assert.equal(data.backups.length, 5);
  assert.equal(data.backups[4].time, now + 4 * hour);
  assert.equal(airReading(data, id, now).updated, previous.updated);
  const repeated = await run(ctx, provider(rows), data);
  assert.deepEqual(repeated.data, data);
  const pair = data.backups[0];
  pair.updated = now - 24 * hour + 1;
  assert.equal(airReading(data, id, now).updated, pair.updated);
  assert.match(airReading(data, id, now + 1).status, /AQI/);
  assert.equal(airReading(data, id, now + 1).pm25, 8);
  for (const change of [
    { updated: now + 1 },
    { updated: now - 24 * hour },
    { aqi: -1 },
    { pm25: null },
    { id: "unknown" },
    { time: now + 1 },
  ]) {
    assert.throws(() =>
      validateAirSnapshot({ ...data, backups: [{ ...pair, ...change }] }, now),
    );
  }
  assert.throws(() =>
    validateAirSnapshot({ ...data, backups: [pair, pair] }, now),
  );
  assert.throws(() => validateAirSnapshot({ ...data, backups: {} }, now));
  const unsafe = { ...pair, extra: "</script>" };
  assert.deepEqual(
    validateAirSnapshot({ ...data, backups: [unsafe] }, now).backups,
    [pair],
  );
});

it("rechecks the published pair at UTC midnight after a 23:59 build", async (ctx) => {
  const midnight = start + 24 * hour;
  const rows = providerRows();
  const id = airCities[0].id;
  rows[0].hourly.us_aqi[24] = rows[0].hourly.pm2_5[24] = null;
  const { data, marker } = await run(
    ctx,
    provider(rows),
    snapshot,
    midnight - 60000,
  );
  const check = (at) =>
    checkFreshness([JSON.stringify(marker)], at, "air", () => [
      Buffer.from(JSON.stringify(data)),
    ]);
  await check(midnight - 1);
  await assert.rejects(check(midnight), /Incomplete/);
  assert.equal(airReading(data, id, midnight - 1).updated, marker.updated);
  assert.equal(airReading(data, id, midnight).updated, snapshot.updated);
  assert.equal(airReading(data, id, midnight).time, midnight);
  await check(midnight + hour);
  assert.equal(airReading(data, id, midnight + hour).updated, marker.updated);
});
