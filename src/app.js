/**
 * Application controller: owns the state, talks to the APIs and tells the
 * view what to render. Data flow is one-way: events → state → view.
 */

import {
  cacheableForecastData,
  catchUpForecast,
  fetchForecastData,
  parseForecast,
  roundCoordinate,
} from "./api/forecast.js";
import { searchPlaces } from "./api/geocoding.js";
import { isAbortError } from "./api/http.js";
import { APP_CONFIG } from "./config.js";
import { describeError } from "./errors.js";
import {
  deviceTimeZone,
  formatDeviceDateTime,
  formatDeviceTime,
  formatUtcOffset,
  formatZoneOffset,
  resolveTimeZone,
} from "./format.js";
import {
  GeolocationError,
  getFreshDevicePosition,
  getLocationPermission,
} from "./geolocation.js";
import { t } from "./i18n.js";
import {
  FAVORITES_KEY,
  FAVORITES_LIMIT,
  getBrowserStorage,
  loadFavorites,
  loadForecastCache,
  loadPreferences,
  repairFavoriteEdit,
  saveForecastCache,
  savePreferences,
  setFavorite,
} from "./storage.js";
import { requireElement } from "./ui/dom.js";
import { PlaceSearch } from "./ui/search.js";
import { WeatherView } from "./ui/view.js";

/** @typedef {import("./types.js").Forecast} Forecast */
/** @typedef {import("./types.js").Place} Place */
/** @typedef {import("./types.js").Preferences} Preferences */
/** @typedef {import("./types.js").UnitSystem} UnitSystem */
/** @typedef {import("./i18n.js").MessageKey} MessageKey */
/** @typedef {import("./geolocation.js").GeolocationErrorKind} GeoErrorKind */
/** @typedef {import("./ui/view.js").ClockZone} ClockZone */
/** @typedef {typeof APP_CONFIG} AppConfig */

/** @type {Readonly<Record<GeoErrorKind, MessageKey>>} */
const GEO_MESSAGES = Object.freeze({
  insecure: "geo.insecure",
  denied: "geo.denied",
  unavailable: "geo.unavailable",
  timeout: "geo.timeout",
  unsupported: "geo.unsupported",
});

/** How often the auto-refresh loop checks whether data is due. */
const REFRESH_CHECK_MS = 60_000;

/** Data younger than this is not refetched just because the hour changed. */
const MIN_CATCH_UP_REFRESH_AGE_MS = 5 * 60_000;

class ExpiredForecastError extends Error {}

/**
 * @param {string} status
 * @param {string | null} notice
 */
function withNotice(status, notice) {
  return notice ? `${status}\n${notice}` : status;
}

export class App {
  /** @param {AppConfig} [config] */
  constructor(config = APP_CONFIG) {
    this.config = config;
    this.view = new WeatherView(config.locale);
    this.storage = getBrowserStorage();
    /** @type {Preferences} */
    this.preferences = loadPreferences(this.storage);
    this.favorites = loadFavorites(this.storage);
    /** @type {import("./storage.js").FavoriteEdit | null} */
    this.lastFavoriteEdit = null;
    /** @type {Place | null} */
    this.place = null;
    /** @type {Forecast | null} */
    this.forecast = null;
    /** Epoch ms of the last successful forecast; 0 = never. */
    this.fetchedAt = 0;
    /** @type {AbortController | null} */
    this.request = null;
    /** @type {AbortController | null} */
    this.positionRequest = null;
    this.nextLocationCheckAt = 0;
    this.deviceFixStale = false;
    this.reconnectPending = false;
    /** Extra context for the status line, e.g. why the fallback is shown. */
    /** @type {string | null} */
    this.notice = null;
    /** Consecutive failed refreshes, for backing off automatic retries. */
    this.failures = 0;
    /** Epoch ms of the last failed refresh; 0 = none. */
    this.failedAt = 0;
    /** Increments on every place change so stale async work can bail out. */
    this.selection = 0;
    this.busy = false;
    this.deviceZone = deviceTimeZone();
    /** @type {ClockZone} */
    this.clockZone = { timeZone: this.deviceZone, remote: false, label: "" };
    /** @type {PlaceSearch | null} */
    this.search = null;
  }

  start() {
    this.view.renderUnits(this.preferences.units);
    this.view.renderFavorites(this.favorites);
    this.startClock();
    this.bindControls();
    this.startAutoRefresh();
    if (this.preferences.place) {
      void this.showPlace(this.preferences.place);
    } else {
      void this.locate({ showFallbackWhileWaiting: true });
    }
  }

  bindControls() {
    const { view, config } = this;
    view.refreshButton.addEventListener("click", () => {
      if (this.busy) return;
      // While a position is pending, refresh what is shown (the temporary
      // default) instead of restarting the browser's permission prompt.
      if (this.place?.source === "search" || this.positionRequest) {
        void this.refresh();
      } else {
        void this.locate({ keepPlace: true });
      }
    });
    view.locateButton.addEventListener("click", () => void this.locate());
    view.favoriteToggle.addEventListener("click", () => this.toggleFavorite());
    view.favoriteList.addEventListener("click", (event) => {
      if (!(event.target instanceof HTMLButtonElement)) return;
      const id = event.target.dataset.id;
      const place = this.favorites.find((city) => city.id === id);
      if (place) this.selectCity(place);
    });
    window.addEventListener("storage", (event) => {
      if (event.storageArea !== this.storage) return;
      if (event.key === FAVORITES_KEY || event.key === null) {
        const edit = this.lastFavoriteEdit;
        this.lastFavoriteEdit = null;
        if (edit && event.key === FAVORITES_KEY) {
          repairFavoriteEdit(this.storage, edit, event);
        }
        this.reloadFavorites();
      }
    });
    for (const button of view.unitButtons) {
      button.addEventListener("click", () => {
        const units = button.dataset.units;
        if (units === "metric" || units === "imperial") this.setUnits(units);
      });
    }

    this.search = new PlaceSearch({
      form: requireElement("search-form", HTMLFormElement),
      input: requireElement("search-input", HTMLInputElement),
      clearButton: requireElement("search-clear", HTMLButtonElement),
      panel: requireElement("search-panel", HTMLElement),
      list: requireElement("search-results", HTMLElement),
      message: requireElement("search-message", HTMLElement),
      debounceMs: config.searchDebounceMs,
      search: (query, signal) =>
        searchPlaces(query, {
          signal,
          language: config.geocodingLanguage,
          count: config.searchResultLimit,
          baseUrl: config.geocodingUrl,
          timeoutMs: config.requestTimeoutMs,
        }),
      onSelect: (place) => this.selectCity(place),
    });

    window.addEventListener("online", () => {
      this.reconnectPending = document.visibilityState !== "visible";
      if (!this.reconnectPending) void this.refreshForeground();
    });
    void getLocationPermission().then((permission) => {
      permission?.addEventListener("change", () => {
        // Only an actual permission change bypasses the provider cooldown.
        // The OS may deny a fix while the site still reports "granted".
        this.nextLocationCheckAt = 0;
        if (permission.state === "granted") {
          void this.recheckLocation();
        } else if (this.place?.source === "device") {
          this.stopDeviceUpdates();
        }
      });
    });
    window.addEventListener("offline", () => {
      this.reconnectPending = false;
      view.renderStatus(
        withNotice(t("status.offline"), this.notice),
        "warning",
      );
    });
  }

  /** @param {Place} place */
  selectCity(place) {
    this.updatePreferences({ place });
    void this.showPlace(place);
    this.view.placeName.focus();
  }

  reloadFavorites() {
    this.favorites = loadFavorites(this.storage);
    this.view.renderFavorites(this.favorites);
    this.view.renderFavoriteState(this.place);
  }

  toggleFavorite() {
    const place = this.place;
    if (place?.source !== "search") return;
    const add = !this.favorites.some((city) => city.id === place.id);
    const result = setFavorite(this.storage, place, add, {
      onWrite: (edit) => {
        this.lastFavoriteEdit = edit;
      },
    });
    if (result !== "error") this.reloadFavorites();
    if (this.place === place && result !== "saved") {
      this.view.favoriteMessage.textContent =
        result === "full"
          ? t("favorites.full", { limit: FAVORITES_LIMIT })
          : t("favorites.error");
    }
  }

  startClock() {
    /** @type {number | undefined} */
    let timer;
    let minute = -1;
    const tick = (returning = false) => {
      if (document.visibilityState !== "visible") return;
      const now = new Date();
      // A remote zone's offset changes at its own DST transitions; recheck
      // once a minute instead of waiting for the next forecast refresh.
      const currentMinute = Math.floor(now.getTime() / 60_000);
      if (returning || currentMinute !== minute) {
        this.syncDeviceZone();
      }
      if (currentMinute !== minute) {
        minute = currentMinute;
        this.updateZoneLabel(now);
        // The visibility handler checks the location before fetching weather.
        this.catchUp(now, returning);
      }
      this.view.renderClock(now, this.clockZone);
      // Re-align to the next whole second so the display never drifts.
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 15);
    };
    // Hidden tabs do not need DOM updates. Refresh immediately when shown
    // before starting a new aligned timeout chain.
    document.addEventListener("visibilitychange", () => {
      window.clearTimeout(timer);
      timer = undefined;
      tick(true);
    });
    tick();
  }

  startAutoRefresh() {
    const { refreshIntervalMs, staleAfterMs } = this.config;
    setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        this.isOlderThan(refreshIntervalMs) &&
        this.isRetryDue()
      ) {
        void this.refresh({ background: true });
      }
    }, REFRESH_CHECK_MS);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        if (this.reconnectPending) {
          this.reconnectPending = false;
          void this.refreshForeground();
          return;
        }
        const estimated = this.forecast?.current.estimated && this.isRetryDue();
        void this.refreshForeground(
          estimated
            ? Math.min(staleAfterMs, MIN_CATCH_UP_REFRESH_AGE_MS)
            : staleAfterMs,
        );
      }
    });
  }

  /**
   * Recover a temporary default or check whether the device has moved.
   * Never replace an explicitly selected city or trigger another prompt.
   * @param {number} [ageMs]
   * @returns {Promise<boolean>}
   */
  async recheckLocation(ageMs = this.config.staleAfterMs) {
    if (
      document.visibilityState !== "visible" ||
      !this.place ||
      this.place.source === "search" ||
      this.preferences.place ||
      this.positionRequest ||
      Date.now() < this.nextLocationCheckAt
    ) {
      return false;
    }
    const selection = this.selection;
    const permission = await getLocationPermission();
    if (
      selection !== this.selection ||
      document.visibilityState !== "visible"
    ) {
      return false;
    }
    if (permission?.state !== "granted") {
      if (this.place.source !== "device") return false;
      this.stopDeviceUpdates();
      return true;
    }
    void this.locate({ keepPlace: true, backgroundAgeMs: ageMs });
    return true;
  }

  /** @param {number} [ageMs] */
  async refreshForeground(ageMs = 0) {
    const selection = this.selection;
    if (
      document.visibilityState !== "visible" ||
      (await this.recheckLocation(ageMs)) ||
      this.selection !== selection ||
      document.visibilityState !== "visible"
    ) {
      return;
    }
    // Reconnection also supersedes a request started while offline.
    if ((ageMs === 0 && this.request) || this.isOlderThan(ageMs)) {
      void this.refresh({ background: true });
    }
  }

  /**
   * After failures, wait 1, 2, 4… minutes (capped at the refresh interval)
   * before the automatic loop tries again, instead of every minute.
   */
  isRetryDue() {
    if (this.failures === 0) return true;
    const backoff = Math.min(
      REFRESH_CHECK_MS * 2 ** (this.failures - 1),
      this.config.refreshIntervalMs,
    );
    return Date.now() - this.failedAt >= backoff;
  }

  /** @param {number} ageMs */
  isOlderThan(ageMs) {
    return (
      this.place !== null && !this.busy && Date.now() - this.fetchedAt >= ageMs
    );
  }

  /** @param {Partial<Preferences>} changes */
  updatePreferences(changes) {
    // Keep the current tab's selection and units independent of other tabs.
    this.preferences = { ...this.preferences, ...changes };
    // Reloading can discard queued lock callbacks. Read, merge and write
    // in the same event handler, just as we do for favorite edits.
    savePreferences(this.storage, changes);
  }

  /** @param {UnitSystem} units */
  setUnits(units) {
    if (units === this.preferences.units) return;
    this.updatePreferences({ units });
    this.view.renderUnits(units);
    void this.refresh();
  }

  /**
   * Shows the device's position, or the default place if it is unavailable.
   * A refresh keeps the displayed location until a different fix arrives.
   * @param {object} [options]
   * @param {boolean} [options.showFallbackWhileWaiting] Show a temporary
   *   default if the initial permission prompt goes unanswered.
   * @param {boolean} [options.keepPlace] Preserve the current forecast.
   * @param {number} [options.backgroundAgeMs] Refresh unchanged places only
   *   if the forecast is at least this old on a background check.
   */
  async locate(options = {}) {
    const previous = options.keepPlace ? this.place : null;
    const selection = ++this.selection;
    this.request?.abort();
    this.request = null;
    this.positionRequest?.abort();
    const controller = new AbortController();
    this.positionRequest = controller;
    if (!previous) {
      this.place = null;
      this.forecast = null;
      // Only the explicit Locate button should forget a saved city.
      this.updatePreferences(
        options.showFallbackWhileWaiting ? {} : { place: null },
      );
      this.view.renderLocating();
      this.view.renderPending();
    }
    this.setBusy(true);
    if (options.backgroundAgeMs === undefined) {
      this.view.renderStatus(t("status.locating"));
    }
    /** @type {number | undefined} */
    let fallbackTimer;
    const permissionStatus = getLocationPermission();
    if (options.showFallbackWhileWaiting) {
      void permissionStatus.then((permission) => {
        // A granted permission answers quickly; don't flash the default.
        if (
          permission?.state === "granted" ||
          this.positionRequest !== controller
        ) {
          return;
        }
        fallbackTimer = window.setTimeout(
          () => this.showFallbackWhileLocating(controller),
          this.config.geolocationFallbackDelayMs,
        );
      });
    }

    /** @type {Place} */
    let place;
    /** @type {string | null} */
    let notice = null;
    try {
      const position = await getFreshDevicePosition({
        permissionStatus,
        timeoutMs: this.config.geolocationTimeoutMs,
        retryTimeoutMs: this.config.geolocationRetryTimeoutMs,
        guardMs:
          this.config.geolocationTimeoutMs +
          this.config.geolocationPermissionGraceMs,
        signal: controller.signal,
      });
      place = {
        id: "device",
        name: t("place.device"),
        latitude: position.latitude,
        longitude: position.longitude,
        source: "device",
      };
    } catch (error) {
      const kind =
        error instanceof GeolocationError ? error.kind : "unavailable";
      place = this.config.defaultPlace;
      notice = t(GEO_MESSAGES[kind], { name: place.name });
    }
    window.clearTimeout(fallbackTimer);
    // The user may have picked a city while we were waiting.
    if (selection !== this.selection) return;
    this.nextLocationCheckAt = Date.now() + this.config.geolocationRecheckMs;
    this.positionRequest = null;
    this.deviceFixStale = false;
    if (previous) {
      if (
        previous.source === "device" &&
        place.source === "default" &&
        this.forecast
      ) {
        this.stopDeviceUpdates();
        return;
      }
      // Match the actual coordinates used by the forecast API, not GPS jitter.
      if (
        previous.source === place.source &&
        roundCoordinate(previous.latitude) ===
          roundCoordinate(place.latitude) &&
        roundCoordinate(previous.longitude) === roundCoordinate(place.longitude)
      ) {
        this.place = place;
        this.notice = notice;
        if (
          options.backgroundAgeMs !== undefined &&
          this.forecast?.units === this.preferences.units &&
          Date.now() - this.fetchedAt < options.backgroundAgeMs
        ) {
          this.setBusy(false);
          this.view.renderStatus(this.statusMessage());
          return;
        }
        await this.refresh({
          background: options.backgroundAgeMs !== undefined,
        });
        return;
      }
    }
    if (place === this.place && (this.forecast || this.busy)) {
      // The default is already on screen; only the explanation changes.
      this.notice = notice;
      if (navigator.onLine === false) {
        this.view.renderStatus(
          withNotice(t("status.offline"), notice),
          "warning",
        );
      } else {
        this.view.renderStatus(
          this.busy
            ? withNotice(t("status.loading"), notice)
            : this.statusMessage(),
        );
      }
      return;
    }
    await this.showPlace(place, notice);
  }

  /** Keep the last readings, but never send this fix again after losing access. */
  stopDeviceUpdates() {
    this.deviceFixStale = true;
    this.selection++;
    this.positionRequest?.abort();
    this.positionRequest = null;
    this.request?.abort();
    this.request = null;
    this.setBusy(false);
    this.restoreUnits();
    if (this.forecast) {
      this.notice = t("geo.previous");
      this.view.renderStatus(this.statusMessage(), "warning");
    } else {
      const place = this.config.defaultPlace;
      void this.showPlace(place, t("geo.unavailable", { name: place.name }));
    }
  }

  /**
   * Shows the default place while the device's position is still pending,
   * without cancelling that request: if it arrives, locate() switches over.
   * @param {AbortController} controller The pending position request.
   */
  showFallbackWhileLocating(controller) {
    if (this.positionRequest !== controller || controller.signal.aborted) {
      return;
    }
    const place = this.config.defaultPlace;
    this.place = place;
    this.notice = t("status.waitingLocation", { name: place.name });
    this.forecast = null;
    this.fetchedAt = 0;
    this.view.renderPlace(place);
    if (place.timezone) this.setClockZone(place.timezone, null);
    this.view.renderPending();
    void this.refresh();
  }

  /**
   * @param {Place} place
   * @param {string | null} [notice]
   */
  async showPlace(place, notice = null) {
    this.selection += 1;
    this.positionRequest?.abort();
    this.positionRequest = null;
    this.place = place;
    this.notice = notice;
    // Never show one place's numbers under another place's name.
    this.forecast = null;
    this.fetchedAt = 0;
    this.view.renderPlace(place);
    if (place.timezone) this.setClockZone(place.timezone, null);
    if (!this.showCachedForecast(place)) this.view.renderPending();
    await this.refresh();
  }

  /**
   * Paints the last forecast saved for a searched place, if it is recent,
   * so the page has data before (or without) the network.
   * @param {Place} place
   * @returns {boolean} Whether cached data is now shown.
   */
  showCachedForecast(place) {
    if (place.source !== "search") return false;
    const now = Date.now();
    const entry = loadForecastCache(this.storage, {
      placeId: place.id,
      units: this.preferences.units,
      now,
      maxAgeMs: this.config.cacheMaxAgeMs,
    });
    if (!entry) return false;
    let forecast;
    try {
      forecast = catchUpForecast(
        parseForecast(entry.data, entry.units, this.config.hourlySlots),
        now,
      );
    } catch {
      return false;
    }
    if (!forecast) return false;
    this.forecast = forecast;
    this.fetchedAt = entry.fetchedAt;
    this.setClockZone(forecast.timezone, forecast.utcOffsetSeconds);
    this.view.renderForecast(forecast, place);
    return true;
  }

  /**
   * Remembers a fresh forecast for the next visit. Privacy: only places the
   * user searched for are cached; never the device's position or the default.
   * @param {Place} place
   * @param {unknown} data
   */
  cacheForecast(place, data) {
    if (place.source !== "search") return;
    try {
      saveForecastCache(this.storage, {
        placeId: place.id,
        units: this.preferences.units,
        fetchedAt: this.fetchedAt,
        data: cacheableForecastData(data),
      });
    } catch {
      // Caching is an optimisation; never let it break a refresh.
    }
  }

  /**
   * @param {string} timeZone
   * @param {number | null} fallbackOffsetSeconds Used if Intl cannot tell.
   */
  setClockZone(timeZone, fallbackOffsetSeconds) {
    const now = new Date();
    const zone = resolveTimeZone(timeZone);
    if (!zone || zone === resolveTimeZone(this.deviceZone)) {
      this.clockZone = { timeZone: this.deviceZone, remote: false, label: "" };
    } else {
      const fallback =
        fallbackOffsetSeconds === null
          ? timeZone
          : formatUtcOffset(fallbackOffsetSeconds);
      const label = formatZoneOffset(now, timeZone) ?? fallback;
      this.clockZone = { timeZone, remote: true, label };
    }
    this.view.renderClock(now, this.clockZone);
  }

  /**
   * Moves the displayed forecast forward when the location's hour changes,
   * so "now" and "today" stay true between refreshes. A new local day also
   * triggers a refresh, because today's high/low and sunrise have changed.
   * @param {Date} now
   * @param {boolean} returning Foreground refresh handles the network work.
   */
  catchUp(now, returning) {
    const forecast = this.forecast;
    const place = this.place;
    if (!forecast || !place) return;
    const caught = catchUpForecast(forecast, now.getTime());
    if (!caught) {
      // No hour or day remains to label "now" or "today". A failed
      // replacement must not bring the expired readings back on screen.
      this.forecast = null;
      this.fetchedAt = 0;
      this.view.renderUnavailable();
      this.view.renderStatus(t("status.expired"), "warning");
      if (!returning && !this.busy && this.isRetryDue()) {
        void this.refresh({ background: true });
      }
      return;
    }
    if (caught.hourly[0].time === forecast.hourly[0].time) return;
    this.forecast = caught;
    this.view.renderForecast(caught, place);
    // An estimate should be short-lived: fetch real observations, unless the
    // data is brand new (the API may lag the hour) or retries are backing off.
    const newDay = caught.daily[0].date !== forecast.daily[0].date;
    if (
      (newDay || caught.current.estimated) &&
      !returning &&
      !this.busy &&
      Date.now() - this.fetchedAt >= MIN_CATCH_UP_REFRESH_AGE_MS &&
      this.isRetryDue()
    ) {
      void this.refresh({ background: true });
    }
  }

  // A cached Intl formatter keeps the zone it was created in. Check the
  // device on return and once per minute, outside the per-second hot path.
  syncDeviceZone() {
    const zone = deviceTimeZone();
    if (this.deviceZone === zone) return;
    this.deviceZone = zone;
    this.setClockZone(
      this.forecast?.timezone ?? this.place?.timezone ?? zone,
      this.forecast?.utcOffsetSeconds ?? null,
    );
    // Reformat the last update without replacing a warning or an error.
    if (
      this.forecast &&
      !this.busy &&
      this.view.status.dataset.tone === "info"
    ) {
      this.view.renderStatus(this.statusMessage());
    }
  }

  /**
   * Recomputes the remote clock's "UTC±H" label for `now`.
   * @param {Date} now
   */
  updateZoneLabel(now) {
    const { timeZone, remote } = this.clockZone;
    if (!remote || !timeZone) return;
    const label = formatZoneOffset(now, timeZone);
    if (label && label !== this.clockZone.label) {
      this.clockZone = { ...this.clockZone, label };
    }
  }

  /**
   * Loads the forecast for the current place. Starting a new request cancels
   * the previous one, so out-of-order responses can never overwrite newer data.
   * @param {{ background?: boolean }} [options] Background refreshes keep the
   *   current status text until they finish.
   */
  async refresh(options = {}) {
    const place = this.place;
    // A retained device fix may be obsolete. Wait for the new coordinates.
    if (!place || (this.positionRequest && place.source !== "default")) return;
    if (place.source === "device" && this.deviceFixStale) {
      this.restoreUnits();
      return;
    }
    this.request?.abort();
    const controller = new AbortController();
    this.request = controller;
    this.setBusy(true);
    if (!options.background) {
      const parts = [t("status.loading")];
      if (
        this.forecast &&
        Date.now() - this.fetchedAt >= this.config.staleAfterMs
      ) {
        parts.unshift(t("status.stale", { time: this.staleTime() }));
      }
      // Explain a fallback right away, on its own line: it then wraps the
      // same way when "Updated" replaces "Loading", so the hero keeps its
      // height when the data arrives.
      this.view.renderStatus(withNotice(parts.join("・"), this.notice));
    }

    try {
      const { forecast: response, data } = await fetchForecastData(place, {
        units: this.preferences.units,
        forecastDays: this.config.forecastDays,
        hourlySlots: this.config.hourlySlots,
        baseUrl: this.config.forecastUrl,
        timeoutMs: this.config.requestTimeoutMs,
        signal: controller.signal,
      });
      if (controller !== this.request) return;
      // A response started before sleep may span an hour or a day boundary.
      const receivedAt = Date.now();
      const forecast = catchUpForecast(response, receivedAt);
      if (!forecast) throw new ExpiredForecastError();
      this.forecast = forecast;
      this.fetchedAt = receivedAt;
      this.failures = 0;
      this.setClockZone(forecast.timezone, forecast.utcOffsetSeconds);
      this.view.renderForecast(forecast, place);
      this.view.renderStatus(this.statusMessage());
      this.cacheForecast(place, data);
    } catch (error) {
      if (isAbortError(error) || controller !== this.request) return;
      console.error("[time-weather] Forecast request failed:", error);
      this.failures += 1;
      this.failedAt = Date.now();
      this.restoreUnits();
      const parts = [
        error instanceof ExpiredForecastError
          ? t("status.expired")
          : describeError(error),
      ];
      if (this.forecast) {
        parts.push(t("status.stale", { time: this.staleTime() }));
      } else {
        this.view.renderUnavailable();
      }
      if (navigator.onLine !== false) parts.push(t("status.retry"));
      this.view.renderStatus(
        withNotice(parts.join("・"), this.notice),
        "error",
      );
    } finally {
      if (controller === this.request) {
        this.request = null;
        this.setBusy(false);
      }
    }
  }

  /** A failed update leaves the displayed numbers in their original units. */
  restoreUnits() {
    if (this.forecast && this.forecast.units !== this.preferences.units) {
      this.updatePreferences({ units: this.forecast.units });
      this.view.renderUnits(this.forecast.units);
    }
  }

  /**
   * When the shown data was fetched: "HH:MM" today, otherwise with the date.
   */
  staleTime() {
    const { locale } = this.config;
    const sameDay =
      new Date(this.fetchedAt).toDateString() === new Date().toDateString();
    return sameDay
      ? formatDeviceTime(this.fetchedAt, locale)
      : formatDeviceDateTime(this.fetchedAt, locale);
  }

  statusMessage() {
    const time = formatDeviceTime(this.fetchedAt, this.config.locale);
    const updated = t("status.updated", { time });
    return withNotice(updated, this.notice);
  }

  /** @param {boolean} busy */
  setBusy(busy) {
    this.busy = busy;
    this.view.setBusy(busy);
  }
}
