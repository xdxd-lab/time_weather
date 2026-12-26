// Read only the tiny public JSON marker on stdin, never remote JavaScript.
import { pathToFileURL } from "node:url";

export async function checkFreshness(stream, now = Date.now()) {
  let text = "";
  for await (const chunk of stream) {
    text += chunk;
    if (text.length > 1024) throw new Error("Oversized marker");
  }
  const data = JSON.parse(text);
  const updated = data?.updated;
  if (
    !Number.isSafeInteger(updated) ||
    updated <= 0 ||
    Object.keys(data).length !== 1 ||
    updated > now ||
    now - updated > 3 * 3600000
  ) {
    throw new Error("Invalid or stale marker");
  }
  return new Date(updated).toISOString();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    console.info("Sky snapshot UTC", await checkFreshness(process.stdin));
  } catch {
    console.error(
      "Missing, invalid, future or older than three hours: freshness.json",
    );
    process.exitCode = 1;
  }
}
