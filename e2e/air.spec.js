import { test, expect } from "@playwright/test";
import {
  forecastResponse,
  geocodingResponse,
} from "../tests/helpers/fixtures.js";

const forecast = "https://api.open-meteo.com/v1/forecast?**";
const geocoding = "https://geocoding-api.open-meteo.com/v1/search?**";
const airModule = "**/src/air-data.js";
const forecastTokyo = {
  current: { ...forecastResponse().current, time: "2026-11-19T11:45" },
  timezone: "Asia/Tokyo",
  timezone_abbreviation: "GMT+9",
  utc_offset_seconds: 32400,
};

function airData({ updated = Date.parse("2026-11-19T01:00:00Z") } = {}) {
  const aqi = Array.from({ length: 48 }, (_, index) => 22 + (index % 8));
  const pm25 = Array.from({ length: 48 }, (_, index) => 4 + (index % 6));
  // At the fixed test time, 02:45 UTC selects hourly entry 2.
  aqi[2] = null;
  pm25[2] = null;
  return {
    updated,
    start: Date.parse("2026-11-19T00:00:00Z"),
    cities: {
      "geo-1668341": { aqi: [...aqi], pm25: [...pm25] },
      "geo-1850147": {
        aqi: [...aqi].map((value) => value ?? 31),
        pm25: [...pm25].map((value) => value ?? 7),
      },
    },
  };
}

async function setup(page, { updated, airModuleFails = false } = {}) {
  const airRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).hostname === "air-quality-api.open-meteo.com") {
      airRequests.push(request.url());
    }
  });
  await page.clock.setFixedTime(new Date("2026-11-19T02:45:00Z"));
  await page.route(forecast, (route) => {
    const url = new URL(route.request().url());
    const data = forecastResponse(
      url.searchParams.get("latitude") === "35.69" ? forecastTokyo : {},
    );
    const hours = Number(url.searchParams.get("forecast_hours"));
    if (hours > 0) {
      const start = data.hourly.time.findIndex((time) =>
        time.startsWith(data.current.time.slice(0, 13)),
      );
      data.hourly = Object.fromEntries(
        Object.entries(data.hourly).map(([key, values]) => [
          key,
          values.slice(start, start + hours),
        ]),
      );
    }
    return route.fulfill({ json: data });
  });
  await page.route(geocoding, (route) => {
    const data = geocodingResponse();
    data.results = [
      ...(data.results ?? []),
      {
        id: 9999999,
        name: "未知城市",
        latitude: 1.23,
        longitude: 4.56,
        country: "測試",
        admin1: "測試區",
        timezone: "Etc/GMT",
      },
    ];
    return route.fulfill({ json: data });
  });
  await page.route(airModule, (route) => {
    if (airModuleFails) return route.abort("failed");
    return route.fulfill({
      contentType: "text/javascript",
      body: `export default ${JSON.stringify(airData({ updated }))};`,
    });
  });
  return airRequests;
}

async function searchAndChoose(page, name, accessibleName) {
  await page.locator("#search-input").fill(name);
  await page.getByRole("option", { name: accessibleName }).click();
}

test("renders air quality at 320 px in dark mode, including unknown cities", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 850 });
  await page.emulateMedia({ colorScheme: "dark" });
  const airRequests = await setup(page);
  await page.goto("./");

  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await expect(page.locator("#air")).toBeVisible();
  await expect(page.locator("#air-title")).toHaveText("空氣品質");
  await expect(page.locator("#air dt")).toHaveText(["美國 AQI", "PM2.5"]);
  await expect(page.locator("#air-aqi")).toHaveText("—");
  await expect(page.locator("#air-pm25")).toHaveText("—");
  await expect(page.locator("#air-status")).toHaveText(
    "目前時段沒有空品資料。",
  );
  await expect(page.locator("#air-time")).toContainText("模型有效時間");
  await expect(page.locator("#air-time")).toContainText("GMT+8");
  await expect(page.locator("#air-updated")).toContainText("快照產生時間");
  await expect(page.locator("#air-updated")).toContainText("GMT+8");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);

  await searchAndChoose(page, "Tokyo", /東京/);
  await expect(page.locator("#place-name")).toHaveText("東京");
  await expect(page.locator("#air-aqi")).toHaveText("31");
  await expect(page.locator("#air-pm25")).toHaveText("7");
  await expect(page.locator("#air-level")).toHaveText("良好");
  await expect(page.locator("#air-status")).toBeEmpty();
  await expect(page.locator("#air-time")).toContainText("模型有效時間");
  await expect(page.locator("#air-time")).toContainText("11:00");
  await expect(page.locator("#air-time")).toContainText("GMT+9");
  await expect(page.locator("#air-updated")).toContainText("快照產生時間");
  await expect(page.locator("#air-updated")).toContainText("10:00");
  await expect(page.locator("#air-updated")).toContainText("GMT+9");

  await searchAndChoose(page, "未知城市", /未知城市/);
  await expect(page.locator("#place-name")).toHaveText("未知城市");
  await expect(page.locator("#air-status")).toContainText("不支援");
  await expect(page.locator("#air-aqi")).toHaveText("—");
  await expect(page.locator("#air-pm25")).toHaveText("—");
  await expect(page.locator("#air-time")).toBeEmpty();
  await expect(page.locator("#air-updated")).toBeEmpty();
  expect(airRequests).toEqual([]);
});

test("labels expired air data and supports device locations without air data", async ({
  page,
  context,
}) => {
  const airRequests = await setup(page, {
    updated: Date.parse("2026-11-17T00:00:00Z"),
  });
  await page.goto("./");
  await expect(page.locator("#air-status")).toContainText("過期");
  await expect(page.locator("#air-aqi")).toHaveText("—");
  await expect(page.locator("#air-pm25")).toHaveText("—");
  await expect(page.locator("#air-time")).toBeEmpty();
  await expect(page.locator("#air-updated")).toContainText("快照產生時間");

  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 22.63, longitude: 120.3 });
  await page.locator("#locate-button").click();
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expect(page.locator("#air-status")).toContainText("不支援裝置定位");
  expect(airRequests).toEqual([]);
  await expect(page.locator("#locate-button")).toHaveAttribute(
    "aria-label",
    "使用目前位置",
  );
});

test("keeps weather available when the air data module fails to load", async ({
  page,
}) => {
  const airRequests = await setup(page, { airModuleFails: true });
  await page.goto("./");

  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await expect(page.locator("#temperature")).not.toHaveText("--°");
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(24);
  await expect(page.locator("#daily-list > li.day")).toHaveCount(7);
  await expect(page.locator("#air-status")).toHaveText(
    "暫時無法讀取空品資料。",
  );
  expect(airRequests).toEqual([]);
});

test("keeps the weather usable when Pages has no air snapshot to publish", async ({
  page,
}) => {
  const requests = await setup(page);
  await page.route(airModule, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "export default null;",
    }),
  );
  await page.goto("./");
  await expect(page.locator("#air-status")).toHaveText(
    "暫時無法讀取空品資料。",
  );
  await expect(page.locator("#air-aqi")).toHaveText("—");
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(24);
  expect(requests).toEqual([]);
});

test("shows the backup's own time and drops it exactly at 24 hours", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 850 });
  const requests = await setup(page);
  const data = airData();
  data.backups = [
    {
      id: "geo-1668341",
      time: Date.parse("2026-11-19T02:00:00Z"),
      updated: Date.parse("2026-11-18T02:46:00Z"),
      aqi: 0,
      pm25: 3.25,
    },
  ];
  await page.route(airModule, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: "export default " + JSON.stringify(data) + ";",
    }),
  );
  await page.goto("./");
  await expect(page.locator("#air-status")).toContainText("備援");
  await expect(page.locator("#air-aqi")).toHaveText("0");
  await expect(page.locator("#air-pm25")).toHaveText("3.3");
  await expect(page.locator("#air-updated")).toContainText("11/18 10:46");
  await expect(page.locator("#air-time")).toContainText("11/19 10:00");
  await page
    .locator("#air")
    .screenshot({ path: testInfo.outputPath("air-backup.png") });
  await page.clock.setFixedTime(new Date("2026-11-19T02:46:00Z"));
  await expect(page.locator("#air-status")).toContainText("沒有空品");
  await expect(page.locator("#air-aqi")).toHaveText("—");
  await expect(page.locator("#air-updated")).toContainText("11/19 09:00");
  expect(requests).toEqual([]);
});
