/**
 * End-to-end smoke tests: the real app in Chromium, with every Open-Meteo
 * request answered from fixtures. They cover what unit tests cannot reach —
 * the controller, rendering, the search combobox, the CSP and the layout.
 */

import { test as base, expect } from "@playwright/test";
import {
  forecastResponse,
  geocodingResponse,
} from "../tests/helpers/fixtures.js";

const FORECAST = "https://api.open-meteo.com/v1/forecast?**";
const GEOCODING = "https://geocoding-api.open-meteo.com/v1/search?**";
const TOKYO_ZONE = {
  current: { ...forecastResponse().current, time: "2026-11-19T11:45" },
  timezone: "Asia/Tokyo",
  timezone_abbreviation: "GMT+9",
  utc_offset_seconds: 32400,
};

/**
 * @typedef {object} ApiMock
 * @property {URL[]} forecastRequests Every forecast request, in order.
 * @property {URL[]} geocodingRequests Every geocoding request, in order.
 * @property {string[]} problems Page errors, CSP violations and console
 *   errors the test did not expect.
 * @property {(pattern: RegExp) => void} allowConsoleError Accepts console
 *   errors matching `pattern` (for tests that provoke failures).
 */

const test = base.extend(
  /** @type {import("@playwright/test").Fixtures<{ api: ApiMock }>} */ ({
    api: [
      async ({ page }, use) => {
        // The response fixture covers 19 November 2026, not the host's date.
        await page.clock.setFixedTime(new Date("2026-11-19T02:45:00Z"));
        /** @type {ApiMock} */
        const api = {
          forecastRequests: [],
          geocodingRequests: [],
          problems: [],
          allowConsoleError: (pattern) => allowed.push(pattern),
        };
        /** @type {RegExp[]} */
        const allowed = [];

        page.on("pageerror", (error) => {
          api.problems.push(`pageerror: ${error.message}`);
        });
        page.on("console", (message) => {
          const text = message.text();
          const isCsp = /Content Security Policy/i.test(text);
          if (message.type() !== "error" && !isCsp) return;
          if (!isCsp && allowed.some((pattern) => pattern.test(text))) return;
          api.problems.push(`console.${message.type()}: ${text}`);
        });

        // Keep the suite hermetic: anything that is not the dev server or a
        // mocked API host fails loudly instead of reaching the internet.
        await page.route(
          (url) =>
            url.protocol.startsWith("http") && url.hostname !== "127.0.0.1",
          (route) => {
            api.problems.push(`unexpected request: ${route.request().url()}`);
            return route.abort();
          },
        );
        await page.route(FORECAST, (route) => {
          const url = new URL(route.request().url());
          api.forecastRequests.push(url);
          // Answer like the real API: the forecast carries the place's zone.
          const inTokyo = url.searchParams.get("latitude") === "35.69";
          const data = forecastResponse(inTokyo ? TOKYO_ZONE : {});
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
        await page.route(GEOCODING, (route) => {
          api.geocodingRequests.push(new URL(route.request().url()));
          return route.fulfill({ json: geocodingResponse() });
        });

        await use(api);

        expect(api.problems, "unexpected errors in the page").toEqual([]);
      },
      { auto: true },
    ],
  }),
);

/** @param {import("@playwright/test").Page} page */
async function expectForecastRendered(page) {
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(24);
  await expect(page.locator("#daily-list > li.day")).toHaveCount(7);
  await expect(page.locator("#temperature")).not.toHaveText("--°");
}

/** @param {import("@playwright/test").Page} page */
async function searchTokyo(page) {
  await page.locator("#search-input").fill("Tokyo");
  // The fixture's two malformed entries are dropped.
  await expect(page.locator("#search-results").getByRole("option")).toHaveCount(
    2,
  );
}

test("falls back to Taipei without location access", async ({ page, api }) => {
  await page.goto("./");

  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await expect(page.locator("#status")).toContainText("改為顯示台北");
  await expectForecastRendered(page);
  expect(api.forecastRequests[0].searchParams.get("latitude")).toBe("25.03");
});

test("rounds the device position to ~1 km", async ({ page, context, api }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.689487, longitude: 139.691711 });
  await page.goto("./");

  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  const params = api.forecastRequests[0].searchParams;
  expect(params.get("latitude")).toBe("35.69");
  expect(params.get("longitude")).toBe("139.69");
});

// Keep the old write queue blocked across navigation. A change made in a
// click handler must already be durable when that handler returns.
async function holdStorageLock(page, key) {
  const holder = await page.context().newPage();
  await holder.route("**/lock-holder", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Lock holder</title>",
    }),
  );
  await holder.goto("./lock-holder");
  await holder.evaluate(
    (name) =>
      new Promise((ready) => {
        void navigator.locks.request(name, () => {
          ready();
          return new Promise(() => {});
        });
      }),
    key,
  );
  return holder;
}

test("persists the selected city before reload even with the preference lock held", async ({
  page,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  await searchTokyo(page);
  const key = "time-weather:preferences:v1";
  const holder = await holdStorageLock(page, key);
  const name = await page
    .getByRole("option", { name: /東京/ })
    .evaluate((option, key) => {
      option.click();
      return JSON.parse(localStorage.getItem(key))?.place?.name;
    }, key);
  await page.reload();
  await holder.close();
  expect.soft(name).toBe("東京");
  await expect(page.locator("#place-name")).toHaveText("東京", {
    timeout: 2000,
  });
});

test("persists changed units before close even with the preference lock held", async ({
  page,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  const key = "time-weather:preferences:v1";
  const holder = await holdStorageLock(page, key);
  const units = await page
    .locator("#units-imperial")
    .evaluate((button, key) => {
      button.click();
      return JSON.parse(localStorage.getItem(key))?.units;
    }, key);
  await page.close();
  expect(units).toBe("imperial");
  expect(
    await holder.evaluate(
      (k) => JSON.parse(localStorage.getItem(k)).units,
      key,
    ),
  ).toBe("imperial");
  await holder.close();
});

test("selects a result by mouse and remembers it", async ({ page, api }) => {
  await page.goto("./");
  await expectForecastRendered(page);

  await searchTokyo(page);
  expect(api.geocodingRequests[0].searchParams.get("name")).toBe("Tokyo");
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();

  await expect(page.locator("#place-name")).toHaveText("東京");
  await expect(page.locator("#search-panel")).toBeHidden();
  await expect(page.locator("#search-input")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  // Tokyo is in another time zone, so the clock shows its offset.
  await expect(page.locator("#clock-zone")).not.toBeEmpty();
  await expect
    .poll(() => api.forecastRequests.at(-1)?.searchParams.get("latitude"))
    .toBe("35.69");

  await page.reload();
  await expect(page.locator("#place-name")).toHaveText("東京");
});

test("supports keyboard selection and Escape", async ({ page }) => {
  await page.goto("./");
  await expectForecastRendered(page);
  const input = page.locator("#search-input");

  await searchTokyo(page);
  await input.press("Escape");
  await expect(page.locator("#search-panel")).toBeHidden();

  await input.press("ArrowDown");
  await expect(page.locator("#search-panel")).toBeVisible();
  await expect(input).toHaveAttribute(
    "aria-activedescendant",
    "search-option-0",
  );
  await expect(page.locator("#search-option-0")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await input.press("Enter");

  await expect(page.locator("#place-name")).toHaveText("東京");
  // Selecting clears the query and blurs the input (closes touch keyboards).
  await expect(input).toHaveValue("");
  await expect(input).not.toBeFocused();
  // Focus moves to the new place instead of being lost to <body>.
  await expect(page.locator("#place-name")).toBeFocused();
});

test("clears search by keyboard or click and restores input focus", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("./");
  const input = page.locator("#search-input");
  const clear = page.getByRole("button", { name: "清除搜尋" });
  await expect(clear).toBeHidden();
  await searchTokyo(page);
  await expect(input).toHaveAccessibleDescription(
    /使用上下鍵選擇，按 Enter 確認/,
  );
  await expect(page.locator("#search-message .visually-hidden")).toContainText(
    "上下鍵",
  );
  await input.press("Tab");
  await expect(clear).toBeFocused();
  await clear.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(clear).toBeHidden();
  await searchTokyo(page);
  await clear.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.press("ArrowDown");
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#search-results > li")).toHaveCount(0);
});

test("clears the query with a second Escape", async ({ page }) => {
  await page.goto("./");
  await expectForecastRendered(page);
  const input = page.locator("#search-input");

  await searchTokyo(page);
  await input.press("Escape");
  await input.press("Escape");

  await expect(input).toHaveValue("");
  await expect(page.locator("#search-panel")).toBeHidden();
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
});

test("switches to Fahrenheit units", async ({ page, api }) => {
  await page.goto("./");
  await expectForecastRendered(page);

  await page.locator("#units-imperial").click();

  await expect(page.locator("#units-imperial")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#units-metric")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect
    .poll(() =>
      api.forecastRequests.at(-1)?.searchParams.get("temperature_unit"),
    )
    .toBe("fahrenheit");
});

test("explains a failed forecast request", async ({ page, api }) => {
  api.allowConsoleError(/status of 503|Forecast request failed/);
  await page.route(FORECAST, (route) =>
    route.fulfill({ status: 503, json: { error: true, reason: "down" } }),
  );
  await page.goto("./");

  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-tone", "error");
  await expect(status).toContainText("HTTP 503");
  await expect(status).toContainText("可點「更新天氣」重試");
  await expect(page.locator("#refresh-button")).toBeEnabled();
});

for (const colorScheme of ["light", "dark"]) {
  test(`fits a 360 px screen (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("./");
    await expectForecastRendered(page);
    // The open results list once caused horizontal overflow.
    await searchTokyo(page);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
}

test("reuses a pending search and cancels it when the query changes", async ({
  page,
}) => {
  const queries = [];
  const slow = Promise.withResolvers();
  await page.route(GEOCODING, async (route) => {
    const query = new URL(route.request().url()).searchParams.get("name");
    queries.push(query);
    const fixture = geocodingResponse();
    if (query === "Tokyo") {
      await slow.promise;
      // It is safe to complete the mock after the browser has cancelled it.
      await route.fulfill({ json: fixture }).catch(() => {});
      return;
    }
    await route.fulfill({
      json: { results: [{ ...fixture.results[0], id: 2, name: "大阪" }] },
    });
  });

  try {
    await page.goto("./");
    const input = page.locator("#search-input");
    await input.fill("Tokyo");
    await input.press("Enter");
    await expect.poll(() => queries).toEqual(["Tokyo"]);
    await input.press("Enter");
    await input.press("Enter");

    const aborted = page.waitForEvent("requestfailed", (request) =>
      request.url().includes("name=Tokyo"),
    );
    await input.fill("Osaka");
    await aborted;
    await expect(
      page.locator("#search-results").getByRole("option", { name: /大阪/ }),
    ).toBeVisible();
    expect(queries).toEqual(["Tokyo", "Osaka"]);
  } finally {
    slow.resolve();
  }
});

test("retains equivalent queries and moves only the active option", async ({
  page,
  api,
}) => {
  await page.goto("./");
  await searchTokyo(page);
  const input = page.locator("#search-input");
  const first = page.locator("#search-option-0");
  const second = page.locator("#search-option-1");

  await input.fill("  Tokyo  ");
  await input.press("ArrowDown");
  await expect(first).toHaveAttribute("aria-selected", "false");
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAttribute(
    "aria-activedescendant",
    "search-option-1",
  );
  expect(api.geocodingRequests).toHaveLength(1);

  // Inspect immediately in the same browser task, before the new request
  // can populate the list; stale choices should already be gone.
  const staleOptions = await input.evaluate((element) => {
    element.value = "Osaka";
    element.dispatchEvent(new InputEvent("input", { bubbles: true }));
    return {
      optionCount: document.querySelectorAll("#search-results > li").length,
      hasActive: element.hasAttribute("aria-activedescendant"),
    };
  });
  expect(staleOptions).toEqual({ optionCount: 0, hasActive: false });
});

test("updates a remote clock's UTC offset at a DST change", async ({
  page,
}) => {
  // New York springs forward at 2026-03-08 07:00 UTC (02:00 EST → 03:00 EDT).
  await page.clock.install({ time: new Date("2026-03-08T06:59:30Z") });
  await page.addInitScript(() => {
    localStorage.setItem(
      "time-weather:preferences:v1",
      JSON.stringify({
        units: "metric",
        place: {
          id: "5128581",
          name: "紐約",
          latitude: 40.71,
          longitude: -74.01,
          timezone: "America/New_York",
          source: "search",
        },
      }),
    );
  });
  await page.route(FORECAST, (route) =>
    route.fulfill({
      json: forecastResponse({
        timezone: "America/New_York",
        timezone_abbreviation: "GMT-5",
        utc_offset_seconds: -18000,
      }),
    }),
  );
  await page.goto("./");
  await expect(page.locator("#place-name")).toHaveText("紐約");
  await expect(page.locator("#clock-zone")).toHaveText("UTC−5");

  await page.clock.runFor(60_000);
  await expect(page.locator("#clock-zone")).toHaveText("UTC−4");
});

const FORECAST_CACHE = "time-weather:forecast:v1";

test("shows a searched city's last forecast when the API fails", async ({
  page,
  api,
}) => {
  // Fixture data is "now" at 2026-11-19 10:45 in Taipei (02:45 UTC).
  await page.clock.install({ time: new Date("2026-11-19T02:50:00Z") });
  await page.goto("./");
  await expectForecastRendered(page);
  await searchTokyo(page);
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();
  await expect(page.locator("#place-name")).toHaveText("東京");
  await expect
    .poll(() =>
      page.evaluate((key) => localStorage.getItem(key), FORECAST_CACHE),
    )
    .not.toBeNull();
  const cached = JSON.parse(
    (await page.evaluate((key) => localStorage.getItem(key), FORECAST_CACHE)) ??
      "{}",
  );
  expect(
    cached.data.latitude,
    "grid coordinates are not stored",
  ).toBeUndefined();

  api.allowConsoleError(/status of 500|Forecast request failed/);
  await page.route(FORECAST, (route) =>
    route.fulfill({ status: 500, json: { error: true, reason: "down" } }),
  );
  await page.clock.fastForward("01:00:00");
  await page.reload();

  await expect(page.locator("#place-name")).toHaveText("東京");
  await expect(page.locator("#temperature")).not.toHaveText("--°");
  await expect(page.locator("#hourly-list > li.hour").first()).toBeVisible();
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-tone", "error");
  await expect(status).toContainText("目前顯示");
  // An hour later, "now" comes from the cached hourly forecast.
  await expect(page.locator("#condition-text")).toContainText("（預報推估）");
  await expect(page.locator("#detail-wind")).toHaveText("--");
});

test("never caches the device position or the default place", async ({
  page,
  context,
  api,
}) => {
  // Chromium may log the initial denial before permission is granted.
  api.allowConsoleError(/not allowed access to system location/);
  await page.goto("./");
  await expectForecastRendered(page);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), FORECAST_CACHE),
  ).toBeNull();

  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 35.689487, longitude: 139.691711 });
  await page.locator("#locate-button").click();
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain(FORECAST_CACHE);
  expect(stored).not.toContain("35.6");
  expect(stored).not.toContain("目前位置");
});

test("clears the previous place's numbers while a new one loads", async ({
  page,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  await page.route(FORECAST, async (route) => {
    await held;
    await route.fulfill({ json: forecastResponse(TOKYO_ZONE) });
  });
  await searchTokyo(page);
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();

  await expect(page.locator("#place-name")).toHaveText("東京");
  await expect(page.locator("#temperature")).toHaveText("--°");
  await expect(page.locator("#condition-text")).toHaveText("讀取天氣中…");
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(0);
  release();
  await expectForecastRendered(page);
});

test("switches the unit back when the new units fail to load", async ({
  page,
  api,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  api.allowConsoleError(/status of 400|Forecast request failed/);
  await page.route(FORECAST, (route) =>
    route.fulfill({ status: 400, json: { error: true, reason: "bad" } }),
  );
  await page.locator("#units-imperial").click();

  await expect(page.locator("#status")).toHaveAttribute("data-tone", "error");
  await expect(page.locator("#units-metric")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#detail-feels")).toContainText("°C");
});

test("moves the hourly strip forward when the hour changes", async ({
  page,
  api,
}) => {
  // Fixture "now" is 10:45 in Taipei; the next hour starts at 03:00 UTC.
  await page.clock.install({ time: new Date("2026-11-19T02:50:00Z") });
  await page.goto("./");
  await expectForecastRendered(page);
  const second = page.locator("#hourly-list > li.hour .hour-time").nth(1);
  await expect(second).toHaveText("11:00");
  await expect(page.locator("#condition-text")).not.toContainText("推估");

  // The service is down when the hour changes.
  api.allowConsoleError(/status of 400|Forecast request failed/);
  await page.route(FORECAST, (route) => {
    api.forecastRequests.push(new URL(route.request().url()));
    return route.fulfill({ status: 400, json: { error: true, reason: "x" } });
  });
  const before = api.forecastRequests.length;
  await page.clock.runFor(11 * 60_000);
  await expect(second).toHaveText("12:00");
  await expect(
    page.locator("#hourly-list > li.hour .hour-time").first(),
  ).toHaveText("現在");
  // "Now" comes from the next hour's forecast, with no stale humidity.
  await expect(page.locator("#condition-text")).toContainText("（預報推估）");
  await expect(page.locator("#temperature")).toHaveText("16°");
  await expect(page.locator(".hour-temp").first()).toHaveText("16°");
  await expect(page.locator("#detail-humidity")).toHaveText("--");
  // The app attempted a refresh and kept the error visible.
  expect(api.forecastRequests.length).toBeGreaterThan(before);
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-tone", "error");
  await expect(status).toContainText("目前顯示");
});

test("ignores the Enter that commits an input method's text", async ({
  page,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  await searchTokyo(page);
  // Safari order: compositionend, then the same Enter submits the form.
  await page.locator("#search-input").evaluate((input) => {
    input.dispatchEvent(new CompositionEvent("compositionend", { data: "" }));
    input.form?.requestSubmit();
  });
  await expect(page.locator("#search-panel")).toBeVisible();
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");

  // A deliberate Enter afterwards still selects.
  await page.waitForTimeout(100);
  await page.locator("#search-input").press("Enter");
  await expect(page.locator("#place-name")).toHaveText("東京");
});

/**
 * Replaces geolocation with a prompt nobody answers: requests stay pending
 * until the test calls `window.answerPosition(latitude, longitude)`.
 * @param {import("@playwright/test").Page} page
 */
async function ignorePermissionPrompt(page) {
  await page.addInitScript(() => {
    /** @type {PositionCallback[]} */
    const pending = [];
    Geolocation.prototype.getCurrentPosition = (success) => {
      pending.push(success);
    };
    Object.assign(window, {
      /** @param {number} latitude @param {number} longitude */
      answerPosition(latitude, longitude) {
        for (const success of pending.splice(0)) {
          success(
            /** @type {GeolocationPosition} */ (
              /** @type {unknown} */ ({ coords: { latitude, longitude } })
            ),
          );
        }
      },
    });
  });
}

/**
 * @param {import("@playwright/test").Page} page
 * @param {number} latitude
 * @param {number} longitude
 */
async function answerPosition(page, latitude, longitude) {
  await page.evaluate(
    ([lat, lon]) =>
      /** @type {{ answerPosition: (a: number, b: number) => void }} */ (
        /** @type {unknown} */ (window)
      ).answerPosition(lat, lon),
    [latitude, longitude],
  );
}

test("shows Taipei while an unanswered location prompt waits", async ({
  page,
  api,
}) => {
  await ignorePermissionPrompt(page);
  const started = Date.now();
  await page.goto("./");

  await expect(page.locator("#place-name")).toHaveText("台北（預設）", {
    timeout: 3_000,
  });
  await expectForecastRendered(page);
  expect(Date.now() - started).toBeLessThan(3_000);
  await expect(page.locator("#status")).toContainText("暫時顯示台北，等待定位");
  expect(api.forecastRequests).toHaveLength(1);
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain(FORECAST_CACHE);

  // A late answer switches to the device; focus stays where it was.
  await answerPosition(page, 35.689487, 139.691711);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  await expect(page.locator("#status")).not.toContainText("台北");
  expect(await page.evaluate(() => document.activeElement?.id ?? "")).toBe("");
  const params = api.forecastRequests[1].searchParams;
  expect(params.get("latitude")).toBe("35.69");
  expect(params.get("longitude")).toBe("139.69");
  const after = await page.evaluate(() => JSON.stringify(localStorage));
  expect(after).not.toContain(FORECAST_CACHE);
  expect(after).not.toContain("35.6");
});

test("keeps a city chosen while the location prompt waits", async ({
  page,
  api,
}) => {
  await ignorePermissionPrompt(page);
  await page.goto("./");
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await searchTokyo(page);
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();
  await expect(page.locator("#place-name")).toHaveText("東京");
  await expectForecastRendered(page);

  const requests = api.forecastRequests.length;
  await answerPosition(page, 22.6273, 120.3014);
  await page.waitForTimeout(300);
  await expect(page.locator("#place-name")).toHaveText("東京");
  expect(api.forecastRequests).toHaveLength(requests);
});

test("lets a position that arrives first win over Taipei", async ({
  page,
  api,
}) => {
  await ignorePermissionPrompt(page);
  await page.goto("./");
  await expect(page.locator("#place-name")).toHaveText("正在取得位置…");
  await answerPosition(page, 35.689487, 139.691711);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  // Past the fallback delay, Taipei never appears or loads.
  await page.waitForTimeout(2_000);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  expect(
    api.forecastRequests.map((url) => url.searchParams.get("latitude")),
  ).toEqual(["35.69"]);
});

test("ignores Taipei's forecast when the position arrives mid-request", async ({
  page,
}) => {
  await ignorePermissionPrompt(page);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  await page.route(FORECAST, async (route, request) => {
    const url = new URL(request.url());
    if (url.searchParams.get("latitude") !== "25.03") return route.fallback();
    await held;
    return route.fallback();
  });
  await page.goto("./");
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await expect(page.locator("#temperature")).toHaveText("--°");

  await answerPosition(page, 35.689487, 139.691711);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  const temperature = await page.locator("#temperature").textContent();
  release();
  await page.waitForTimeout(300);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expect(page.locator("#temperature")).toHaveText(temperature ?? "");
  await expect(page.locator("#status")).not.toContainText("台北");
});

test("does not flash Taipei when location is already allowed", async ({
  page,
  context,
  api,
}) => {
  await context.grantPermissions(["geolocation"]);
  await ignorePermissionPrompt(page);
  await page.goto("./");
  // A slow fix with permission granted: keep waiting for the device.
  await page.waitForTimeout(2_500);
  await expect(page.locator("#place-name")).toHaveText("正在取得位置…");
  expect(api.forecastRequests).toHaveLength(0);
  await answerPosition(page, 35.689487, 139.691711);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
});

for (const width of [320, 360]) {
  test(`keeps the hourly card still through location denial and fallback at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 780 });
    await page.addInitScript(() => {
      Geolocation.prototype.getCurrentPosition = (_success, failure) => {
        window.denyLocation = () => failure({ code: 1 });
      };
    });
    // Hold the forecast so a shift on denial cannot be hidden by a later render.
    const { promise, resolve } = Promise.withResolvers();
    await page.route(FORECAST, async (route) => {
      await promise;
      return route.fallback();
    });
    await page.goto("./");
    const status = page.locator("#status");
    const cardTop = () =>
      page
        .locator(".hourly-card")
        .evaluate((el) => el.getBoundingClientRect().top);
    await expect(status).toContainText("正在取得目前位置");
    const top = await cardTop();
    await page.evaluate(() => window.denyLocation());
    try {
      await expect(status).toContainText("改為顯示台北");
      expect(await cardTop()).toBe(top);
    } finally {
      resolve();
    }
    await expectForecastRendered(page);
    await expect(status).toContainText("最後更新");
    await expect(status).toContainText("未允許定位，改為顯示台北");
    expect(await cardTop()).toBe(top);
  });
}

for (const width of [360, 1280]) {
  test(`never breaks inside a weekday or wind direction at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./");
    await expectForecastRendered(page);
    const lineCounts = await page.evaluate(() => {
      /** @param {Node} node @param {number} start @param {number} end */
      const lines = (node, start, end) => {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        const tops = [...range.getClientRects()].map((r) => Math.round(r.top));
        return new Set(tops).size;
      };
      // Some engines name weekdays "星期四" instead of "週四".
      const day = /** @type {Element} */ (
        document.querySelectorAll(".day-name")[2]
      );
      const dayText = /** @type {Text} */ (day.firstChild);
      dayText.textContent = "星期四";
      const wind = /** @type {HTMLElement} */ (
        document.getElementById("detail-wind")
      );
      wind.textContent = "120 km/h 東北風";
      const windText = /** @type {Text} */ (wind.firstChild);
      return [lines(dayText, 0, 3), lines(windText, 9, 12)];
    });
    expect(lineCounts).toEqual([1, 1]);
  });
}

test.describe("favorite cities", () => {
  const key = "time-weather:favorites:v1";
  const preferences = "time-weather:preferences:v1";
  const tokyo = {
    id: "geo-1850147",
    name: "東京",
    latitude: 35.69,
    longitude: 139.69,
    region: "東京都",
    country: "日本",
    timezone: "Asia/Tokyo",
    source: "search",
  };
  const osaka = {
    ...tokyo,
    id: "geo-1853909",
    name: "大阪",
    region: "大阪府",
    latitude: 34.69,
    longitude: 135.5,
  };

  async function seed(page, cities, place = null) {
    await page.addInitScript(
      ({ key, cities, preferences, place }) => {
        if (sessionStorage.getItem("seeded")) return;
        sessionStorage.setItem("seeded", "true");
        localStorage.setItem(key, JSON.stringify(cities));
        localStorage.setItem(
          preferences,
          JSON.stringify({ units: "metric", place }),
        );
      },
      { key, cities, preferences, place },
    );
  }

  test("persists favorite edits before reload even with the favorites lock held", async ({
    page,
  }) => {
    await seed(page, [], tokyo);
    await page.goto("./");
    await expectForecastRendered(page);
    const holder = await holdStorageLock(page, key);
    const toggle = page.locator("#favorite-toggle");
    for (const added of [true, false]) {
      const ids = await toggle.evaluate((button, k) => {
        button.click();
        return JSON.parse(localStorage.getItem(k)).map((city) => city.id);
      }, key);
      await page.reload();
      expect(ids).toEqual(added ? [tokyo.id] : []);
      await expect(toggle).toHaveAttribute("aria-pressed", String(added));
    }
    await holder.close();
  });

  test("adds a search result, restores it, switches by keyboard and removes without leaving", async ({
    page,
    api,
  }) => {
    await page.goto("./");
    await expectForecastRendered(page);
    const toggle = page.locator("#favorite-toggle");
    const row = page.locator("#favorites");
    const name = page.locator("#place-name");
    await expect(toggle).toBeHidden();
    await expect(row).toBeHidden();
    await searchTokyo(page);
    await page
      .locator("#search-results")
      .getByRole("option", { name: /東京/ })
      .click();
    await expectForecastRendered(page);
    await expect(name).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAccessibleName("將東京加入收藏");
    await page.keyboard.press("Space");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const button = row.getByRole("button", { name: "東京" });
    await expect(button).toHaveAttribute("aria-current", "true");
    expect(api.forecastRequests).toHaveLength(2);
    await page.reload();
    await expect(button).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");

    await searchTokyo(page);
    await page
      .locator("#search-results")
      .getByRole("option", { name: /台北市/ })
      .click();
    await expect(name).toHaveText("台北市");
    await expect(button).not.toHaveAttribute("aria-current", "true");
    await button.press("Enter");
    await expect(name).toBeFocused();
    await expect(name).toHaveText("東京");
    await expectForecastRendered(page);
    await expect(toggle).toHaveAccessibleName("將東京移出收藏");
    await toggle.click();
    await expect(row).toBeHidden();
    await expect(name).toHaveText("東京");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await page.reload();
    await expect(name).toHaveText("東京");
    await expect(row).toBeHidden();
  });

  test("clears old values and ignores a slow forecast after a second favorite wins", async ({
    page,
  }) => {
    await seed(page, [tokyo, osaka]);
    await page.goto("./");
    await expectForecastRendered(page);
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const firstDone = Promise.withResolvers();
    await page.route(FORECAST, async (route) => {
      const lat = new URL(route.request().url()).searchParams.get("latitude");
      const data = forecastResponse();
      data.current.temperature_2m = lat === "35.69" ? 23 : 31;
      await (lat === "35.69" ? first : second).promise;
      await route.fulfill({ json: data });
      if (lat === "35.69") firstDone.resolve();
    });
    const row = page.locator("#favorites");
    const started = page.waitForRequest((req) =>
      req.url().includes("latitude=35.69"),
    );
    await row.getByText("東京").click();
    await started;
    await expect(page.locator("#temperature")).toHaveText("--°");
    await row.getByText("大阪").click();
    await expect(page.locator("#place-name")).toHaveText("大阪");
    await expect(page.locator("#temperature")).toHaveText("--°");
    second.resolve();
    await expect(page.locator("#temperature")).toHaveText("31°");
    first.resolve();
    await firstDone.promise;
    await expect(page.locator("#place-name")).toHaveText("大阪");
    await expect(page.locator("#temperature")).toHaveText("31°");
  });

  test("a favorite wins over a late fix and survives switching back to device mode", async ({
    page,
    api,
  }) => {
    await seed(page, [tokyo]);
    await ignorePermissionPrompt(page);
    await page.goto("./");
    const button = page.locator("#favorites").getByText("東京");
    await button.click();
    await expectForecastRendered(page);
    await answerPosition(page, 22.63, 120.3);
    await expect(page.locator("#place-name")).toHaveText("東京");
    expect(api.forecastRequests).toHaveLength(1);
    await page.locator("#locate-button").click();
    await expect(page.locator("#favorite-toggle")).toBeHidden();
    await answerPosition(page, 22.63, 120.3);
    await expect(page.locator("#place-name")).toHaveText("目前位置");
    await expect(button).toBeVisible();
    await expect(button).not.toHaveAttribute("aria-current", "true");
    const stored = await page.evaluate(
      ({ key, preferences }) => ({
        cities: JSON.parse(localStorage.getItem(key)),
        place: JSON.parse(localStorage.getItem(preferences)).place,
      }),
      { key, preferences },
    );
    expect(stored).toEqual({ cities: [tokyo], place: null });
  });

  test("distinguishes namesakes and explains a full list without replacing a city", async ({
    page,
    api,
  }) => {
    const cities = Array.from({ length: 10 }, (_, i) => ({
      ...osaka,
      id: "geo-" + i,
      latitude: 34 + i / 10,
      region: i === 0 ? "大阪市" : "大阪府",
    }));
    cities[2].latitude = 34.101;
    await seed(page, cities, tokyo);
    await page.goto("./");
    await expectForecastRendered(page);
    const buttons = page.locator("#favorite-list button");
    await expect(buttons).toHaveCount(10);
    await expect(buttons.first()).toContainText("大阪市");
    await expect(buttons.nth(1)).toContainText("34.10, 135.50");
    expect(new Set(await buttons.allTextContents()).size).toBe(10);
    await page.locator("#favorite-toggle").click();
    await expect(page.locator("#favorite-message")).toContainText(
      "最多可收藏 10 個城市",
    );
    await expect(page.locator("#favorite-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key),
    ).toEqual(cities);
    expect(api.forecastRequests).toHaveLength(1);
  });

  for (const count of [0, 10]) {
    test(`paints before the app loads and keeps the hero in place with ${count} favorites`, async ({
      page,
    }) => {
      const cities = Array.from({ length: count }, (_, i) => ({
        ...osaka,
        id: "geo-" + i,
        name: i ? "城市" + i : "新北市板橋區非常長的測試地名與多語言收藏項目",
      }));
      await seed(page, cities, tokyo);
      await page.setViewportSize({ width: 360, height: 800 });
      const { promise, resolve } = Promise.withResolvers();
      await page.route("**/src/main.js", async (route) => {
        await promise;
        return route.continue();
      });
      const heroTop = () =>
        page.locator("#hero").evaluate((el) => el.getBoundingClientRect().top);
      // A slow module graph must not block the first paint of the page.
      await page.goto("./", { waitUntil: "commit" });
      let initial;
      try {
        // Observe native paint entries even when Playwright controls Date
        // and the performance timeline to match our fixed forecast fixture.
        await page.evaluate(
          () =>
            new Promise((done) => {
              const observer = new PerformanceObserver((list) => {
                if (!list.getEntriesByName("first-contentful-paint").length) {
                  return;
                }
                observer.disconnect();
                done(true);
              });
              observer.observe({ type: "paint", buffered: true });
            }),
        );
        await expect(page.locator("#favorites")).toBeVisible({
          visible: count > 0,
        });
        initial = await heroTop();
      } finally {
        resolve();
      }
      await expectForecastRendered(page);
      await expect(page.locator("#favorite-list button")).toHaveCount(count);
      expect(await heroTop()).toBe(initial);
    });
  }

  test("reveals the active city in a narrow row without scrolling the page", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    const cities = Array.from({ length: 9 }, (_, i) => ({
      ...osaka,
      id: "geo-" + i,
      name: "城市" + i,
    }));
    await seed(page, cities, tokyo);
    await page.goto("./");
    await page.locator("#favorite-toggle").click();
    const current = page.locator('#favorite-list [aria-current="true"]');
    await expect(current).toHaveText("東京");
    await expect(current).toBeInViewport({ ratio: 0.99 });
    await page.reload();
    await expect(current).toBeInViewport({ ratio: 0.99 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("does not claim success when the browser rejects favorite writes", async ({
    page,
  }) => {
    await seed(page, [], tokyo);
    await page.goto("./");
    await page.evaluate((k) => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === k) throw new DOMException("Full", "QuotaExceededError");
        set.call(this, name, value);
      };
    }, key);
    await page.locator("#favorite-toggle").click();
    await expect(page.locator("#favorite-message")).toContainText(
      "無法儲存收藏",
    );
    await expect(page.locator("#favorites")).toBeHidden();
    await expect(page.locator("#favorite-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("repairs a concurrent favorite write from the same snapshot without undoing a removal", async ({
    page,
  }) => {
    await seed(page, [], tokyo);
    await page.goto("./");
    await expectForecastRendered(page);
    const other = await page.context().newPage();
    await other.route("**/second-tab", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Second tab</title>",
      }),
    );
    await other.goto("./second-tab");
    // Both tabs read the empty list, then the second commits its stale copy.
    const snapshot = await other.evaluate(
      (k) => JSON.parse(localStorage.getItem(k)),
      key,
    );
    await page.locator("#favorite-toggle").click();
    await other.evaluate(
      ({ k, cities }) => localStorage.setItem(k, JSON.stringify(cities)),
      { k: key, cities: [...snapshot, osaka] },
    );
    await expect(page.locator("#favorite-list button")).toHaveCount(2, {
      timeout: 2000,
    });
    await other.evaluate(
      ({ k, city }) => localStorage.setItem(k, JSON.stringify([city])),
      { k: key, city: osaka },
    );
    await expect(page.locator("#favorite-list button")).toHaveText(["大阪"]);
    await page.reload();
    await expect(page.locator("#favorite-list button")).toHaveText(["大阪"]);
    await other.close();
  });

  test("merges concurrent edits in two tabs and reacts to removal and clear", async ({
    page,
    context,
  }) => {
    await seed(page, [], tokyo);
    await page.goto("./");
    await expectForecastRendered(page);
    const other = await context.newPage();
    await other.route("https://**/*", (route) => route.abort());
    await other.route(FORECAST, (route) =>
      route.fulfill({ json: forecastResponse() }),
    );
    await other.addInitScript(
      ({ preferences, osaka }) => {
        localStorage.setItem(
          preferences,
          JSON.stringify({ units: "metric", place: osaka }),
        );
      },
      { preferences, osaka },
    );
    await other.goto("./");
    await expectForecastRendered(other);
    await Promise.all(
      [page, other].map((tab) => tab.locator("#favorite-toggle").click()),
    );
    for (const tab of [page, other]) {
      await expect(tab.locator("#favorite-list button")).toHaveCount(2);
      await expect(tab.locator("#favorite-toggle")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    }
    await other.locator("#favorite-toggle").click();
    await expect(page.locator("#favorite-list button")).toHaveText(["東京"]);
    await expect(other.locator("#place-name")).toHaveText("大阪");
    await other.evaluate(() => localStorage.clear());
    await expect(page.locator("#favorites")).toBeHidden();
    await expect(page.locator("#favorite-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await other.close();
  });
});

for (const device of [false, true]) {
  test(`keeps the ${device ? "device" : "default"} forecast when a manual refresh fails`, async ({
    page,
    context,
    api,
  }) => {
    await page.clock.setFixedTime(new Date("2026-11-19T02:45:00Z"));
    if (device) {
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation({ latitude: 22.627, longitude: 120.301 });
    }
    await page.goto("./");
    await expectForecastRendered(page);
    const name = await page.locator("#place-name").innerText();
    const temperature = await page.locator("#temperature").innerText();
    if (device) {
      // Small GPS jitter still maps to the same forecast coordinates.
      await context.setGeolocation({ latitude: 22.628, longitude: 120.302 });
    }
    api.allowConsoleError(/status of 400|Forecast request failed/);
    await page.route(FORECAST, (route) =>
      route.fulfill({ status: 400, json: { error: true } }),
    );
    await page.locator("#refresh-button").click();
    await expect(page.locator("#status")).toHaveAttribute("data-tone", "error");
    await expect(page.locator("#place-name")).toHaveText(name);
    expect(await page.locator("#temperature").innerText()).toBe(temperature);
    await expectForecastRendered(page);
    await expect(page.locator("#status")).toContainText("目前顯示");
  });
}

test("keeps the last device forecast when a new fix fails", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 22.627, longitude: 120.301 });
  await page.goto("./");
  await expectForecastRendered(page);
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (_, fail) => fail({ code: 2 });
  });
  await page.locator("#refresh-button").click();
  await expect(page.locator("#hero")).toHaveAttribute("aria-busy", "false");
  expect(await page.locator("#place-name").innerText()).toBe("目前位置");
  await expectForecastRendered(page);
  await expect(page.locator("#status")).toContainText("上次位置");
});

async function returnToTab(page) {
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
}

test("limits fallback retries and keeps Taipei visible during a background fix", async ({
  page,
  context,
  api,
}) => {
  await page.clock.install({ time: new Date("2026-11-19T02:45:00Z") });
  await context.grantPermissions(["geolocation"]);
  await page.addInitScript(() => {
    window.fixCalls = 0;
    navigator.geolocation.getCurrentPosition = (success, fail) => {
      if (++window.fixCalls <= 2) return fail({ code: 2 });
      window.finishFix = () =>
        success({ coords: { latitude: 22.63, longitude: 120.3 } });
    };
  });
  await page.goto("./");
  await expectForecastRendered(page);
  const calls = () => page.evaluate(() => window.fixCalls);
  expect(await calls()).toBe(2);
  await returnToTab(page);
  await returnToTab(page);
  await page.evaluate(() =>
    navigator.permissions.query({ name: "geolocation" }),
  );
  expect(await calls()).toBe(2);
  await page.clock.fastForward(61_000);
  await returnToTab(page);
  await expect.poll(calls).toBe(3);
  await returnToTab(page);
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
  await expectForecastRendered(page);
  await page.evaluate(() => window.finishFix());
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  expect(await calls()).toBe(3);
  expect(api.forecastRequests).toHaveLength(2);
});

test("throttles provider denials even when the site reports granted", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["geolocation"]);
  await page.addInitScript(() => {
    window.fixCalls = 0;
    navigator.geolocation.getCurrentPosition = (_, fail) => {
      window.fixCalls++;
      fail({ code: 1 });
    };
  });
  await page.goto("./");
  await expectForecastRendered(page);
  await returnToTab(page);
  await returnToTab(page);
  await page.evaluate(() =>
    navigator.permissions.query({ name: "geolocation" }),
  );
  expect(await page.evaluate(() => window.fixCalls)).toBe(1);
});

test("stops sending old device coordinates after location access is revoked", async ({
  page,
  context,
  api,
}) => {
  await page.clock.install({ time: new Date("2026-11-19T02:45:00Z") });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 22.627, longitude: 120.301 });
  await page.goto("./");
  await expectForecastRendered(page);
  await context.clearPermissions();
  await page.clock.fastForward(11 * 60_000);
  await returnToTab(page);
  await expect(page.locator("#status")).toContainText("上次位置", {
    timeout: 2000,
  });
  await page.clock.fastForward(5 * 60_000);
  // It is now 11:01. The retained forecast has advanced by one hour.
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(23);
  await expect(page.locator("#condition-text")).toContainText("預報推估");
  expect(api.forecastRequests).toHaveLength(1);
  await context.setGeolocation({ latitude: 24.147, longitude: 120.674 });
  await context.grantPermissions(["geolocation"]);
  await expect
    .poll(() => api.forecastRequests.at(-1)?.searchParams.get("latitude"))
    .toBe("24.15");
});

test("rechecks the device on return and clears old numbers only after moving", async ({
  page,
  context,
  api,
}) => {
  await page.clock.install({ time: new Date("2026-11-19T02:45:00Z") });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 22.627, longitude: 120.301 });
  await page.goto("./");
  await expectForecastRendered(page);
  await page.evaluate(() => {
    window.fixCalls = 0;
    navigator.geolocation.getCurrentPosition = (success) => {
      window.fixCalls++;
      window.finishFix = () =>
        success({ coords: { latitude: 24.147, longitude: 120.674 } });
    };
  });
  await page.clock.fastForward(61_000);
  const calls = () => page.evaluate(() => window.fixCalls);
  await returnToTab(page);
  await expect.poll(calls, { timeout: 2000 }).toBe(1);
  await expectForecastRendered(page);
  const { promise, resolve } = Promise.withResolvers();
  await page.route(FORECAST, async (route) => {
    await promise;
    await route.fallback();
  });
  try {
    const next = page.waitForRequest(FORECAST);
    await page.evaluate(() => window.finishFix());
    expect(new URL((await next).url()).searchParams.get("latitude")).toBe(
      "24.15",
    );
    await expect(page.locator("#temperature")).toHaveText("--°");
  } finally {
    resolve();
  }
  await expectForecastRendered(page);
  await returnToTab(page);
  await page.evaluate(() =>
    navigator.permissions.query({ name: "geolocation" }),
  );
  expect(await calls()).toBe(1);
  expect(api.forecastRequests).toHaveLength(2);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "24.14",
  );
});

test("a city selection supersedes a pending foreground fix", async ({
  page,
  context,
  api,
}) => {
  await page.clock.install({ time: new Date("2026-11-19T02:45:00Z") });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 22.627, longitude: 120.301 });
  await page.goto("./");
  await expectForecastRendered(page);
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (success) => {
      window.finishFix = () =>
        success({ coords: { latitude: 24.147, longitude: 120.674 } });
    };
  });
  await page.clock.fastForward(61_000);
  await returnToTab(page);
  await page.waitForFunction(() => typeof window.finishFix === "function");
  await searchTokyo(page);
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();
  await expectForecastRendered(page);
  await page.evaluate(() => window.finishFix());
  await expect(page.locator("#place-name")).toHaveText("東京");
  expect(
    api.forecastRequests.map((url) => url.searchParams.get("latitude")),
  ).toEqual(["22.63", "35.69"]);
});

test("advances a delayed forecast to the hour of arrival", async ({ page }) => {
  const { promise, resolve } = Promise.withResolvers();
  await page.route(FORECAST, async (route) => {
    await promise;
    return route.fallback();
  });
  const request = page.waitForRequest(FORECAST);
  await page.goto("./");
  await request;
  await page.clock.setFixedTime(new Date("2026-11-19T03:45:00Z"));
  resolve();
  await expect(page.locator("#status")).toContainText("最後更新");
  expect(await page.locator("#hourly-list > li.hour").count()).toBe(23);
  await expect(page.locator("#condition-text")).toContainText("預報推估");
});

test("drops expired now and today after sleeping beyond the hourly forecast", async ({
  page,
  api,
}) => {
  await page.clock.setFixedTime(new Date("2026-11-19T02:45:00Z"));
  await page.goto("./");
  await expectForecastRendered(page);
  api.allowConsoleError(/status of 400|Forecast request failed/);
  await page.route(FORECAST, (route) =>
    route.fulfill({ status: 400, json: { error: true } }),
  );
  await page.clock.setFixedTime(new Date("2026-11-20T03:45:00Z"));
  await returnToTab(page);
  await expect(page.locator("#status")).toHaveAttribute("data-tone", "error");
  expect(await page.locator("#hourly-list > li.hour").count()).toBe(0);
  await expect(page.locator("#daily-list > li.day")).toHaveCount(0);
  await expect(page.locator("#temperature")).toHaveText("--°");
  await expect(page.locator("#place-name")).toHaveText("台北（預設）");
});

test("rejects a response that expired while the tab slept", async ({
  page,
  api,
}) => {
  const { promise, resolve } = Promise.withResolvers();
  api.allowConsoleError(/Forecast request failed/);
  await page.route(FORECAST, async (route) => {
    await promise;
    return route.fallback();
  });
  const request = page.waitForRequest(FORECAST);
  await page.goto("./");
  await request;
  await page.clock.setFixedTime(new Date("2026-11-20T03:45:00Z"));
  resolve();
  await expect(page.locator("#status")).toContainText("預報已過期");
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(0);
  await expect(page.locator("#daily-list > li.day")).toHaveCount(0);
});

test("merges preference changes from two tabs without changing either displayed city", async ({
  page,
  context,
}) => {
  const key = "time-weather:preferences:v1";
  const saved = () =>
    page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
  await page.goto("./");
  await expectForecastRendered(page);
  const other = await context.newPage();
  await other.route("https://**/*", (route) => route.abort());
  await other.route(FORECAST, (route) =>
    route.fulfill({ json: forecastResponse() }),
  );
  await other.goto("./");
  await expectForecastRendered(other);
  await searchTokyo(page);
  await page
    .locator("#search-results")
    .getByRole("option", { name: /東京/ })
    .click();
  await expect.poll(saved).toMatchObject({ place: { name: "東京" } });
  await other.locator("#units-imperial").click();
  await expect(other.locator("#detail-feels")).toContainText("°F");
  await expect.poll(saved, { timeout: 2000 }).toMatchObject({
    units: "imperial",
    place: { name: "東京" },
  });
  await expect(other.locator("#place-name")).toHaveText("台北（預設）");
  await expect(page.locator("#place-name")).toHaveText("東京");
  await page.locator("#locate-button").click();
  await expect.poll(saved).toEqual({ units: "imperial", place: null });
  await other.close();
});

test("reopens closed search results on Enter before selecting a city", async ({
  page,
  api,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  const input = page.locator("#search-input");
  await searchTokyo(page);
  await input.press("ArrowDown");
  await input.press("Escape");
  await expect(page.locator("#search-panel")).toBeHidden();
  await input.press("Enter");
  expect(await page.locator("#place-name").innerText()).toBe("台北（預設）");
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await expect(input).toHaveAttribute(
    "aria-activedescendant",
    "search-option-1",
  );
  expect(api.geocodingRequests).toHaveLength(1);
  expect(api.forecastRequests).toHaveLength(1);
  await input.press("ArrowUp");
  await input.press("Enter");
  await expect(page.locator("#place-name")).toHaveText("東京");
});

async function setVisibility(page, state) {
  await page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

test("refreshes a fresh forecast after reconnecting in a hidden tab", async ({
  page,
  api,
}) => {
  await page.goto("./");
  await expectForecastRendered(page);
  await setVisibility(page, "hidden");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  await expect(page.locator("#status")).toContainText("目前離線");
  expect(api.forecastRequests).toHaveLength(1);
  await setVisibility(page, "visible");
  await expect(page.locator("#status")).toContainText("最後更新");
  expect(api.forecastRequests).toHaveLength(2);
  await returnToTab(page);
  await page.evaluate(() =>
    navigator.permissions.query({ name: "geolocation" }),
  );
  expect(api.forecastRequests).toHaveLength(2);
});

test.describe("time zone aliases", () => {
  test.use({ timezoneId: "Asia/Ho_Chi_Minh" });

  for (const timezone of ["Asia/Saigon", "Asia/Ho_Chi_Minh"]) {
    test(`treats ${timezone} as the local Vietnamese time zone`, async ({
      page,
    }) => {
      await page.route(FORECAST, (route) =>
        route.fulfill({
          json: forecastResponse({
            timezone,
            utc_offset_seconds: 25200,
            current: {
              ...forecastResponse().current,
              time: "2026-11-19T09:45",
            },
          }),
        }),
      );
      await page.goto("./");
      await expect(page.locator("#status")).toContainText("最後更新");
      await expect(page.locator("#clock-label")).toHaveText("現在時間");
      await expect(page.locator("#clock-zone")).toHaveText("");
    });
  }
});

test.describe("device time zone changes", () => {
  test.use({ timezoneId: "" });

  test("updates the device clock and reclassifies the selected zone on return", async ({
    page,
    context,
  }) => {
    const cdp = await context.newCDPSession(page);
    const changeZone = (timezoneId) =>
      cdp.send("Emulation.setTimezoneOverride", { timezoneId });
    await changeZone("Asia/Taipei");
    await context.grantPermissions(["geolocation"]);
    await ignorePermissionPrompt(page);
    await page.goto("./");
    const clock = page.locator("#clock-time");
    await expect(clock).toHaveText("10:45:00");
    await changeZone("Asia/Tokyo");
    await returnToTab(page);
    await expect(clock).toHaveText("11:45:00");
    await answerPosition(page, 35.6895, 139.6917);
    await expectForecastRendered(page);
    await expect(page.locator("#clock-label")).toHaveText("現在時間");
    await changeZone("Asia/Taipei");
    await returnToTab(page);
    await expect(page.locator("#clock-zone")).toHaveText("UTC+9");
    await expect(clock).toHaveText("11:45:00");
    await expect(page.locator("#status")).toContainText("10:45");
  });
});

test("accepts a late location grant when the fix arrives after the prompt guard", async ({
  page,
  context,
  api,
}) => {
  await page.clock.install({ time: new Date("2026-11-19T02:45:00Z") });
  await ignorePermissionPrompt(page);
  await page.goto("./");
  await page.clock.fastForward(2_000);
  await expectForecastRendered(page);
  await page.clock.fastForward(26_000);
  await context.grantPermissions(["geolocation"]);
  await page.evaluate(() =>
    navigator.permissions.query({ name: "geolocation" }),
  );
  await page.clock.fastForward(3_000);
  await answerPosition(page, 22.63, 120.3);
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  await expect(page.locator("#status")).not.toContainText("定位逾時");
  expect(api.forecastRequests).toHaveLength(2);
});

test("recovers from a grant after the prompt timed out without reviving the old fix", async ({
  page,
  context,
  api,
}) => {
  await page.clock.install({ time: new Date("2026-11-19T02:45:00Z") });
  await page.addInitScript(() => {
    window.fixes = [];
    navigator.geolocation.getCurrentPosition = (success) =>
      window.fixes.push(success);
  });
  await page.goto("./");
  await page.clock.fastForward(2_000);
  await expectForecastRendered(page);
  await page.clock.fastForward(28_000);
  await expect(page.locator("#status")).toContainText("定位逾時");
  await context.grantPermissions(["geolocation"]);
  await expect.poll(() => page.evaluate(() => window.fixes.length)).toBe(2);
  await page.evaluate(() => {
    window.fixes[0]({ coords: { latitude: 35.69, longitude: 139.69 } });
    window.fixes[1]({ coords: { latitude: 22.63, longitude: 120.3 } });
  });
  await expect(page.locator("#place-name")).toHaveText("目前位置");
  await expectForecastRendered(page);
  expect(
    api.forecastRequests.map((url) => url.searchParams.get("latitude")),
  ).toEqual(["25.03", "22.63"]);
});

test("keeps the location refusal visible when the fallback forecast fails", async ({
  page,
  api,
}) => {
  api.allowConsoleError(/status of 400|Forecast request failed/);
  await page.route(FORECAST, (route) =>
    route.fulfill({ status: 400, json: { error: true } }),
  );
  await page.goto("./");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-tone", "error");
  await expect(status).toContainText("HTTP 400");
  await expect(status).toContainText("未允許定位，改為顯示台北");
});

test("replaces waiting with the refusal while Taipei is loading", async ({
  page,
  api,
}) => {
  await page.addInitScript(() => {
    navigator.geolocation.getCurrentPosition = (_, fail) => {
      window.denyFix = () => fail({ code: 1 });
    };
  });
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(FORECAST, async (route) => {
    await pending;
    await route.fallback();
  });
  await page.goto("./");
  const status = page.locator("#status");
  try {
    await expect(status).toContainText("等待定位");
    await page.evaluate(() => window.denyFix());
    await expect(status).toContainText("未允許定位，改為顯示台北", {
      timeout: 2000,
    });
    await expect(status).toContainText("正在更新天氣");
    await expect(status).not.toContainText("等待定位");
  } finally {
    release();
  }
  await expectForecastRendered(page);
  await expect(status).toContainText("未允許定位");
  expect(api.forecastRequests).toHaveLength(1);
});

test("offers an explicit English search for an empty Osaka result", async ({
  page,
  api,
}) => {
  await page.route(GEOCODING, (route) => {
    const url = new URL(route.request().url());
    api.geocodingRequests.push(url);
    const results =
      url.searchParams.get("name") === "Osaka"
        ? [
            {
              id: 1853909,
              name: "大阪市",
              country: "日本",
              latitude: 34.694,
              longitude: 135.501,
            },
          ]
        : [];
    return route.fulfill({ json: { results } });
  });
  await page.goto("./");
  const input = page.locator("#search-input");
  await input.fill("大阪");
  await expect(page.locator("#search-message")).toContainText("Osaka");
  expect(api.geocodingRequests).toHaveLength(1);
  await input.press("Escape");
  await input.press("Enter");
  await expect(page.locator("#search-panel")).toBeVisible();
  expect(api.geocodingRequests).toHaveLength(1);
  await input.press("Enter");
  await expect(
    page.locator("#search-results").getByRole("option"),
  ).toContainText("大阪市");
  expect(
    api.geocodingRequests.map((url) => url.searchParams.get("name")),
  ).toEqual(["大阪", "Osaka"]);
  await input.press("Enter");
  await expect(page.locator("#place-name")).toHaveText("大阪市");
});

test("discards a late English alternative when another query takes over", async ({
  page,
}) => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(GEOCODING, async (route) => {
    const name = new URL(route.request().url()).searchParams.get("name");
    if (name === "大阪") return route.fulfill({ json: {} });
    if (name !== "Osaka") return route.fallback();
    await pending;
    return route.fulfill({ json: {} });
  });
  await page.goto("./");
  const input = page.locator("#search-input");
  await input.fill("大阪");
  await expect(page.locator("#search-message")).toContainText("Osaka");
  const started = page.waitForRequest(
    (r) => new URL(r.url()).searchParams.get("name") === "Osaka",
  );
  await input.press("Enter");
  await started;
  const cancelled = page.waitForEvent(
    "requestfailed",
    (r) => new URL(r.url()).searchParams.get("name") === "Osaka",
  );
  await searchTokyo(page);
  release();
  await cancelled;
  await expect(
    page.locator("#search-results").getByRole("option").first(),
  ).toContainText("東京");
});

test("keeps daily keyboard focus across forecast updates", async ({ page }) => {
  await page.goto("./");
  await expectForecastRendered(page);
  const summaries = page.locator("#daily-list summary");
  const day = summaries.nth(2);
  await day.focus();
  await day.press("Enter");
  const expanded = page.locator("#daily-list details[open]");
  const date = await expanded.getAttribute("data-date");
  for (const removed of [false, true]) {
    const old = await day.elementHandle();
    if (removed) {
      const data = forecastResponse();
      data.daily.time = data.daily.time.slice(0, 2);
      await page.route(FORECAST, (route) => route.fulfill({ json: data }));
    }
    await page.locator("#refresh-button").dispatchEvent("click");
    await old.waitForElementState("hidden");
    await expect(removed ? summaries.first() : day).toBeFocused({
      timeout: 1500,
    });
    if (!removed) {
      await expect(expanded).toHaveAttribute("data-date", date ?? "");
    }
  }
});

test("keeps search description in sync with visible results", async ({
  page,
}) => {
  await page.goto("./");
  const input = page.locator("#search-input");
  await searchTokyo(page);
  await expect(input).toHaveAccessibleDescription(/找到 2 個地點/);
  await input.press("Escape");
  await expect(input).not.toHaveAccessibleDescription(/找到 2 個地點/);
  await input.press("ArrowDown");
  await expect(input).toHaveAccessibleDescription(/找到 2 個地點/);
  await input.fill("");
  await expect(input).not.toHaveAccessibleDescription(/找到 2 個地點/);
  await searchTokyo(page);
  await input.fill("T");
  await expect(input).not.toHaveAccessibleDescription(/找到 2 個地點/);
});

test("keeps hourly card still for location notices at 320px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("./");
  await expectForecastRendered(page);
  const offsets = await page.evaluate(async () => {
    const { t } = await import("./src/i18n.js");
    const status = document.querySelector("#status");
    const card = document.querySelector(".hourly-card");
    const top = card.getBoundingClientRect().top;
    const shifts = {};
    for (const reason of [
      "denied",
      "insecure",
      "unsupported",
      "unavailable",
      "timeout",
      "previous",
    ]) {
      status.dataset.tone = reason === "previous" ? "warning" : "info";
      status.textContent =
        t("status.updated", { time: "10:45" }) +
        "\n" +
        t(`geo.${reason}`, { name: "台北" });
      shifts[reason] = card.getBoundingClientRect().top - top;
    }
    return shifts;
  });
  expect(offsets).toEqual({
    denied: 0,
    insecure: 0,
    unsupported: 0,
    unavailable: 0,
    timeout: 0,
    previous: 0,
  });
});

for (const width of [320, 360, 1280]) {
  test(`keeps clock weekday together at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./");
    await expectForecastRendered(page);
    const date = page.locator("#clock-date");
    await expect(date).toContainText("星期四");
    const layout = await date.evaluate(async (node) => {
      await document.fonts.ready;
      const range = document.createRange();
      const last = /** @type {Text} */ (
        node.lastChild?.lastChild ?? node.lastChild
      );
      range.setStart(last, last.length - 3);
      range.setEnd(last, last.length);
      return {
        lines: new Set([...range.getClientRects()].map((rect) => rect.top))
          .size,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    expect(layout).toEqual({ lines: 1, overflow: false });
  });
}
