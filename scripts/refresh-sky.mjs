// Offline publishing step. Only public, allow-listed data is read, never a
// visitor's location. Failure leaves the previous snapshot on disk.
import { writeFile, rename } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { almanac } from "./almanac.mjs";
import { format } from "prettier";

export const feeds = {
  nasa: "https://www.nasa.gov/feed/",
  weather:
    "https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json",
  launches: "https://ll.thespacedevs.com/2.3.0/launches/upcoming/?limit=10",
  recent: "https://ll.thespacedevs.com/2.3.0/launches/previous/?limit=10",
};
const hour = 3600000;
const clean = (value) =>
  typeof value === "string"
    ? value
        .replace(/[\u202a-\u202e\u2066-\u2069]/gu, "")
        .replace(/\s+/gu, " ")
        .trim()
        .slice(0, 160)
    : "";
const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
function decode(text) {
  return clean(
    text
      .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/u, "$1")
      .replace(
        /&(amp|quot|apos|lt|gt|#\d{1,6});/gu,
        (_, key) => entities[key] ?? String.fromCodePoint(Number(key.slice(1))),
      ),
  );
}

export function parseNasa(xml) {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gu)];
  if (!items.length) throw new Error("Invalid NASA response");
  return items.flatMap(([, body]) => {
    const title = decode(body.match(/<title>([\s\S]*?)<\/title>/u)?.[1] ?? "");
    const url = decode(body.match(/<link>(.*?)<\/link>/u)?.[1] ?? "");
    const time = Date.parse(
      body.match(/<pubDate>(.*?)<\/pubDate>/u)?.[1] ?? "",
    );
    if (
      !title ||
      !Number.isFinite(time) ||
      !/^https:\/\/(?:[a-z0-9-]+\.)*nasa\.gov\//iu.test(url)
    ) {
      return [];
    }
    const category = /^APOD:|galaxy|star cluster|meteor shower|eclipse/iu.test(
      title,
    )
      ? "astro"
      : /aurora|rainbow|noctilucent|lenticular cloud/iu.test(title)
        ? "weather"
        : "space";
    return [
      {
        category,
        title,
        url,
        time,
        end: time,
        kind: "news",
        source: "NASA",
        region: "",
      },
    ];
  });
}

export function parseKp(rows, now) {
  if (!Array.isArray(rows)) throw new Error("Invalid NOAA response");
  // A quiet interval still proves coverage. A successful download of old
  // intervals must not turn a gap at the snapshot time into an all-clear.
  let covered = false;
  const events = rows.flatMap((r) => {
    const time = Date.parse(r?.time_tag + "Z");
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(r.kp) ||
      r.kp < 0 ||
      r.kp > 9 ||
      !["predicted", "observed", "estimated"].includes(r.observed)
    ) {
      return [];
    }
    if (now === undefined || (time <= now && now < time + 3 * hour)) {
      covered = true;
    }
    if (r.kp < 5 && !/^G[1-5]$/u.test(r.noaa_scale)) return [];
    return [
      {
        category: "weather",
        title: "Kp " + r.kp,
        region: "",
        time,
        end: time + 3 * hour,
        kind: r.observed === "predicted" ? "forecast" : r.observed,
        source: "NOAA SWPC",
        url: "https://www.swpc.noaa.gov/products/planetary-k-index",
      },
    ];
  });
  if (!covered) throw new Error("No valid NOAA interval at snapshot time");
  return events;
}

export function parseLaunches(feed) {
  if (!Array.isArray(feed.results)) {
    throw new Error("Invalid Launch Library response");
  }
  return feed.results.flatMap((r) => {
    const title = clean(r?.name);
    const status = r?.status?.abbrev;
    const statuses = {
      Go: "scheduled",
      TBC: "tentative",
      Hold: "hold",
      Success: "confirmed",
      Failure: "failure",
      Partial: "partial",
    };
    const kind = Object.hasOwn(statuses, status) ? statuses[status] : null;
    if (
      !title ||
      typeof kind !== "string" ||
      !/^[-a-z0-9]+$/u.test(r.slug ?? "")
    ) {
      return [];
    }
    const done = ["confirmed", "failure", "partial"].includes(kind);
    const time = Date.parse(done ? r.net : (r.window_start ?? r.net));
    const finish = Date.parse(r.window_end);
    if (
      !Number.isFinite(time) ||
      (!done &&
        ["Day", "Month", "Year", "Quarter"].includes(r.net_precision?.name))
    ) {
      return [];
    }
    const end =
      done || !Number.isFinite(finish) ? time : Math.max(time, finish);
    return [
      {
        category: "space",
        title,
        region: clean(r.pad?.location?.name),
        time,
        end,
        kind,
        source: "The Space Devs",
        url: "https://spacelaunchnow.app/launch/" + r.slug + "/",
      },
    ];
  });
}

const parsers = {
  recent: parseLaunches,
  launches: parseLaunches,
  nasa: parseNasa,
  weather: parseKp,
};

export function snapshot(results, now) {
  const lines = [];
  const incomplete = [];
  for (const [key, parse] of Object.entries(parsers)) {
    try {
      const parsed = parse(results[key], now);
      if (key === "nasa" && !parsed.length) throw new Error("No valid news");
      lines.push(...parsed);
    } catch {
      incomplete.push(key);
    }
  }
  if (incomplete.length === Object.keys(parsers).length) {
    throw new Error("No valid sky feeds");
  }
  // Postponements can leave an old unconfirmed entry in the recent feed.
  // Keep confirmed outcomes first, then the latest upcoming window.
  const rank = (row) =>
    ["confirmed", "failure", "partial"].includes(row.kind)
      ? 2
      : row.time >= now
        ? 1
        : 0;
  lines.sort((a, b) => rank(b) - rank(a) || b.time - a.time);
  const seen = new Set();
  const events = lines
    .filter((row) => {
      const key =
        row.kind === "almanac" || row.category === "weather"
          ? row.url + row.time
          : row.url;
      if (
        seen.has(key) ||
        row.end < now - 24 * hour ||
        row.time > now + 48 * hour ||
        (row.kind === "news" && row.time > now)
      ) {
        return false;
      }
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.time - b.time);
  return { updated: now, incomplete, events: [...events, ...almanac] };
}

export async function download(url, timeout = 25000) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    redirect: "error",
  });
  if (!response.ok) {
    throw new Error("HTTP " + response.status + " " + new URL(url).host);
  }
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > 5_000_000) throw new Error("Oversized response");
    parts.push(part);
  }
  const data = Buffer.concat(parts).toString("utf8");
  return url === feeds.nasa ? data : JSON.parse(data);
}

export async function publish(data) {
  const target = new URL("../src/sky-data.js", import.meta.url);
  const temp = new URL(target.href + "." + process.pid + ".tmp");
  const code = await format(
    "// Generated by scripts/refresh-sky.mjs. UTC milliseconds.\nexport default " +
      JSON.stringify(data) +
      ";\n",
    { parser: "babel" },
  );
  await writeFile(temp, code, { flag: "wx" });
  await rename(temp, target);
}
// Check the retrieval time, not the dates of future launches or annual events.
export function checkSnapshot(data, now = Date.now()) {
  if (
    !Number.isSafeInteger(data?.updated) ||
    data.updated <= 0 ||
    !Array.isArray(data.incomplete) ||
    !Array.isArray(data.events)
  ) {
    throw new Error("Invalid sky snapshot");
  }
  if (data.incomplete.length) {
    throw new Error("Missing sources: " + data.incomplete.join(", "));
  }
  if (data.updated > now) {
    throw new Error("Sky snapshot timestamp is in the future");
  }
  if (now - data.updated > 12 * hour) {
    throw new Error("Sky snapshot is older than 12 hours");
  }
}

export async function refresh({
  strict = false,
  load = download,
  save = publish,
} = {}) {
  const results = {};
  // Space launch requests are sequential to respect feed limits.
  for (const [key, url] of Object.entries(feeds)) {
    try {
      results[key] = await load(url);
    } catch {
      // Parser errors may contain untrusted response text or workflow commands.
      console.warn("Sky feed unavailable", key);
    }
  }
  const data = snapshot(results, Date.now());
  if (strict) checkSnapshot(data);
  if (data.incomplete.length) {
    console.warn("Missing sources:", data.incomplete.join(", "));
  }
  await save(data);
  console.info("Sky snapshot:", data.events.length, "events");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  try {
    if (
      args.length > 1 ||
      (args.length && !["--check", "--strict"].includes(args[0]))
    ) {
      throw new Error(
        "Usage: node scripts/refresh-sky.mjs [--check | --strict]",
      );
    }
    if (args[0] === "--check") {
      const { default: data } = await import("../src/sky-data.js");
      checkSnapshot(data);
      console.info("Sky snapshot OK:", new Date(data.updated).toISOString());
    } else {
      await refresh({ strict: args[0] === "--strict" });
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
