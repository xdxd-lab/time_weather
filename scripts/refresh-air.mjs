import { rename, rm, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { airHour as hour, airMaxAge } from "../src/air.js";
import { airCities } from "../src/air-cities.js";

const target = fileURLToPath(new URL("../src/air-data.js", import.meta.url));
const endpoint = "https://air-quality-api.open-meteo.com/v1/air-quality";

export function airUrl() {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({
    latitude: airCities.map((city) => city.latitude).join(","),
    longitude: airCities.map((city) => city.longitude).join(","),
    hourly: "us_aqi,pm2_5",
    timezone: "GMT",
    timeformat: "unixtime",
    forecast_days: "2",
  }).toString();
  return url;
}

export function parseAir(rows, updated) {
  if (!Array.isArray(rows) || rows.length !== airCities.length) {
    throw new Error("Incomplete air quality response");
  }
  const start = Math.floor(updated / (24 * hour)) * 24 * hour;
  const cities = {};
  for (const [index, city] of airCities.entries()) {
    const row = rows[index];
    const units = row?.hourly_units;
    const data = row?.hourly;
    // location_id is the request index (zero is omitted), not a GeoNames ID.
    if (
      !row ||
      row.error ||
      (row.location_id === undefined ? 0 : row.location_id) !== index ||
      !Number.isFinite(row.latitude) ||
      !Number.isFinite(row.longitude) ||
      Math.abs(row.latitude - city.latitude) > 0.5 ||
      Math.abs(row.longitude - city.longitude) > 0.5 ||
      row.timezone !== "GMT" ||
      row.utc_offset_seconds !== 0 ||
      units?.time !== "unixtime" ||
      units.us_aqi !== "USAQI" ||
      units.pm2_5 !== "μg/m³" ||
      !Array.isArray(data?.time) ||
      data.time.length !== 48 ||
      !data.time.every((time, i) => time === (start + i * hour) / 1000)
    ) {
      throw new Error("Unexpected air quality metadata for " + city.id);
    }
    const aqi = data.us_aqi;
    const pm25 = data.pm2_5;
    validateSeries(aqi, pm25, city.id);
    cities[city.id] = { aqi, pm25 };
  }
  const snapshot = { updated, start, cities };
  if (!currentAirCount(snapshot, updated)) {
    throw new Error("No current air readings");
  }
  return snapshot;
}

// Only validated snapshots enter here. Match the card's UTC slot and expiry.
export function currentAirCount(data, now) {
  const slot = Math.floor((now - data.start) / hour);
  if (now - data.updated >= airMaxAge || slot < 0 || slot >= 48) return 0;
  let count = 0;
  for (const { aqi, pm25 } of Object.values(data.cities)) {
    if (aqi[slot] !== null) count++;
    if (pm25[slot] !== null) count++;
  }
  return count;
}

// Both validators construct the same ordered fields and city IDs.
export function airDigest(data) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export function airCoverage(data) {
  const cities = Object.values(data.cities);
  return Array.from({ length: 48 }, (_, i) =>
    cities.every(({ aqi, pm25 }) => aqi[i] !== null && pm25[i] !== null)
      ? "1"
      : "0",
  ).join("");
}

function validReading(value) {
  return Number.isFinite(value) && value >= 0 && value <= 10000;
}

function validateSeries(aqi, pm25, id) {
  for (const series of [aqi, pm25]) {
    if (
      !Array.isArray(series) ||
      series.length !== 48 ||
      !series.every((value) => value === null || validReading(value)) ||
      !series.some((value) => value !== null)
    ) {
      throw new Error("Invalid air quality series for " + id);
    }
  }
}

// Copy only known IDs and numeric readings. Never evaluate a deployed module.
export function validateAirSnapshot(data, now) {
  const { updated, start } = data;
  if (
    !Number.isSafeInteger(updated) ||
    updated <= 0 ||
    updated > now ||
    start !== Math.floor(updated / (24 * hour)) * 24 * hour
  ) {
    throw new Error("Invalid air snapshot time");
  }
  const cities = {};
  for (const { id } of airCities) {
    const { aqi, pm25 } = data.cities[id];
    validateSeries(aqi, pm25, id);
    cities[id] = { aqi, pm25 };
  }
  const snapshot = { updated, start, cities };
  if (data.backups !== undefined) {
    if (
      !Array.isArray(data.backups) ||
      data.backups.length > airCities.length * 5
    ) {
      throw new Error("Invalid air backups");
    }
    const seen = new Set();
    snapshot.backups = data.backups.map(({ id, time, updated, aqi, pm25 }) => {
      if (
        typeof id !== "string" ||
        !Object.hasOwn(cities, id) ||
        !Number.isSafeInteger(time) ||
        time % hour !== 0 ||
        !Number.isSafeInteger(updated) ||
        updated <= 0 ||
        updated > now ||
        time + hour <= updated ||
        time >= updated + airMaxAge ||
        !validReading(aqi) ||
        !validReading(pm25) ||
        seen.has(id + ":" + time)
      ) {
        throw new Error("Invalid air backup");
      }
      seen.add(id + ":" + time);
      return { id, time, updated, aqi, pm25 };
    });
  }
  return snapshot;
}

// Bound decoded bytes even when Content-Length is absent or compressed.
export async function readAirJson(body) {
  const bytes = Buffer.alloc(64 * 1024);
  let size = 0;
  for await (const chunk of body) {
    if (size + chunk.byteLength > bytes.length) {
      throw new Error("Oversized air response");
    }
    bytes.set(chunk, size);
    size += chunk.byteLength;
  }
  return JSON.parse(bytes.toString("utf8", 0, size));
}

export async function loadAir(request = fetch, now = Date.now) {
  const url = airUrl();
  const response = await request(url.href, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (
    !response.ok ||
    response.url !== url.href ||
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get("content-type") ?? "",
    )
  ) {
    throw new Error("Unexpected air quality response: " + response.status);
  }
  return parseAir(await readAirJson(response.body), now());
}

export async function refreshAir({
  file = target,
  request = fetch,
  now = Date.now,
} = {}) {
  await writeAir(file, await loadAir(request, now));
}

export async function writeAir(file, snapshot) {
  // Only fixed keys and validated numbers/null reach the same-site module.
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(
      temp,
      "// prettier-ignore\nexport default " + JSON.stringify(snapshot) + ";\n",
      { flag: "wx" },
    );
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await refreshAir();
}
