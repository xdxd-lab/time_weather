// Read only the tiny public JSON marker on stdin, never remote JavaScript.
import { pathToFileURL } from "node:url";

export async function checkFreshness(stream, now = Date.now(), kind = "sky") {
  let text = "";
  for await (const chunk of stream) {
    text += chunk;
    if (text.length > 1024) throw new Error("Oversized marker");
  }
  const data = JSON.parse(text);
  const updated = data?.updated;
  const air = kind === "air";
  if (air && data?.source !== "fresh") {
    throw new Error("Air refresh failed or marker missing");
  }
  if (
    !Number.isSafeInteger(updated) ||
    updated <= 0 ||
    Object.keys(data).length !== (air ? 3 : 1) ||
    updated > now ||
    now - updated > 3 * 3600000
  ) {
    throw new Error("Invalid or stale marker");
  }
  if (air) {
    const slot =
      Math.floor(now / 3600000) - Math.floor(updated / 86400000) * 24;
    if (
      typeof data.complete !== "string" ||
      !/^[01]{48}$/.test(data.complete) ||
      data.complete[new Date(updated).getUTCHours()] !== "1" ||
      data.complete[slot] !== "1"
    ) {
      throw new Error("Incomplete hourly air coverage");
    }
  }
  return new Date(updated).toISOString();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const air = process.argv.includes("--air");
  try {
    console.info(
      air ? "Air snapshot UTC" : "Sky snapshot UTC",
      await checkFreshness(process.stdin, Date.now(), air ? "air" : "sky"),
    );
  } catch {
    console.error(
      air
        ? "Air refresh failed, readings incomplete or air-freshness.json is missing, invalid, future or older than three hours"
        : "Missing, invalid, future or older than three hours: freshness.json",
    );
    process.exitCode = 1;
  }
}
