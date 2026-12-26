// Read only bounded JSON, never execute a published module.
import { createReadStream } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  airCoverage,
  airDigest,
  readAirJson,
  validateAirSnapshot,
} from "./refresh-air.mjs";

// Only these fixed diagnostics may be printed by the workflow. Parser and
// file errors may contain untrusted text from a public response.
class MarkerError extends Error {}

export async function checkFreshness(
  stream,
  now = Date.now(),
  kind = "sky",
  snapshot,
) {
  let text = "";
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 1024) throw new MarkerError("Oversized marker");
    text += chunk;
  }
  const data = JSON.parse(text);
  const updated = data?.updated;
  const air = kind === "air";
  const hasDigest = air && data?.sha256 !== undefined;
  if (air && data?.source !== "fresh") {
    if (data?.source === "partial") {
      throw new MarkerError("Partial air readings at build time");
    }
    if (["local", "previous"].includes(data?.source)) {
      throw new MarkerError("Air fallback active");
    }
    throw new MarkerError("Air refresh failed or marker missing");
  }
  if (
    !Number.isSafeInteger(updated) ||
    updated <= 0 ||
    Object.keys(data).length !== (hasDigest ? 4 : air ? 3 : 1) ||
    updated > now
  ) {
    throw new MarkerError("Invalid or future marker");
  }
  if (now - updated > 3 * 3600000) {
    throw new MarkerError("Marker older than three hours");
  }
  if (air) {
    if (
      (hasDigest || snapshot) &&
      (typeof data.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(data.sha256))
    ) {
      throw new MarkerError("Missing or invalid air digest");
    }
    const slot =
      Math.floor(now / 3600000) - Math.floor(updated / 86400000) * 24;
    if (
      typeof data.complete !== "string" ||
      !/^[01]{48}$/.test(data.complete) ||
      data.complete[new Date(updated).getUTCHours()] !== "1" ||
      data.complete[slot] !== "1"
    ) {
      throw new MarkerError("Incomplete hourly air coverage");
    }
    if (snapshot) {
      const actual = validateAirSnapshot(await readAirJson(snapshot()), now);
      if (
        actual.updated !== updated ||
        airCoverage(actual) !== data.complete ||
        airDigest(actual) !== data.sha256
      ) {
        throw new MarkerError("Air marker and snapshot disagree");
      }
    }
  }
  return new Date(updated).toISOString();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const air = args[0] === "--air";
  const paired =
    air && args.length === 3 && args[1] === "--snapshot" && args[2];
  if (args.length && !(air && args.length === 1) && !paired) {
    console.error("Usage: check-freshness.mjs [--air [--snapshot FILE]]");
    process.exitCode = 1;
  } else {
    try {
      console.info(
        air ? "Air snapshot UTC" : "Sky snapshot UTC",
        await checkFreshness(
          process.stdin,
          Date.now(),
          air ? "air" : "sky",
          paired ? () => createReadStream(args[2]) : undefined,
        ),
      );
    } catch (error) {
      console.error(
        air ? "Air:" : "Sky:",
        error instanceof MarkerError
          ? error.message
          : "Missing or invalid marker or snapshot JSON",
      );
      process.exitCode = 1;
    }
  }
}
