import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  FORECAST_CACHE_KEY,
  STORAGE_KEY,
  defaultPreferences,
  loadForecastCache,
  saveForecastCache,
  loadPreferences,
  sanitizePreferences,
  savePreferences,
} from "../src/storage.js";

function memoryStore() {
  /** @type {Map<string, string>} */
  const data = new Map();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, String(value));
    },
  };
}

const brokenStore = {
  getItem() {
    throw new Error("SecurityError: storage is disabled");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
};

const tokyo = {
  id: "geo-1850147",
  name: "東京",
  region: "東京都",
  country: "日本",
  latitude: 35.6895,
  longitude: 139.69171,
  timezone: "Asia/Tokyo",
  source: "search",
};

describe("preferences storage", () => {
  it("starts with metric units and no saved place", () => {
    assert.deepEqual(defaultPreferences(), { units: "metric", place: null });
    assert.deepEqual(loadPreferences(memoryStore()), defaultPreferences());
    assert.deepEqual(loadPreferences(null), defaultPreferences());
  });

  it("round-trips units and a searched place", () => {
    const store = memoryStore();
    const preferences = { units: "imperial", place: tokyo };
    assert.equal(savePreferences(store, preferences), true);
    assert.deepEqual(loadPreferences(store), preferences);
  });

  it("never stores the device's position", () => {
    const store = memoryStore();
    const device = { ...tokyo, id: "device", source: "device" };
    savePreferences(store, { units: "metric", place: device });
    assert.deepEqual(JSON.parse(store.data.get(STORAGE_KEY) ?? "{}"), {
      units: "metric",
      place: null,
    });
  });

  it("ignores corrupt or tampered data", () => {
    const store = memoryStore();
    store.setItem(STORAGE_KEY, "{not json");
    assert.deepEqual(loadPreferences(store), defaultPreferences());

    store.setItem(
      STORAGE_KEY,
      JSON.stringify({ units: "kelvin", place: { ...tokyo, latitude: 200 } }),
    );
    assert.deepEqual(loadPreferences(store), defaultPreferences());
  });

  it("survives storage that throws", () => {
    assert.deepEqual(loadPreferences(brokenStore), defaultPreferences());
    assert.equal(savePreferences(brokenStore, defaultPreferences()), false);
  });

  it("drops unknown fields from saved places", () => {
    const preferences = sanitizePreferences({
      units: "metric",
      place: { ...tokyo, script: "<img onerror=alert(1)>" },
    });
    assert.deepEqual(preferences.place, tokyo);
  });
});

describe("forecast cache", () => {
  const entry = {
    placeId: "geo-1850147",
    units: /** @type {const} */ ("metric"),
    fetchedAt: 1_000_000,
    data: { timezone: "Asia/Tokyo" },
  };
  const query = {
    placeId: "geo-1850147",
    units: "metric",
    now: 1_000_000 + 60_000,
    maxAgeMs: 3_600_000,
  };

  it("round-trips a matching, recent entry", () => {
    const store = memoryStore();
    assert.equal(saveForecastCache(store, entry), true);
    assert.ok(store.data.has(FORECAST_CACHE_KEY));
    assert.deepEqual(loadForecastCache(store, query), entry);
  });

  it("ignores another place, other units, old or future data", () => {
    const store = memoryStore();
    saveForecastCache(store, entry);
    assert.equal(loadForecastCache(store, { ...query, placeId: "x" }), null);
    assert.equal(
      loadForecastCache(store, { ...query, units: "imperial" }),
      null,
    );
    assert.equal(
      loadForecastCache(store, { ...query, now: entry.fetchedAt + 3_600_001 }),
      null,
    );
    assert.equal(
      loadForecastCache(store, { ...query, now: entry.fetchedAt - 1 }),
      null,
    );
  });

  it("survives missing, corrupt or blocked storage", () => {
    const store = memoryStore();
    assert.equal(loadForecastCache(store, query), null);
    store.setItem(FORECAST_CACHE_KEY, "{not json");
    assert.equal(loadForecastCache(store, query), null);
    store.setItem(FORECAST_CACHE_KEY, "null");
    assert.equal(loadForecastCache(store, query), null);
    store.setItem(
      FORECAST_CACHE_KEY,
      JSON.stringify({ ...entry, fetchedAt: "1" }),
    );
    assert.equal(loadForecastCache(store, query), null);
    assert.equal(loadForecastCache(null, query), null);
    assert.equal(loadForecastCache(brokenStore, query), null);
    assert.equal(saveForecastCache(null, entry), false);
    assert.equal(saveForecastCache(brokenStore, entry), false);
  });
});
