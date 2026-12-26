// Air is optional. Transport and validation failures must not cancel sky deployment.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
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

export async function stageAir(output, { request, readLocal, now = Date.now }) {
  let data;
  let source = "fresh";
  try {
    data = await loadAir(request, now);
  } catch {
    source = "unavailable";
    const candidates = [];
    // Use the same instant for both candidates, even if the fetch crosses an hour.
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
