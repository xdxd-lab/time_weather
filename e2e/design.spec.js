import { expect, test } from "@playwright/test";
import { forecastResponse } from "../tests/helpers/fixtures.js";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-19T02:45:00Z"));
  await page.route(
    (url) => url.protocol.startsWith("http") && url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  );
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: forecastResponse() }),
  );
});

test("expands forecast details with the keyboard and linkless disclosure", async ({
  page,
}) => {
  await page.goto("./");
  const first = page.locator("#daily-list .day-toggle").first();
  const summary = first.locator("summary");
  await expect(summary).toContainText("今天");
  await expect(first.locator(".day-details")).toBeHidden();

  await summary.focus();
  await summary.press("Enter");
  await expect(first).toHaveAttribute("open", "");
  await expect(first.getByText("日出", { exact: true })).toBeVisible();
  await expect(first.getByText("最高紫外線", { exact: true })).toBeVisible();
  await expect(summary).toBeFocused();

  await summary.press("Space");
  await expect(first.locator(".day-details")).toBeHidden();
});

test("uses the current reading for Now, its icon and the trend", async ({
  page,
}) => {
  const data = forecastResponse();
  data.current.temperature_2m = 28.6;
  data.current.weather_code = 0;
  data.current.is_day = 0;
  data.hourly.temperature_2m[10] = -12;
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: data }),
  );
  await page.goto("./");
  const now = page.locator(".hour").first();
  await expect(page.locator("#temperature")).toHaveText("29°");
  await expect(now.locator(".hour-temp")).toHaveText("29°");
  await expect(now.locator(".wi-moon")).toHaveCount(1);
  await expect(now.locator(".hour-pop")).toContainText("10%");
  await expect(page.locator("#hourly-trend-range")).toHaveText(
    "最高 29°・最低 15°",
  );
  await expect(page.locator("#hourly-trend-line")).toHaveAttribute(
    "d",
    /^M0\.00 6\.00 /,
  );
});

test("draws an hourly temperature trend and hides it without enough readings", async ({
  page,
}) => {
  await page.goto("./");
  await expect(page.locator("#hourly-trend")).toBeVisible();
  await expect(page.locator("#hourly-trend-range")).toContainText(
    "最高 24°・最低 15°",
  );
  await expect(page.locator("#hourly-trend-line")).toHaveAttribute("d", /^M/);
  await expect(page.locator("#hourly-trend-times span")).toHaveText([
    "10:45",
    "22:00",
    "09:00",
  ]);

  const incomplete = forecastResponse();
  incomplete.hourly.temperature_2m = incomplete.hourly.time.map(() => null);
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: incomplete }),
  );
  await page.locator("#refresh-button").click();
  await expect(page.locator("#hourly-trend")).toBeHidden();
});

test("pages through hours and disables controls at each end", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  const list = page.locator("#hourly-list");
  const prev = page.getByRole("button", { name: "查看較早時段" });
  const next = page.getByRole("button", { name: "查看較晚時段" });
  await expect(next).toBeEnabled();
  await expect(prev).toBeDisabled();
  await expect(next).toHaveCSS("width", "44px");
  await expect(list).toHaveCSS("scroll-behavior", "auto");
  await next.click();
  await expect(prev).toBeEnabled();
  const offset = await list.evaluate((el) => el.scrollLeft);
  expect(offset).toBeGreaterThan(0);
  await prev.press("Enter");
  await expect(prev).toBeDisabled();
  await list.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(next).toBeDisabled();
  await prev.click();
  await expect(next).toBeEnabled();

  // Refreshing with just two remaining hours should leave no scrolling.
  const short = forecastResponse();
  short.hourly.time = short.hourly.time.slice(0, 12);
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: short }),
  );
  await page.locator("#refresh-button").click();
  await expect(page.locator("#hourly-trend-times span")).toHaveText([
    "10:45",
    "11:00",
  ]);
  await expect(next).toBeDisabled();
  await expect(prev).toBeDisabled();
  await expect(list).toHaveAccessibleDescription("");
});

test("keeps keyboard focus when hourly paging reaches the end", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  const next = page.locator("#hourly-next");
  const prev = page.locator("#hourly-prev");
  await expect(next).toBeEnabled();
  await next.focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("Enter");
  await expect(next).toBeDisabled();
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Shift+Tab");
  await expect(prev).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(next).toBeEnabled();
});

test("marks midnight in the forecast location without adding a row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.clock.setFixedTime(new Date("2026-11-19T14:45:00Z"));
  const data = forecastResponse({
    timezone: "Asia/Tokyo",
    utc_offset_seconds: 32400,
  });
  data.current.time = "2026-11-19T23:45";
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: data }),
  );
  await page.goto("./");
  const labels = page.locator(".hour-time");
  await expect(labels.nth(1)).toHaveText("明天0時");
  await expect(labels.nth(2)).toHaveText("01:00");
  await expect(labels.nth(1)).toHaveAttribute("datetime", "2026-11-20T00:00");
  const midnight = await labels.nth(1).boundingBox();
  expect(midnight.height).toBe((await labels.nth(2).boundingBox()).height);
  expect(midnight.width).toBeLessThanOrEqual(52);

  // Exercise wider glyphs and spacing even on hosts with narrow system fonts.
  await labels.nth(1).evaluate((label) => {
    label.style.fontFamily = "monospace";
    label.style.letterSpacing = "1px";
  });
  const wide = await labels.nth(1).boundingBox();
  expect(wide.height).toBe(midnight.height);
  expect(wide.width).toBeLessThanOrEqual(52);
});

for (const colorScheme of ["light", "dark"]) {
  test(`shows four day details and a distinct track at 820px in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 820, height: 920 });
    await page.goto("./");
    const day = page.locator(".day-toggle").first();
    const row = day.locator("summary");
    const track = day.locator(".range");
    const background = () =>
      track.evaluate((el) => getComputedStyle(el).backgroundColor);
    await page.mouse.move(0, 0);
    const initial = await background();
    await row.hover();
    const active = await background();
    expect(active).not.toBe(initial);
    await row.click();
    await page.mouse.move(0, 0);
    await expect(track).toHaveCSS("background-color", active);
    const tops = await day
      .locator(".day-details > div")
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().top),
      );
    expect(tops).toHaveLength(4);
    expect(new Set(tops).size).toBe(1);
  });
}

test.describe("touch forecast", () => {
  test.use({ hasTouch: true });
  for (const width of [320, 360, 390]) {
    test(`reserves space for trend times and keeps the swipe hint at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const { promise, resolve } = Promise.withResolvers();
      await page.route(
        "https://api.open-meteo.com/v1/forecast?**",
        async (route) => {
          await promise;
          await route.fallback();
        },
      );
      await page.goto("./");
      const card = page.locator(".hourly-card");
      try {
        await expect(page.locator(".hourly-swipe")).toBeHidden();
        await expect(page.locator(".hourly-controls")).toBeHidden();
        await expect(page.locator("#status")).toContainText("改為顯示台北");
        const before = await card.boundingBox();
        resolve();
        await expect(page.locator("#hourly-trend-times span")).toHaveCount(3);
        await expect(page.locator(".hourly-swipe")).toBeVisible();
        await expect(page.locator("#hourly-list")).toHaveAccessibleDescription(
          /方向鍵/,
        );
        expect(await card.boundingBox()).toEqual(before);
      } finally {
        resolve();
      }
    });
  }
});

test("keeps offline status and the fallback reason on two lines at 320px", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("./");
  await expect(page.locator(".hour")).toHaveCount(24);
  const before = await page.locator(".hourly-card").boundingBox();
  await context.setOffline(true);
  const status = page.locator("#status");
  await expect(status).toContainText("目前離線");
  await expect(status).toContainText("改為顯示台北");
  const lines = await status.evaluate((node) =>
    Math.round(
      node.clientHeight / parseFloat(getComputedStyle(node).lineHeight),
    ),
  );
  expect(lines).toBe(2);
  expect(await page.locator(".hourly-card").boundingBox()).toEqual(before);
});

for (const width of [320, 360, 390]) {
  test(`keeps the full rain icon and extreme temperatures apart at ${width}px`, async ({
    page,
  }) => {
    const data = forecastResponse();
    data.daily.temperature_2m_min[0] = -12;
    data.daily.temperature_2m_max[0] = 104;
    await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
      route.fulfill({ json: data }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./");
    const row = page.locator(".day-summary").first();
    await expect(row.locator(".day-pop")).toContainText("100%");
    const drop = await row.locator(".droplet").boundingBox();
    expect(drop?.width).toBe(10);
    const fits = await row.evaluate((summary) => {
      const cells = Array.from(summary.children);
      return cells.every((cell, index) => {
        const next = cells[index + 1] ?? summary;
        const edge = next.getBoundingClientRect();
        return (
          cell.scrollWidth <= cell.clientWidth &&
          cell.getBoundingClientRect().right <=
            (next === summary ? edge.right : edge.left)
        );
      });
    });
    expect(fits).toBe(true);
  });
}

test("aligns desktop cards and keeps pressure and wind on one line", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 960 });
  await page.goto("./");
  await expect(page.locator("#daily-list .day")).toHaveCount(7);
  await expect(page.locator("#place-region")).toHaveText("台北市・台灣");
  await expect(page.locator(".conditions-card")).toContainText(
    "今日最高紫外線指數",
  );
  for (const selector of ["#detail-pressure", "#detail-wind"]) {
    const lines = await page.locator(selector).evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return new Set([...range.getClientRects()].map((rect) => rect.top)).size;
    });
    expect(lines).toBe(1);
  }
  const heading = await page
    .locator(".hourly-card .card-heading")
    .boundingBox();
  const card = await page.locator(".hourly-card").boundingBox();
  expect(heading.y - card.y).toBeLessThan(28);
  const left = page.locator(".conditions-card");
  const right = page.locator(".daily-card");
  expect((await left.boundingBox()).height).toBe(
    (await right.boundingBox()).height,
  );
  await page.locator(".day-summary").first().click();
  expect((await left.boundingBox()).height).toBe(
    (await right.boundingBox()).height,
  );
});

for (const [width, scheme] of [
  [320, "light"],
  [390, "dark"],
  [1440, "light"],
]) {
  test(`weather dashboard fits ${width}px (${scheme}) with details open`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: Number(width), height: 960 });
    await page.emulateMedia({
      colorScheme: scheme === "dark" ? "dark" : "light",
      reducedMotion: "reduce",
    });
    await page.goto("./");
    await expect(page.locator("#hourly-list > li.hour")).toHaveCount(24);
    await page.locator("#daily-list summary").first().click();
    const layout = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
      hourlyScroll:
        /** @type {HTMLElement} */ (document.querySelector("#hourly-list"))
          .scrollWidth >
        /** @type {HTMLElement} */ (document.querySelector("#hourly-list"))
          .clientWidth,
    }));
    expect(layout.page).toBe(layout.viewport);
    expect(layout.hourlyScroll).toBe(true);
    await expect(page.locator("#detail-sunset")).not.toHaveText("--");
  });
}
