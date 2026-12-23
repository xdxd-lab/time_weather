import { expect, test } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("returns a styled 404 and a working home link at nested paths", async ({
  page,
  baseURL,
}) => {
  await page.route(
    (url) => url.hostname !== "127.0.0.1",
    (route) => route.abort(),
  );
  const response = await page.goto("./missing/a/deep/link");
  expect(response?.status()).toBe(404);
  await expect(
    page.getByRole("heading", { name: "找不到這個頁面" }),
  ).toBeVisible();
  await expect(page.locator("main")).toHaveCSS("display", "flex");
  expect(
    await page.locator("img").evaluate((image) => image.naturalWidth),
  ).toBeGreaterThan(0);
  await page.getByRole("link", { name: "回到首頁" }).click();
  await expect(page).toHaveURL(baseURL);
  await expect(page.locator("#hourly-title")).toBeVisible();
});
