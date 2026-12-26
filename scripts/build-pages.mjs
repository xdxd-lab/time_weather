// Only the generated module may contain feed data. Never stage the checkout.
import { lstat, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  checkSnapshot,
  refresh,
  download,
  feeds,
  parseLaunches,
} from "./refresh-sky.mjs";
import { stageAir } from "./pages-air.mjs";
import { selectStories } from "../src/sky.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = [
  "index.html",
  "404.html",
  "manifest.webmanifest",
  "docs/images/share-card.png",
  "assets/css/app.css",
  "assets/css/landscape.css",
  "assets/css/sky.css",
  ...["forest", "insects", "nature", "water", "wind"].map(
    (name) => "assets/audio/" + name + ".js",
  ),
  ...[
    "apple-touch-icon.png",
    "aurora.jpg",
    "icon-192.png",
    "icon-512.png",
    "icon-maskable-512.png",
    "icon.svg",
    "observatory.jpg",
    "satellite.jpg",
  ].map((name) => "assets/icons/" + name),
  ...[
    "air",
    "air-cities",
    "ui/air",
    "api/forecast",
    "api/geocoding",
    "api/http",
    "api/validate",
    "app",
    "astronomy",
    "config",
    "errors",
    "favorites-layout",
    "format",
    "geolocation",
    "i18n",
    "main",
    "sky",
    "sounds",
    "storage",
    "trend",
    "ui/dom",
    "ui/icons",
    "ui/interaction",
    "ui/orbit",
    "ui/search",
    "ui/view",
    "weather-codes",
  ].map((name) => "src/" + name + ".js"),
];
const policy =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src https://api.open-meteo.com https://geocoding-api.open-meteo.com; manifest-src 'self'; base-uri 'none'; form-action 'none'";

export function validatePages(home, missing, manifest) {
  for (const html of [home, missing]) {
    if (
      html.match(
        /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i,
      )?.[1] !== policy
    ) {
      throw new Error("Unexpected Pages CSP");
    }
  }
  if (
    !home.includes(
      'rel="canonical" href="https://xdxd-lab.github.io/time_weather/"',
    ) ||
    !missing.includes('href="/time_weather/"') ||
    /<script/i.test(missing) ||
    [manifest.start_url, manifest.scope, manifest.id].some(
      (path) => path !== "./",
    )
  ) {
    throw new Error("Invalid Pages root or 404");
  }
  const links = (html) =>
    Array.from(html.matchAll(/(?:src|href)="([^"]+)"/g), (match) => match[1]);
  for (const path of links(missing)) {
    if (
      path !== "/time_weather/" &&
      !(
        path.startsWith("/time_weather/") &&
        files.includes(path.slice("/time_weather/".length))
      )
    ) {
      throw new Error("Invalid 404 asset");
    }
  }
  for (const path of [
    ...links(home).filter((path) => !/^(https:\/\/|#)/.test(path)),
    ...manifest.icons.map((icon) => icon.src),
  ]) {
    if (!files.includes(path)) {
      throw new Error("Asset missing from Pages allowlist: " + path);
    }
  }
}

export function skyModule(data) {
  checkSnapshot(data);
  for (const event of data.events) {
    if (
      !Number.isSafeInteger(event.time) ||
      !Number.isSafeInteger(event.end) ||
      !selectStories([event], event.time, "all").length
    ) {
      throw new Error("Invalid story in Pages snapshot");
    }
  }
  // A JSON string literal keeps even quotes, backticks and line breaks inert.
  const literal = JSON.stringify(JSON.stringify(data)).replaceAll(
    "<",
    "\\u003c",
  );
  return "export default JSON.parse(" + literal + ");\n";
}

async function readAsset(source, path) {
  let file = source;
  for (const part of path.split("/")) {
    file = join(file, part);
    const info = await lstat(file);
    if (
      info.isSymbolicLink() ||
      (!info.isDirectory() && (!info.isFile() || info.nlink !== 1))
    ) {
      throw new Error("Unsafe Pages asset: " + path);
    }
  }
  return readFile(file);
}

export async function buildPages(
  output,
  { source = root, load = download, airRequest = fetch } = {},
) {
  // Refuse to merge into an existing directory or follow a destination link.
  await mkdir(output);
  try {
    for (const path of files) {
      const target = join(output, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, await readAsset(source, path), { flag: "wx" });
    }
    const read = (path) => readFile(join(output, path), "utf8");
    validatePages(
      await read("index.html"),
      await read("404.html"),
      JSON.parse(await read("manifest.webmanifest")),
    );
    await refresh({
      strict: true,
      async load(url) {
        const body = await load(url);
        // A quiet geomagnetic forecast is valid. A malformed feed is not.
        if (
          url === feeds.weather &&
          !body.some(
            (row) =>
              Number.isFinite(Date.parse(row.time_tag + "Z")) &&
              Number.isFinite(row.kp) &&
              row.kp >= 0 &&
              row.kp <= 9 &&
              ["predicted", "observed", "estimated"].includes(row.observed),
          )
        ) {
          throw new Error("Invalid forecast");
        }
        if (
          (url === feeds.recent || url === feeds.launches) &&
          !parseLaunches(body).length
        ) {
          throw new Error("Empty launch feed");
        }
        return body;
      },
      async save(data) {
        await writeFile(join(output, "src/sky-data.js"), skyModule(data), {
          flag: "wx",
        });
        await writeFile(
          join(output, "freshness.json"),
          JSON.stringify({ updated: data.updated }),
          { flag: "wx" },
        );
      },
    });
    await stageAir(output, {
      request: airRequest,
      readLocal: async () =>
        (await readAsset(source, "src/air-data.js")).toString("utf8"),
    });
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await buildPages(join(root, "_site"));
}
