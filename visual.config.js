import { defineConfig } from "@playwright/test";
import config from "./playwright.config.js";

// Keep platform-specific screenshots out of the normal e2e/CI suite.
export default defineConfig({
  ...config,
  testMatch: "visual.js",
  workers: 1,
  retries: 0,
  outputDir: "test-results/visual",
  reporter: [
    ["list"],
    ["json", { outputFile: "test-results/visual/summary.json" }],
  ],
  webServer: { ...config.webServer, reuseExistingServer: false },
  use: {
    ...config.use,
    // Full-page captures follow a scroll. Avoid reusing partially painted tiles.
    launchOptions: {
      args: ["--disable-partial-raster", "--num-raster-threads=1"],
    },
    timezoneId: "Asia/Taipei",
    reducedMotion: "reduce",
    serviceWorkers: "block",
    deviceScaleFactor: 1,
  },
});
