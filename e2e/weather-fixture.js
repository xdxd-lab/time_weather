import { test as base, expect } from "@playwright/test";
import {
  forecastResponse,
  geocodingResponse,
} from "../tests/helpers/fixtures.js";

export const fixedTime = Date.parse("2026-11-19T02:45:00Z");
export const FORECAST = "https://api.open-meteo.com/v1/forecast?**";
export const GEOCODING = "https://geocoding-api.open-meteo.com/v1/search?**";
export const TOKYO_ZONE = {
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

export const test = base.extend(
  /** @type {import("@playwright/test").Fixtures<{ api: ApiMock }>} */ ({
    api: [
      async ({ page }, use) => {
        // The response fixture covers 19 November 2026, not the host's date.
        await page.clock.setFixedTime(fixedTime);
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
export async function expectForecastRendered(page) {
  await expect(page.locator("#hourly-list > li.hour")).toHaveCount(24);
  await expect(page.locator("#daily-list > li.day")).toHaveCount(7);
  await expect(page.locator("#temperature")).not.toHaveText("--°");
}
