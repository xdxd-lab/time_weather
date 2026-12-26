// Air is optional. Transport and validation failures must not cancel sky deployment.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { airHour as hour, airMaxAge } from "../src/air.js";
import {
  airCoverage,
  airDigest,
  currentAirCount,
  loadAir,
  readAirJson,
  validateAirSnapshot,
  writeAir,
} from "./refresh-air.mjs";

const previousUrl = "https://xdxd-lab.github.io/time_weather/air-snapshot.json";

async function previousAir(request) {
  const response = await request(previousUrl, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (
    !response.ok ||
    response.url !== previousUrl ||
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get("content-type") ?? "",
    )
  ) {
    throw new Error("Previous air snapshot unavailable");
  }
  return readAirJson(response.body);
}

// The published monitor may run in a different UTC hour from the build.
function airMarker(data, source) {
  if (source !== "fresh") return { updated: data?.updated ?? null, source };
  const complete = airCoverage(data);
  if (complete[new Date(data.updated).getUTCHours()] === "0") {
    source = "partial";
    console.warn("Incomplete current air readings");
  }
  return { updated: data.updated, source, complete, sha256: airDigest(data) };
}

// Three hours for approval plus a 15-minute deploy can touch five UTC slots.
function gaps(data, now) {
  const result = [];
  const first = Math.floor(now / hour) * hour;
  for (let time = first; time <= first + 4 * hour; time += hour) {
    const slot = (time - data.start) / hour;
    for (const [id, { aqi, pm25 }] of Object.entries(data.cities)) {
      const until = data.updated + airMaxAge;
      const full = Number.isFinite(aqi[slot]) && Number.isFinite(pm25[slot]);
      if (!full || time + hour > until) {
        result.push({
          id,
          time,
          needed: Math.max(now, time, full ? until : 0),
        });
      }
    }
  }
  return result;
}

function bestPair({ id, time, needed }, candidates) {
  const pairs = [];
  for (const { data } of candidates) {
    const slot = (time - data.start) / hour;
    const aqi = data.cities[id].aqi[slot];
    const pm25 = data.cities[id].pm25[slot];
    if (Number.isFinite(aqi) && Number.isFinite(pm25)) {
      pairs.push({ id, time, updated: data.updated, aqi, pm25 });
    }
    const saved = data.backups?.find(
      (row) => row.id === id && row.time === time,
    );
    if (saved) pairs.push(saved);
  }
  return pairs
    .filter((row) => needed - row.updated < airMaxAge)
    .sort((a, b) => b.updated - a.updated)[0];
}

async function fallbacks(request, readLocal, now) {
  const candidates = [];
  for (const [name, read] of [
    [
      "local",
      async () => {
        const module = await readLocal();
        const match =
          /^\/\/ prettier-ignore\nexport default (\{[^\n]*\});\n?$/.exec(
            module,
          );
        return JSON.parse(match?.[1]);
      },
    ],
    ["previous", () => previousAir(request)],
  ]) {
    try {
      const candidate = validateAirSnapshot(await read(), now());
      candidates.push({ source: name, data: candidate });
    } catch {
      // An invalid fallback must not displace a valid one.
    }
  }
  return candidates;
}

export async function stageAir(output, { request, readLocal, now = Date.now }) {
  let data;
  let source = "fresh";
  let candidates;
  try {
    data = await loadAir(request, now);
  } catch {
    source = "unavailable";
    candidates = await fallbacks(request, readLocal, now);
    // Compare at one instant even when the fetch crosses an hour.
    const time = now();
    const [best] = candidates.sort(
      (a, b) =>
        currentAirCount(b.data, time) - currentAirCount(a.data, time) ||
        b.data.updated - a.data.updated,
    );
    if (best) {
      source = best.source;
      data = best.data;
    }
    console.warn("Air refresh failed. Snapshot source: " + source);
  }
  if (data && gaps(data, now()).length) {
    candidates ??= await fallbacks(request, readLocal, now);
    const backups = gaps(data, now())
      .map((gap) => bestPair(gap, candidates))
      .filter(Boolean);
    // Rebuild a bounded list even when the previous release was itself a fallback.
    delete data.backups;
    if (backups.length) data.backups = backups;
  }
  // The UI already treats a null snapshot as unavailable and expired data as stale.
  await writeAir(join(output, "src/air-data.js"), data ?? null);
  await writeFile(
    join(output, "air-snapshot.json"),
    JSON.stringify(data ?? null),
    { flag: "wx" },
  );
  await writeFile(
    join(output, "air-freshness.json"),
    JSON.stringify(airMarker(data, source)),
    { flag: "wx" },
  );
}
