import { expect, test } from "@playwright/test";
import {
  forecastResponse,
  geocodingResponse,
} from "../tests/helpers/fixtures.js";
const now = Date.parse("2026-11-19T02:45:00Z");
const scheduled = {
  category: "space",
  kind: "scheduled",
  source: "The Space Devs",
  url: "https://spacelaunchnow.app/launch/sample/",
  time: now + 7200000,
  end: now + 7500000,
  region: "Test Range",
  title: "Launch with a very long title " + "ABCDEFG".repeat(12),
};
const peak = {
  category: "astro",
  kind: "almanac",
  title: "流星雨",
  time: now - 1000,
  end: now + 1000,
  region: "北半球",
  source: "IMO",
  url: "https://www.imo.net/files/data/calendar/cal2027.pdf",
};
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(now);
  await page.route(
    (url) => url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  );
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) => {
    const data = forecastResponse();
    if (
      new URL(route.request().url()).searchParams.get("latitude") === "35.69"
    ) {
      data.timezone = "Asia/Tokyo";
      data.current.time = "2026-11-19T11:45";
      data.current.is_day = 0;
      data.current.weather_code = 71;
    }
    return route.fulfill({ json: data });
  });
  await page.route("https://geocoding-api.open-meteo.com/**", (route) =>
    route.fulfill({ json: geocodingResponse() }),
  );
  await page.route("**/src/sky-data.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body:
        "export default " +
        JSON.stringify({
          updated: now,
          events: [peak, scheduled],
          incomplete: ["weather"],
        }),
    }),
  );
});

test("hour cards and keyboard chart share selection and reset with the city", async ({
  page,
}) => {
  await page.goto("./");
  const chart = page.locator("#trend-plot");
  const strip = page.locator("#hourly-list");
  await expect(chart).toHaveAttribute("aria-valuetext", /10:45.*17°.*10%/);
  await strip.press("ArrowRight");
  await expect(chart).toHaveAttribute("aria-valuenow", "1");
  await chart.press("End");
  await expect(strip.getByRole("option", { selected: true })).toHaveText(
    /09:00/,
  );
  await expect(page.locator("#trend-reading")).toContainText("明天09:00");
  await expect(page.locator("#temperature")).toHaveText("17°");
  await expect(chart).toBeFocused();
  await page.locator("#search-input").fill("Tokyo");
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();
  await expect(page.locator("body")).toHaveAttribute("data-sky", "snow");
  await expect(page.locator("body")).toHaveAttribute("data-daylight", "night");
  await expect(page.locator("#sky")).toHaveAttribute(
    "data-timezone",
    "Asia/Tokyo",
  );
  await expect(page.locator(".sky-lead")).toContainText("Asia/Tokyo");
  await expect(chart).toHaveAttribute("aria-valuenow", "0");
  await expect(strip.getByRole("option", { selected: true })).toBeInViewport();
});

test("landscape respects local toggle and OS reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("./");
  const toggle = page.locator("#motion-toggle");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.press("Space");
  await expect(page.locator(".cloud-bank")).toHaveCSS("animation-name", "none");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.press("Enter");
  await expect(page.locator(".cloud-bank")).toHaveCSS(
    "animation-name",
    "drift",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(toggle).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator(".cloud-bank")).toHaveCSS("animation-name", "none");
});

test("shows local observing estimates, and clears missing cloud data", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.locator("#moon-rise")).toHaveText(/13:1[0-9]/);
  await expect(page.locator("#moon-set")).toHaveText(/00:3[0-9]/);
  await expect(page.locator("#moon-phase")).toHaveText("盈凸月");
  await expect(page.locator("#observing-factors")).toContainText("雲量 23%");
  await expect(page.locator("#orbit-sunrise")).toHaveText("06:13");
  const data = forecastResponse();
  delete data.hourly.cloud_cover;
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: data }),
  );
  await page.locator("#refresh-button").click();
  await expect(page.locator("#observing-hour")).toContainText("預報資料不足");
  await expect(page.locator("#observing-factors")).toBeEmpty();
});

test.describe("touch and narrow layout", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 660 } });
  test("selects by touch and brings a long journal summary into view", async ({
    page,
  }) => {
    await page.goto("./");
    await page.locator(".hour").nth(2).tap();
    const chart = page.locator("#trend-plot");
    await expect(chart).toHaveAttribute("aria-valuenow", "2");
    await chart.tap({ position: { x: 1, y: 12 } });
    await expect(chart).toHaveAttribute("aria-valuenow", "0");
    await expect(page.locator(".sky-stale")).toContainText("部分來源");
    await expect(page.locator(".sky-row").first()).toContainText("極大時段");
    await page.locator(".sky-row").last().tap();
    await expect(page.locator(".sky-feature")).toBeFocused();
    await expect(page.locator(".sky-art")).toHaveAttribute(
      "src",
      "assets/icons/satellite.jpg",
    );
    await expect(page.locator(".sky-feature h3")).toHaveText(scheduled.title);
    await expect(page.locator(".sky-desc")).toBeInViewport();
    expect(
      await page
        .locator(".sky-row strong")
        .last()
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
    await page.getByRole("button", { name: "氣象奇景" }).tap();
    await expect(page.locator(".sky-feature")).toContainText("目前來源沒有");
    await expect(page.locator(".sky-art")).toHaveAttribute(
      "src",
      "assets/icons/aurora.jpg",
    );
  });
});

test("journal failure leaves weather and the clock usable", async ({
  page,
}) => {
  await page.route("**/src/sky-data.js", (route) => route.abort());
  await page.goto("./");
  await expect(page.locator(".sky-content")).toContainText("無法載入");
  await expect(page.locator("#temperature")).toHaveText("17°");
  await expect(page.locator("#clock-time")).toHaveText("10:45:00");
});

test("audio stays opt-in and keyboard accessible and handles a missing track", async ({
  page,
}) => {
  const requests = [];
  await page.route("**/assets/audio/*.js", (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto("./");
  const trigger = page.locator(".sound-trigger");
  await trigger.press("Enter");
  const dialog = page.getByRole("dialog", { name: "自然音景" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".sound-track")).toHaveCount(5);
  const volume = dialog.getByRole("slider");
  await expect(volume).toHaveValue("10");
  await volume.press("End");
  await expect(volume).toHaveValue("25");
  await dialog.locator(".sound-track").nth(1).click();
  expect(requests).toEqual([]);
  await dialog.locator(".sound-play").click();
  await expect(dialog.getByRole("status")).toContainText("無法播放");
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatch(/water\.js$/);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute("data-playing", "false");
});

test("defers journal artwork until near viewport and reloads it after rerender", async ({
  page,
}) => {
  const imageRequests = [];
  await page.route("**/assets/icons/*.jpg", async (route) => {
    imageRequests.push(new URL(route.request().url()).pathname);
    await route.fulfill({
      status: 200,
      contentType: "image/jpeg",
      body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    });
  });
  await page.addInitScript(() => {
    const NativeObserver = window.IntersectionObserver;
    window.__observerInstances = [];
    window.IntersectionObserver = class extends NativeObserver {
      constructor(callback, options) {
        super(callback, options);
        window.__observerInstances.push({ observer: this, options });
      }
    };
  });
  await page.goto("./");
  const art = page.locator(".sky-art");
  await expect(art).toHaveAttribute("data-src", /observatory\.jpg$/);
  await expect(art).not.toHaveAttribute("src", /\.jpg$/);
  expect(imageRequests).toEqual([]);
  const options = await page.evaluate(
    () => window.__observerInstances.at(-1).options,
  );
  expect(options.rootMargin).toBe("180px");
  await page.evaluate(() => {
    const { observer } = window.__observerInstances.at(-1);
    const image = document.querySelector(".sky-art");
    observer.takeRecords();
    observer.rootMargin;
    window.__observerInstances.at(-1).observer.disconnect();
    image.src = image.dataset.src;
  });
  await expect(art).toHaveAttribute("src", /observatory\.jpg$/);
  await expect.poll(() => imageRequests.length).toBe(1);
  await page.locator(".sky-filter").nth(2).click();
  await expect(art).toHaveAttribute("data-src", /aurora\.jpg$/);
});

test("loads journal cover without IntersectionObserver", async ({ page }) => {
  await page.addInitScript(() => {
    window.IntersectionObserver = undefined;
  });
  await page.goto("./");
  await expect(page.locator(".sky-art")).toHaveAttribute(
    "src",
    /observatory\.jpg$/,
  );
});
