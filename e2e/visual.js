import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";
import {
  test,
  expectForecastRendered,
  fixedTime as now,
} from "./weather-fixture.js";

const variants = [
  [320, 900, "dark"],
  [390, 844, "dark"],
  [820, 1000, "light"],
  [1440, 1000, "light"],
];

async function mockSnapshots(page, baseURL) {
  const air = {
    updated: now,
    start: Math.floor(now / 3600000) * 3600000,
    cities: {
      "geo-1668341": { aqi: Array(48).fill(72), pm25: Array(48).fill(19.5) },
    },
  };
  const sky = {
    updated: now,
    events: [
      {
        category: "astro",
        kind: "almanac",
        title: "流星雨",
        region: "北半球",
        source: "IMO",
        url: "https://www.imo.net/",
        time: now - 1000,
        end: now + 1000,
      },
    ],
  };
  for (const [name, data] of Object.entries({ air, sky })) {
    await page.route(new URL(`src/${name}-data.js`, baseURL).href, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: "export default " + JSON.stringify(data),
      }),
    );
  }
}

async function capture(page, path) {
  await page.goto("./");
  await expectForecastRendered(page);
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await expect(page.locator("#temperature")).toHaveText("17°");
  await expect(page.locator("#air-aqi")).toHaveText("72");
  await expect(page.locator("#sky-headline")).toContainText("流星雨");
  // Trigger the lazy cover before taking the full-page image.
  const art = page.locator(".sky-art");
  await art.scrollIntoViewIfNeeded();
  await expect(art).toHaveAttribute("src", /observatory\.jpg$/);
  await page.mouse.move(0, 0);
  const overflow = await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    await document.fonts.ready;
    await Promise.all(
      [...document.images]
        .filter((img) => img.src || img.currentSrc)
        .map((img) => img.decode()),
    );
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    return document.documentElement.scrollWidth - innerWidth;
  });
  expect(overflow).toBe(0);
  const search = page.locator("#search-input");
  await search.blur();
  await expect(search).toBeVisible();
  const box = await search.boundingBox();
  const image = await page.screenshot({
    path,
    fullPage: true,
    animations: "disabled",
    caret: "hide",
  });
  return { image, box };
}

// Decode in Chromium so PNG compression and metadata never affect equality.
async function comparePixels({ before, after, edge }) {
  async function decode(encoded) {
    const image = new Image();
    image.src = "data:image/png;base64," + encoded;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  }
  const a = await decode(before);
  const b = await decode(after);
  const { width, height } = b;
  if (a.width !== width || a.height !== height) {
    return { expected: [a.width, a.height], actual: [width, height] };
  }
  let changed = 0;
  let masked = 0;
  let first;
  for (let i = 0; i < b.data.length; i += 4) {
    let delta = 0;
    for (let c = i; c < i + 4; c++) {
      delta = Math.max(delta, Math.abs(a.data[c] - b.data[c]));
    }
    if (!delta) continue;
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    // TW-020: only tiny rounding noise at the 820px search field's top edge.
    if (
      edge &&
      delta === 1 &&
      y === Math.floor(edge.y) &&
      x >= edge.x &&
      x < edge.x + edge.width &&
      masked < 24
    ) {
      masked++;
      continue;
    }
    changed++;
    first ??= { x, y, delta };
  }
  return { width, height, changed, masked, first };
}

for (const [width, height, colorScheme] of variants) {
  const name = `${width}-${colorScheme}`;
  test.describe(name, () => {
    test.use({ viewport: { width, height }, colorScheme });
    test("Taipei", async ({ page, browser, baseURL }, info) => {
      await mockSnapshots(page, baseURL);
      const first = await capture(page, info.outputPath(`${name}.png`));
      const second = await capture(page, info.outputPath("round2.png"));
      expect(second.box).toEqual(first.box);
      const edge = width === 820 ? first.box : null;
      async function compare(label, before, after) {
        const result = await page.evaluate(comparePixels, {
          before: before.toString("base64"),
          after: after.toString("base64"),
          edge,
        });
        console.info(name, browser.version(), label, JSON.stringify(result));
        expect(result, label).toMatchObject({ changed: 0 });
      }
      await compare("repeat", first.image, second.image);
      if (info.project.ignoreSnapshots) return;
      const file = join(
        import.meta.dirname,
        "baselines",
        process.platform + "-" + process.arch,
        name + ".png",
      );
      const baseline = await readFile(file);
      await compare("baseline", baseline, first.image);
      await compare("baseline round 2", baseline, second.image);
    });
  });
}

// Exercise the actual PNG decoder and both sides of the mask limits.
test("pixel comparison preserves changes outside the search edge allowance", async ({
  page,
}) => {
  const { before, after, resized } = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 820;
    canvas.height = 3;
    const png = () => canvas.toDataURL().split(",")[1];
    const ctx = canvas.getContext("2d");
    ctx.fillRect(0, 0, 820, 3);
    const before = png();
    ctx.fillStyle = "#010000";
    ctx.fillRect(2, 1, 25, 1); // One over budget.
    ctx.fillRect(0, 1, 1, 1); // Left of the field.
    ctx.fillRect(1, 2, 1, 1); // Inside the field, below its edge.
    ctx.fillStyle = "#020000";
    ctx.fillRect(1, 1, 1, 1); // Too large a channel change.
    const after = png();
    canvas.height = 4;
    return { before, after, resized: png() };
  });
  const edge = { x: 1, y: 1, width: 26 };
  const diff = (image, box) =>
    page.evaluate(comparePixels, { before, after: image, edge: box });
  // Only the two-level change lies on this narrow edge. A spare budget
  // must not hide it or either adjacent one-level change.
  expect(await diff(after, { ...edge, width: 1 })).toMatchObject({
    changed: 28,
    masked: 0,
  });
  expect(await diff(after, edge)).toMatchObject({
    changed: 4,
    masked: 24,
    first: { x: 0, y: 1, delta: 1 },
  });
  expect(await diff(after, null)).toMatchObject({ changed: 28, masked: 0 });
  expect(await diff(resized, edge)).toEqual({
    expected: [820, 3],
    actual: [820, 4],
  });
});
