/**
 * Contract tests between index.html and the scripts. They catch a renamed id,
 * an inline script or a missing CSP host without starting a browser.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import { DEFAULT_FORECAST_URL } from "../src/api/forecast.js";
import { DEFAULT_GEOCODING_URL } from "../src/api/geocoding.js";
import { APP_CONFIG } from "../src/config.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const html = await read("../index.html");

describe("404.html", () => {
  it("uses the same CSP and anchors its links at the Pages project root", async () => {
    const page = await read("../404.html");
    const policy = /Content-Security-Policy"\s+content="([^"]+)"/;
    assert.equal(page.match(policy)?.[1], html.match(policy)?.[1]);
    assert.doesNotMatch(page, /<script|<style|\sstyle=/i);
    assert.match(page, /href="\/time_weather\/"/);
    for (const [, path] of page.matchAll(/(?:src|href)="([^"]+)"/g)) {
      assert.ok(path.startsWith("/time_weather/"));
    }
  });
});

describe("index.html", () => {
  it("publishes the canonical Pages URL and a matching 1200 × 630 PNG preview", async () => {
    const home = "https://xdxd-lab.github.io/time_weather/";
    const image = "docs/images/share-card.png";
    const metadata = new Map(
      Array.from(
        html.matchAll(
          /<meta\s+(?:name|property)="([^"]+)"\s+content="([^"]+)"/g,
        ),
        ([, key, value]) => [key, value],
      ),
    );
    assert.ok(html.includes(`<link rel="canonical" href="${home}"`));
    assert.equal(metadata.get("og:url"), home);
    assert.equal(metadata.get("og:image"), new URL(image, home).href);
    assert.equal(metadata.get("og:image:type"), "image/png");
    assert.match(metadata.get("og:image:alt") ?? "", /Time Weather/);
    assert.equal(metadata.get("twitter:card"), "summary_large_image");
    for (const name of ["description", "og:description"]) {
      assert.match(metadata.get(name) ?? "", /收藏城市/);
    }
    const png = await readFile(new URL(`../${image}`, import.meta.url));
    assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(png.toString("ascii", 12, 16), "IHDR");
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    assert.deepEqual([width, height], [1200, 630]);
    assert.equal(metadata.get("og:image:width"), String(width));
    assert.equal(metadata.get("og:image:height"), String(height));
  });

  it("contains every element the scripts look up by id", async () => {
    const sources = await Promise.all(
      ["../src/app.js", "../src/ui/view.js"].map(read),
    );
    const ids = sources.flatMap((source) =>
      [...source.matchAll(/requireElement\(\s*"([^"]+)"/g)].map((m) => m[1]),
    );
    assert.ok(ids.length > 20, "found the lookups");
    for (const id of ids) {
      assert.match(html, new RegExp(`id="${id}"`), `#${id} exists`);
    }
  });

  it("allows exactly the API hosts the app calls", () => {
    const csp = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1];
    assert.ok(csp, "has a CSP meta tag");
    for (const url of [
      DEFAULT_FORECAST_URL,
      DEFAULT_GEOCODING_URL,
      APP_CONFIG.forecastUrl,
      APP_CONFIG.geocodingUrl,
    ]) {
      assert.ok(csp.includes(new URL(url).origin), `connect-src ${url}`);
    }
    assert.match(csp, /script-src 'self';/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  });

  it("has no inline scripts, inline styles or style attributes", () => {
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
    assert.doesNotMatch(html, /<style[\s>]/);
    assert.doesNotMatch(html, /\sstyle="/);
  });

  it("labels weather panels and keeps decorative artwork out of announcements", () => {
    for (const id of [
      "place-name",
      "conditions-title",
      "hourly-title",
      "daily-title",
    ]) {
      assert.match(html, new RegExp(`aria-labelledby="${id}"`));
      assert.match(html, new RegExp(`id="${id}"`));
    }
    assert.match(html, /class="hero-art" aria-hidden="true"/);
    assert.match(html, /aria-describedby="hourly-hint"/);
    assert.match(html, /id="hourly-hint"/);
  });

  it("credits Open-Meteo (CC BY 4.0) and GeoNames next to the data", () => {
    assert.match(html, /href="https:\/\/open-meteo\.com\/"/);
    assert.match(html, /creativecommons\.org\/licenses\/by\/4\.0/);
    assert.match(html, /href="https:\/\/www\.geonames\.org\/"/);
  });

  it("uses only relative asset paths, so it works under /time_weather/", () => {
    for (const [, path] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      assert.ok(
        /^(https?:|#)/.test(path) || !path.startsWith("/"),
        `${path} is relative`,
      );
    }
  });

  it("preloads exactly the modules main.js imports", async () => {
    /** @type {Set<string>} */
    const graph = new Set();
    /** @param {string} path Relative to the repository root. */
    const visit = async (path) => {
      if (graph.has(path)) return;
      graph.add(path);
      const source = await read(`../${path}`);
      for (const [, specifier] of source.matchAll(
        /^(?:import|export)\b[^;]*?\bfrom\s+"(\.[^"]+)"/gm,
      )) {
        await visit(new URL(specifier, `file:///${path}`).pathname.slice(1));
      }
    };
    await visit("src/main.js");
    graph.delete("src/main.js");
    const preloaded = [
      ...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g),
    ].map((match) => match[1]);
    assert.deepEqual(preloaded.toSorted(), [...graph].toSorted());
  });

  it("ships every icon the manifest and page reference", async () => {
    const manifest = JSON.parse(await read("../manifest.webmanifest"));
    const theme = /name="theme-color"\s+content="([^"]+)"/.exec(html)?.[1];
    assert.equal(manifest.theme_color, theme, "manifest matches the page");
    assert.ok(
      manifest.icons.some((icon) => icon.purpose === "maskable"),
      "has a maskable icon for Android launchers",
    );
    const touch = /rel="apple-touch-icon" href="([^"]+)"/.exec(html)?.[1];
    for (const src of [...manifest.icons.map((icon) => icon.src), touch]) {
      assert.ok(src, "icon path present");
      await assert.doesNotReject(read(`../${src}`), `${src} exists`);
    }
  });
});
