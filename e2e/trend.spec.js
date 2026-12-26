import { expect, test } from "@playwright/test";
import { forecastResponse } from "../tests/helpers/fixtures.js";

test.use({ hasTouch: true });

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

test("fits the 320px dark Fahrenheit trend, with negative and three-digit values", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  const data = forecastResponse();
  data.current.temperature_2m = -18.3;
  data.hourly.temperature_2m = data.hourly.time.map((_, index) =>
    index === 10 ? -18.3 : index === 11 ? 104 : 20,
  );
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: data }),
  );
  await page.addInitScript(() => {
    localStorage.setItem(
      "time-weather:preferences:v1",
      JSON.stringify({ units: "imperial", place: null }),
    );
  });
  await page.goto("./");

  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(24);
  await expect(page.locator("#units-imperial")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#trend-unit")).toHaveText("°F");
  await expect(page.locator("#hourly-trend-range")).toContainText("104°");
  await expect(page.locator("#hourly-trend-range")).toContainText("-18°");
  const plot = page.locator("#trend-plot");
  await expect(plot).toHaveAttribute("role", "slider");
  await expect(plot).toHaveAttribute("aria-valuetext", /-18°F/);

  const trendTimes = await page.locator("#hourly-trend-times").boundingBox();
  const plotBox = await plot.boundingBox();
  expect(Math.abs(trendTimes.x - plotBox.x)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(trendTimes.x + trendTimes.width - plotBox.x - plotBox.width),
  ).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);

  await plot.scrollIntoViewIfNeeded();
  const visiblePlotBox = await plot.boundingBox();
  await page.touchscreen.tap(
    visiblePlotBox.x + visiblePlotBox.width * (12 / 23),
    visiblePlotBox.y + visiblePlotBox.height * 0.5,
  );
  await expect(plot).toHaveAttribute("aria-valuenow", "12");
  await plot.focus();
  await page.keyboard.press("Home");
  await expect(plot).toHaveAttribute("aria-valuenow", "0");
  await page.keyboard.press("ArrowRight");
  await expect(plot).toHaveAttribute("aria-valuenow", "1");
  await expect(plot).toHaveAttribute("aria-valuetext", /104°F/);
  await expect(plot).toHaveAttribute("aria-valuetext", /降雨機率/);
});

test("centers three degree ticks on the trend grid and aligns the time row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("./");

  const axis = page.locator("#trend-axis span");
  await expect(axis).toHaveCount(3);
  await expect(axis).toHaveText([/°/, /°/, /°/]);
  await expect(page.locator(".trend-grid")).toHaveCount(1);
  await expect(page.locator(".trend-grid")).toHaveAttribute(
    "d",
    "M0 6h240 M0 22h240 M0 38h240",
  );
  await expect(page.locator(".hourly-trend-chart")).toHaveAttribute(
    "viewBox",
    "0 0 240 44",
  );
  await expect(page.locator("#trend-plot")).toHaveAttribute("role", "slider");

  const geometry = await page.evaluate(() => {
    const svg = document.querySelector(".hourly-trend-chart");
    const rect = svg.getBoundingClientRect();
    const labels = [...document.querySelectorAll("#trend-axis span")];
    const labelCenters = labels.map((label) => {
      const box = label.getBoundingClientRect();
      return box.top + box.height / 2;
    });
    const scaleY = rect.height / 44;
    const gridCenters = [6, 22, 38].map((y) => rect.top + y * scaleY);
    const plot = document.querySelector("#trend-plot").getBoundingClientRect();
    const times = document
      .querySelector("#hourly-trend-times")
      .getBoundingClientRect();
    return {
      labelCenters,
      gridCenters,
      plotLeft: plot.left,
      plotRight: plot.right,
      timesLeft: times.left,
      timesRight: times.right,
    };
  });
  for (let index = 0; index < 3; index += 1) {
    expect(
      Math.abs(geometry.labelCenters[index] - geometry.gridCenters[index]),
    ).toBeLessThanOrEqual(1.5);
  }
  expect(Math.abs(geometry.timesLeft - geometry.plotLeft)).toBeLessThanOrEqual(
    1,
  );
  expect(
    Math.abs(geometry.timesRight - geometry.plotRight),
  ).toBeLessThanOrEqual(1);
});

test("keeps an equal-temperature line centered and hides the trend when values are missing", async ({
  page,
}) => {
  const equal = forecastResponse();
  equal.current.temperature_2m = 18;
  equal.hourly.temperature_2m = equal.hourly.time.map(() => 18);
  let response = equal;
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: response }),
  );
  await page.goto("./");

  await expect(page.locator("#hourly-trend")).toBeVisible();
  await expect(page.locator("#trend-axis span")).toHaveText([
    "19°",
    "18°",
    "17°",
  ]);
  await expect(page.locator("#hourly-trend-line")).toHaveAttribute(
    "d",
    /^M0\.00 22\.00 /,
  );

  const missing = forecastResponse();
  missing.hourly.temperature_2m = missing.hourly.time.map(() => null);
  response = missing;
  await page.locator("#refresh-button").click();
  await expect(page.locator("#hourly-trend")).toBeHidden();
  await expect(page.locator("#trend-axis")).toBeEmpty();
  await expect(page.locator("#trend-grid")).toHaveAttribute("d", "");
  await expect(page.locator("#hourly-trend-line")).toHaveAttribute("d", "");
});

test("breaks the line and hides the guide over a missing temperature", async ({
  page,
}) => {
  const data = forecastResponse();
  data.hourly.temperature_2m[11] = null;
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: data }),
  );
  await page.goto("./");
  const plot = page.locator("#trend-plot");
  await expect(page.locator("#hourly-trend-line")).toHaveAttribute("d", /M.*M/);
  await expect(page.locator("#trend-guide")).toBeVisible();

  await plot.focus();
  await page.keyboard.press("ArrowRight");
  await expect(plot).toHaveAttribute("aria-valuenow", "1");
  await expect(page.locator("#trend-guide")).toBeHidden();
});

test("shows isolated readings as dots and leaves the intermediate hour empty", async ({
  page,
}) => {
  const data = forecastResponse();
  data.current.temperature_2m = 0;
  data.hourly.time = data.hourly.time.slice(0, 13);
  data.hourly.temperature_2m.fill(null);
  data.hourly.temperature_2m[12] = 2;
  await page.route("https://api.open-meteo.com/v1/forecast?**", (route) =>
    route.fulfill({ json: data }),
  );
  await page.goto("./");
  const plot = page.locator("#trend-plot");
  await expect(plot).toHaveAttribute("aria-valuetext", /0°C/);
  await plot.press("ArrowRight");
  await expect(page.locator("#trend-guide")).toBeHidden();
  const dots = page.locator(".trend-dot");
  await expect(dots).toHaveCount(2);
  const bounds = await plot.boundingBox();
  for (const [i, y] of [38, 6].entries()) {
    const dot = dots.nth(i);
    await expect(dot).toBeVisible();
    const box = await dot.boundingBox();
    expect(
      Math.abs(box.x + box.width / 2 - bounds.x - i * bounds.width),
    ).toBeLessThan(1);
    expect(
      Math.abs(box.y + box.height / 2 - bounds.y - (y / 44) * bounds.height),
    ).toBeLessThan(1);
  }
  await plot.press("End");
  await expect(page.locator("#trend-guide")).toBeVisible();
  await expect(plot).toHaveAttribute("aria-valuetext", /2°C/);
});
