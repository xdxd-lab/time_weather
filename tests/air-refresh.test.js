import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import assert from "node:assert/strict";
import { airUrl, parseAir, refreshAir } from "../scripts/refresh-air.mjs";
import { airCities } from "../src/air-cities.js";

const updated = Date.parse("2026-12-26T12:34:00Z");
const start = Math.floor(updated / 86400000) * 86400;
const tempDirs = new Set();

function fixtureRows() {
  return airCities.map((city, index) => ({
    location_id: index,
    latitude: city.latitude,
    longitude: city.longitude,
    timezone: "GMT",
    utc_offset_seconds: 0,
    hourly_units: { time: "unixtime", us_aqi: "USAQI", pm2_5: "μg/m³" },
    hourly: {
      time: Array.from({ length: 48 }, (_, hour) => start + hour * 3600),
      us_aqi: Array.from({ length: 48 }, (_, hour) =>
        index === 0 && hour === 0 ? 0 : hour,
      ),
      pm2_5: Array.from({ length: 48 }, (_, hour) =>
        index === 0 && hour === 1 ? null : hour / 2,
      ),
    },
  }));
}

async function tempFile() {
  const directory = await mkdtemp(join(tmpdir(), "air-refresh-"));
  tempDirs.add(directory);
  return join(directory, "air-data.js");
}

after(async () => {
  await Promise.all(
    [...tempDirs].map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

it("builds the fixed Open-Meteo URL for all 17 allowlisted cities", () => {
  const url = airUrl();
  assert.equal(
    url.origin + url.pathname,
    "https://air-quality-api.open-meteo.com/v1/air-quality",
  );
  assert.deepEqual([...new URLSearchParams(url.search).keys()].sort(), [
    "forecast_days",
    "hourly",
    "latitude",
    "longitude",
    "timeformat",
    "timezone",
  ]);
  assert.equal(
    url.searchParams.get("latitude"),
    airCities.map(({ latitude }) => latitude).join(","),
  );
  assert.equal(
    url.searchParams.get("longitude"),
    airCities.map(({ longitude }) => longitude).join(","),
  );
  assert.equal(url.searchParams.get("hourly"), "us_aqi,pm2_5");
  assert.equal(url.searchParams.get("timezone"), "GMT");
  assert.equal(url.searchParams.get("timeformat"), "unixtime");
  assert.equal(url.searchParams.get("forecast_days"), "2");
});

it("parses the fixed 17-city fixture with expected units, timestamps, null, and zero", () => {
  const rows = fixtureRows();
  delete rows[0].location_id;
  const snapshot = parseAir(rows, updated);
  assert.equal(snapshot.updated, updated);
  assert.equal(snapshot.start, start * 1000);
  assert.deepEqual(
    Object.keys(snapshot.cities),
    airCities.map(({ id }) => id),
  );
  assert.equal(snapshot.cities[airCities[0].id].aqi[0], 0);
  assert.equal(snapshot.cities[airCities[0].id].pm25[1], null);
  assert.equal(snapshot.cities[airCities[0].id].aqi.length, 48);
  assert.equal(snapshot.cities[airCities[0].id].pm25.length, 48);
});

it("writes a validated response from the exact source with JSON content type", async () => {
  const file = await tempFile();
  const url = airUrl().href;
  let captured;
  await refreshAir({
    file,
    now: () => updated,
    request: async (requested, options) => {
      captured = { requested, options };
      return {
        ok: true,
        status: 200,
        url,
        headers: new Headers({
          "content-type": "application/json; charset=utf-8",
        }),
        body: [Buffer.from(JSON.stringify(fixtureRows()))],
      };
    },
  });
  assert.equal(captured.requested, url);
  assert.equal(captured.options.redirect, "error");
  assert.match(captured.options.signal.constructor.name, /AbortSignal/);
  const contents = await readFile(file, "utf8");
  assert.match(contents, /^\/\/ prettier-ignore\nexport default /);
  assert.match(contents, /"aqi":\[0,1,2/);
  assert.match(contents, /"pm25":\[0,null,1/);
});

it("rejects malformed response metadata, source, and air series", () => {
  const validRows = fixtureRows();
  const cases = [
    ["incomplete cities", validRows.slice(1)],
    [
      "wrong source",
      validRows.map((row, index) =>
        index ? row : { ...row, timezone: "Asia/Taipei" },
      ),
    ],
    [
      "wrong units",
      validRows.map((row, index) =>
        index
          ? row
          : { ...row, hourly_units: { ...row.hourly_units, pm2_5: "ppm" } },
      ),
    ],
    [
      "wrong timestamps",
      validRows.map((row, index) =>
        index
          ? row
          : {
              ...row,
              hourly: {
                ...row.hourly,
                time: row.hourly.time.map((value, i) =>
                  i ? value : value + 1,
                ),
              },
            },
      ),
    ],
    [
      "invalid AQI",
      validRows.map((row, index) =>
        index
          ? row
          : {
              ...row,
              hourly: {
                ...row.hourly,
                us_aqi: row.hourly.us_aqi.map((value, i) => (i ? value : -1)),
              },
            },
      ),
    ],
    [
      "empty series",
      validRows.map((row, index) =>
        index
          ? row
          : { ...row, hourly: { ...row.hourly, pm2_5: Array(48).fill(null) } },
      ),
    ],
  ];
  for (const [label, rows] of cases) {
    assert.throws(() => parseAir(rows, updated), undefined, label);
  }
});

it("rejects errors, redirects, and non-JSON responses", async () => {
  const url = airUrl().href;
  const base = {
    ok: true,
    status: 200,
    url,
    headers: new Headers({ "content-type": "application/json" }),
    body: [Buffer.from(JSON.stringify(fixtureRows()))],
  };
  for (const response of [
    { ...base, ok: false, status: 503 },
    { ...base, url: url + "&redirected=1" },
    { ...base, headers: new Headers({ "content-type": "text/plain" }) },
    { ...base, body: [Buffer.from('[{"error":true}]')] },
  ]) {
    await assert.rejects(
      refreshAir({ file: await tempFile(), request: async () => response }),
    );
  }
  await assert.rejects(
    refreshAir({
      file: await tempFile(),
      request: async () => {
        throw new Error("offline");
      },
    }),
    /offline/,
  );
});

it("keeps the prior file and removes its temporary file when refresh validation fails", async () => {
  const file = await tempFile();
  const prior = "export default { retained: true };\n";
  await writeFile(file, prior);
  await assert.rejects(
    refreshAir({
      file,
      request: async () => ({
        ok: true,
        status: 200,
        url: airUrl().href,
        headers: new Headers({ "content-type": "application/json" }),
        body: [Buffer.from("[]")],
      }),
    }),
  );
  assert.equal(await readFile(file, "utf8"), prior);
  assert.deepEqual(await readdir(join(file, "..")), ["air-data.js"]);
});

it("rejects a mismatched grid, shifted location index or provider error", () => {
  for (const change of [{ latitude: 0 }, { location_id: 0 }, { error: true }]) {
    const rows = fixtureRows();
    Object.assign(rows[1], change);
    assert.throws(() => parseAir(rows, updated), /metadata/);
  }
});

it("cleans up a temporary file if the final rename fails", async () => {
  const file = await tempFile();
  await mkdir(file);
  await assert.rejects(
    refreshAir({
      file,
      now: () => updated,
      request: async (url) => ({
        ok: true,
        url,
        headers: new Headers({ "content-type": "application/json" }),
        body: [Buffer.from(JSON.stringify(fixtureRows()))],
      }),
    }),
    { code: /^(EISDIR|EPERM|EACCES|ENOTDIR)$/ },
  );
  assert.deepEqual(await readdir(join(file, "..")), ["air-data.js"]);
});

it("accepts exactly 64 KiB and cancels a chunked overflow without replacing the file", async () => {
  const file = await tempFile();
  const bytes = Buffer.alloc(65536, 32);
  bytes.write(JSON.stringify(fixtureRows()));
  const write = (body) =>
    refreshAir({
      file,
      now: () => updated,
      request: async (url) => ({
        ok: true,
        url,
        headers: new Headers({
          "content-type": "application/json",
          "content-length": "1",
        }),
        body,
      }),
    });
  await write([bytes.subarray(0, 123), bytes.subarray(123)]);
  const before = await readFile(file, "utf8");
  let cancelled = false;
  await assert.rejects(
    write(
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.enqueue(Buffer.from(" "));
        },
        cancel() {
          cancelled = true;
        },
      }),
    ),
    /Oversized/,
  );
  assert.equal(cancelled, true);
  assert.equal(await readFile(file, "utf8"), before);
});
