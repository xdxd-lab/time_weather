import { checkFreshness } from "../scripts/check-freshness.mjs";
import assert from "node:assert/strict";
import { it } from "node:test";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPages,
  skyModule,
  validatePages,
} from "../scripts/build-pages.mjs";
import { feeds } from "../scripts/refresh-sky.mjs";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
const home = await read("index.html");
const errorPage = await read("404.html");
const manifest = JSON.parse(await read("manifest.webmanifest"));
const hostile =
  '"}; throw Error(1); // ` ${alert(1)} </script><img onerror=alert(1)> \\';
function load(url) {
  if (url === feeds.nasa) {
    return (
      "<item><title><![CDATA[" +
      hostile +
      "]]></title><link>https://www.nasa.gov/news/</link><pubDate>" +
      new Date().toUTCString() +
      "</pubDate></item>"
    );
  }
  if (url === feeds.weather) {
    return [
      {
        time_tag: new Date().toISOString().slice(0, 19),
        kp: 1,
        observed: "estimated",
      },
    ];
  }
  return {
    results: [
      {
        name: "Launch",
        slug: "launch",
        net: new Date().toISOString(),
        status: { abbrev: "Go" },
      },
    ],
  };
}
async function temporary(ctx) {
  const path = await mkdtemp(join(tmpdir(), "pages-"));
  ctx.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

it("stages only public files, keeps external text inert and refuses to reuse output", async (ctx) => {
  const site = join(await temporary(ctx), "site");
  ctx.mock.method(console, "warn", () => {});
  await buildPages(site, {
    load,
    airRequest: async () => {
      throw new Error("offline");
    },
  });
  const paths = await readdir(site, { recursive: true });
  assert.deepEqual((await readdir(site)).sort(), [
    "404.html",
    "air-freshness.json",
    "air-snapshot.json",
    "assets",
    "docs",
    "freshness.json",
    "index.html",
    "manifest.webmanifest",
    "src",
  ]);
  assert.deepEqual(await readdir(join(site, "docs/images")), [
    "share-card.png",
  ]);
  for (const path of [
    "assets/audio/wind.js",
    "assets/icons/aurora.jpg",
    "assets/css/sky.css",
    "src/main.js",
    "src/trend.js",
    "src/air.js",
    "src/air-cities.js",
    "src/air-data.js",
    "src/ui/air.js",
    "src/sky-data.js",
  ]) {
    assert.ok(paths.includes(path));
  }
  const air = JSON.parse(
    await readFile(join(site, "air-snapshot.json"), "utf8"),
  );
  assert.deepEqual(
    JSON.parse(await readFile(join(site, "air-freshness.json"), "utf8")),
    { updated: air.updated, source: "local" },
  );
  assert.equal(
    await readFile(join(site, "src/air-data.js"), "utf8"),
    await read("src/air-data.js"),
  );
  const code = await readFile(join(site, "src/sky-data.js"), "utf8");
  assert.doesNotMatch(code, /<script|<img|<\/script/i);
  const { default: data } = await import(
    "data:text/javascript," + encodeURIComponent(code)
  );
  assert.equal(
    data.events.find((event) => event.kind === "news").title,
    hostile,
  );
  assert.deepEqual(
    JSON.parse(await readFile(join(site, "freshness.json"), "utf8")),
    { updated: data.updated },
  );
  const invalid = {
    ...data.events[0],
    url: "https://www.nasa.gov.evil.example/",
  };
  assert.throws(
    () => skyModule({ ...data, events: [invalid] }),
    /Invalid story/,
  );
  await assert.rejects(buildPages(site, { load }), { code: "EEXIST" });
  assert.equal(await readFile(join(site, "index.html"), "utf8"), home);
});

it("leaves no deployable directory after incomplete feeds or linked input", async (ctx) => {
  const parent = await temporary(ctx);
  const site = join(parent, "site");
  await assert.rejects(
    buildPages(site, { load: (url) => (url === feeds.nasa ? "" : load(url)) }),
    /Missing sources: nasa/,
  );
  await assert.rejects(readdir(site), { code: "ENOENT" });
  ctx.mock.method(console, "warn", () => {});
  for (const bad of [feeds.weather, feeds.recent, feeds.launches]) {
    await assert.rejects(
      buildPages(site, {
        load: (url) =>
          url === bad
            ? bad === feeds.weather
              ? [{ time_tag: "bad", kp: 0 }]
              : { results: [] }
            : load(url),
      }),
      /Missing sources/,
    );
    await assert.rejects(readdir(site), { code: "ENOENT" });
  }
  await assert.rejects(
    buildPages(site, {
      load: (url) =>
        url === feeds.weather
          ? [{ time_tag: "2001-01-01T00:00:00", kp: 1, observed: "observed" }]
          : load(url),
      airRequest: () => {
        throw new Error("offline");
      },
    }),
    /Missing sources: weather/,
  );
  await assert.rejects(readdir(site), { code: "ENOENT" });
  const source = join(parent, "src");
  await mkdir(source);
  await writeFile(join(parent, "other"), "private");
  await symlink(join(parent, "other"), join(source, "index.html"));
  await assert.rejects(
    buildPages(site, { source, load }),
    /Unsafe Pages asset/,
  );
  await assert.rejects(readdir(site), { code: "ENOENT" });
});

it("rejects changed CSP, project root, unlisted assets and broken deep 404s", () => {
  for (const args of [
    [home.replace("script-src 'self'", "script-src *"), errorPage, manifest],
    [home, errorPage.replace("default-src", "script-src"), manifest],
    [
      home,
      errorPage.replace("/time_weather/assets", "/other/assets"),
      manifest,
    ],
    [home, errorPage + "<script></script>", manifest],
    [home.replace("src/main.js", "src/private.js"), errorPage, manifest],
    [home, errorPage, { ...manifest, scope: "/" }],
    [home, errorPage, { ...manifest, icons: [{ src: "/icon.png" }] }],
  ]) {
    assert.throws(() => validatePages(...args), /Pages|404/);
  }
});

it("keeps the Pages recipe usable after copying it to workflows", async () => {
  const yaml = await read("docs/templates/sky-pages.yml");
  assert.match(yaml, /branches: \[main\]/);
  assert.match(yaml, /workflow_dispatch:/);
  assert.match(yaml, /cron: "17 \* \* \* \*"/);
  assert.doesNotMatch(
    yaml,
    /pull_request|contents: write|continue-on-error|git push/,
  );
  assert.match(yaml, /persist-credentials: false/);
  assert.match(yaml, /path: _site\//);
  assert.match(yaml, /needs: build/);
  assert.match(yaml, /if: failure\(\)/);
  const [pipeline, published] = yaml.split("\n  published-air:");
  const [build, deploy] = pipeline.split("\n  deploy:");
  assert.match(build, /air_marker=\$\(sha256sum _site\/air-freshness.json/);
  assert.match(
    published,
    /needs: \[build, deploy\]\s+if: needs.build.outputs.air_ok == 'true'/,
  );
  assert.match(published, /contents: read/);
  assert.doesNotMatch(published, /: write|deploy-pages|air-data\.js/);
  assert.match(published, /needs.build.outputs.air_marker/);
  assert.match(published, /--max-redirs 0 --max-time 15 --max-filesize/);
  assert.match(
    published,
    /fetch_json 1024 air-freshness.json[^]*sha256sum[^]*EXPECTED[^]*fetch_json 65536 air-snapshot.json[^]*--air --snapshot/,
  );
  assert.doesNotMatch(build, /pages: write|id-token: write/);
  assert.doesNotMatch(deploy, /checkout|npm/);
  for (const job of [build, deploy]) {
    assert.match(job, /commits\/main.*GITHUB_SHA/);
  }
  assert.match(build, /npm run check:freshness < _site\/freshness.json/);
  assert.match(
    build,
    /if npm run check:air -- --snapshot _site\/air-snapshot.json < _site\/air-freshness.json; then/,
  );
  assert.match(
    deploy,
    /air-monitor:\s+needs: build\s+if: needs.build.outputs.air_ok != 'true'/,
  );
  assert.match(deploy, /^\s+needs: build\s+runs-on:/);
  assert.match(deploy, /needs\.build\.outputs\.updated/);
  assert.match(deploy, /age >= 0 && age <= 10800000/);
  assert.match(deploy, /pages: write\s+id-token: write/);
  for (const [, action] of yaml.matchAll(/uses: (\S+)/g)) {
    assert.match(action, /^actions\/[a-z-]+@[a-f0-9]{40}$/);
  }
});

it("checks only bounded timestamp JSON and alerts beyond three hours", async () => {
  const now = Date.now();
  const edge = now - 3 * 3600000;
  assert.equal(
    await checkFreshness(['{"updated":', edge + "}"], now),
    new Date(edge).toISOString(),
  );
  for (const text of [
    "",
    "export default {}",
    "<html>",
    " ".repeat(1025),
    "null",
    JSON.stringify({ updated: now, extra: true }),
    ...[now + 1, edge - 1, "today", 0].map((updated) =>
      JSON.stringify({ updated }),
    ),
  ]) {
    await assert.rejects(checkFreshness([text], now));
  }
});
