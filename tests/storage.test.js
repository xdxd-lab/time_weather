import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  FAVORITES_KEY,
  FAVORITES_LIMIT,
  FORECAST_CACHE_KEY,
  STORAGE_KEY,
  defaultPreferences,
  loadFavorites,
  loadForecastCache,
  saveForecastCache,
  loadPreferences,
  sanitizePreferences,
  repairFavoriteEdit,
  savePreferences,
  setFavorite,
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

  it("keeps the other tab's fields and refuses to overwrite a failed read", () => {
    const store = memoryStore();
    savePreferences(store, { place: tokyo });
    savePreferences(store, { units: "imperial" });
    const unreadable = { ...store, getItem: brokenStore.getItem };
    assert.equal(savePreferences(unreadable, { units: "metric" }), false);
    assert.deepEqual(loadPreferences(store), {
      units: "imperial",
      place: tokyo,
    });
    savePreferences(store, { place: null });
    assert.deepEqual(loadPreferences(store), {
      units: "imperial",
      place: null,
    });
    store.setItem(STORAGE_KEY, "{");
    assert.equal(savePreferences(store, { place: tokyo }), true);
    assert.deepEqual(loadPreferences(store), { units: "metric", place: tokyo });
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

describe("favorite cities", () => {
  const taipei = {
    ...tokyo,
    id: "geo-1668341",
    name: "台北市",
    latitude: 25.05,
    longitude: 121.53,
  };
  const cities = Array.from({ length: 11 }, (_, i) => ({
    ...tokyo,
    id: `geo-${i}`,
  }));

  it("repairs a lost removal only while the competing city edit is current", () => {
    const store = memoryStore();
    setFavorite(store, tokyo, true);
    let removal;
    setFavorite(store, tokyo, false, {
      onWrite: (edit) => {
        removal = edit;
      },
    });
    const competing = JSON.stringify([tokyo, taipei]);
    const event = { oldValue: removal.before, newValue: competing };
    store.setItem(FAVORITES_KEY, competing);
    repairFavoriteEdit(store, removal, event);
    assert.deepEqual(loadFavorites(store), [taipei]);
    setFavorite(store, taipei, false);
    setFavorite(store, tokyo, true);
    repairFavoriteEdit(store, removal, event);
    assert.deepEqual(loadFavorites(store), [tokyo]);
  });

  it("never replays a favorite over an undo, a clear, or a different snapshot", () => {
    const store = memoryStore();
    let addition;
    setFavorite(store, tokyo, true, {
      onWrite: (edit) => {
        addition = edit;
      },
    });
    const undo = { oldValue: addition.after, newValue: "[]" };
    store.setItem(FAVORITES_KEY, undo.newValue);
    repairFavoriteEdit(store, addition, undo);
    assert.deepEqual(loadFavorites(store), []);
    store.data.clear();
    repairFavoriteEdit(store, addition, {
      oldValue: addition.after,
      newValue: null,
    });
    assert.equal(store.data.has(FAVORITES_KEY), false);
    const other = JSON.stringify([taipei]);
    repairFavoriteEdit(store, addition, {
      oldValue: addition.before,
      newValue: other,
    });
    assert.equal(store.data.has(FAVORITES_KEY), false);
    store.setItem(FAVORITES_KEY, other);
    repairFavoriteEdit(store, addition, { oldValue: "[]", newValue: other });
    assert.deepEqual(loadFavorites(store), [taipei]);
  });

  it("keeps insertion order, removes by id and leaves preferences and cache alone", () => {
    const store = memoryStore();
    assert.deepEqual(loadFavorites(store), []);
    assert.equal(setFavorite(store, tokyo, true), "saved");
    assert.equal(setFavorite(store, taipei, true), "saved");
    assert.equal(
      setFavorite(store, { ...tokyo, name: "Tokyo" }, true),
      "saved",
    );
    assert.deepEqual([...store.data.keys()], [FAVORITES_KEY]);
    assert.deepEqual(loadFavorites(store), [tokyo, taipei]);
    assert.equal(setFavorite(store, tokyo, false), "saved");
    assert.equal(setFavorite(store, tokyo, false), "saved");
    assert.deepEqual(loadFavorites(store), [taipei]);
  });

  it("ignores broken records, strips extra fields and counts unique valid ids", () => {
    const store = memoryStore();
    for (const bad of ["{", "null", "{}", "42"]) {
      store.setItem(FAVORITES_KEY, bad);
      assert.deepEqual(loadFavorites(store), []);
    }
    store.setItem(
      FAVORITES_KEY,
      JSON.stringify([
        null,
        "x",
        { ...tokyo, source: "device" },
        { ...tokyo, source: "default" },
        { ...tokyo, longitude: 181 },
        { ...tokyo, name: "" },
        { ...tokyo, id: 123 },
        { ...cities[0], extra: "discard me" },
        ...cities,
      ]),
    );
    assert.deepEqual(loadFavorites(store), cities.slice(0, 10));
  });

  it("refuses device and fallback locations even on direct writes", () => {
    const store = memoryStore();
    for (const source of ["device", "default"]) {
      assert.equal(setFavorite(store, { ...tokyo, source }, true), "error");
    }
    assert.equal(store.data.size, 0);
  });

  it("merges with the latest stored list and never evicts a city at capacity", () => {
    const store = memoryStore();
    assert.equal(FAVORITES_LIMIT, 10);
    store.setItem(FAVORITES_KEY, JSON.stringify(cities.slice(0, 9)));
    assert.equal(setFavorite(store, cities[9], true), "saved");
    assert.equal(setFavorite(store, cities[10], true), "full");
    assert.deepEqual(loadFavorites(store), cities.slice(0, 10));
    assert.equal(setFavorite(store, cities[0], false), "saved");
    assert.equal(setFavorite(store, cities[10], true), "saved");
    assert.deepEqual(loadFavorites(store), cities.slice(1));
  });

  it("reports unavailable storage, failed reads and quota errors without losing data", () => {
    for (const store of [null, brokenStore]) {
      assert.deepEqual(loadFavorites(store), []);
      assert.equal(setFavorite(store, tokyo, true), "error");
    }
    const store = memoryStore();
    setFavorite(store, tokyo, true);
    assert.equal(
      setFavorite({ ...store, getItem: brokenStore.getItem }, taipei, true),
      "error",
    );
    assert.equal(
      setFavorite({ ...store, setItem: brokenStore.setItem }, tokyo, false),
      "error",
    );
    assert.deepEqual(loadFavorites(store), [tokyo]);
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
