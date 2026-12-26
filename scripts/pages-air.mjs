// Air is optional. Transport and validation failures must not cancel sky deployment.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadAir, validateAirSnapshot, writeAir } from "./refresh-air.mjs";

const previousUrl = "https://xdxd-lab.github.io/time_weather/air-snapshot.json";
const maxBytes = 65536;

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
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new Error("Oversized air snapshot");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function stageAir(output, { request, readLocal, now = Date.now }) {
  let data;
  let source = "fresh";
  try {
    data = await loadAir(request, now);
  } catch {
    source = "unavailable";
    // The repository and last deployed copy can have different ages.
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
        if (!data || candidate.updated > data.updated) {
          data = candidate;
          source = name;
        }
      } catch {
        // An invalid fallback must not displace a valid one.
      }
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
    JSON.stringify({ updated: data?.updated ?? null, source }),
    { flag: "wx" },
  );
}
