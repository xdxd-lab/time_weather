/**
 * Browser entry point. App owns the state and binds the page's controls;
 * keep this module limited to bootstrapping and startup failure reporting.
 */

import { App } from "./app.js";
import { initSounds } from "./sounds.js";
import { initSky } from "./sky.js";

try {
  new App().start();
} catch (error) {
  // Leave a readable status if a markup mismatch or another startup error
  // prevents the app from initializing.
  console.error("[time-weather] Failed to start:", error);
  const status = document.getElementById("status");
  if (status) {
    // Deliberately not from i18n.js: this must work even if that failed.
    status.textContent = "頁面載入失敗，請重新整理後再試";
    status.dataset.tone = "error";
  }
}

// Failure of an optional panel must not disable the clock or forecast.
for (const init of [initSky, initSounds]) {
  Promise.resolve()
    .then(() => init())
    .catch((error) => {
      console.error("[time-weather] Panel initialization failed", error);
    });
}
