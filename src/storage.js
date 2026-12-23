/**
 * Persists user preferences in Web Storage. Browser policies or quota errors
 * can block access, so reads fall back to defaults and writes report failure
 * without interrupting the current session.
 *
 * Privacy: only places the user explicitly searched for are saved. A device
 * position is never written to storage.
 */

/** @typedef {import("./types.js").Preferences} Preferences */
/** @typedef {import("./types.js").Place} Place */
/** @typedef {Pick<Storage, "getItem" | "setItem">} KeyValueStore */

/** Versioned so a future format change can migrate or ignore old data. */
export const STORAGE_KEY = "time-weather:preferences:v1";
export const FAVORITES_KEY = "time-weather:favorites:v1";
export const FAVORITES_LIMIT = 10;

/** @returns {Preferences} */
export function defaultPreferences() {
  return { units: "metric", place: null };
}

/**
 * Returns `window.localStorage`, or null when the browser blocks it.
 * @returns {KeyValueStore | null}
 */
export function getBrowserStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} value
 * @param {number} limit
 */
function isCoordinate(value, limit) {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= limit
  );
}

/**
 * @param {unknown} value
 * @returns {string | undefined}
 */
function optionalText(value) {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Accepts only a well-formed searched place; anything else becomes null.
 * @param {unknown} value
 * @returns {Place | null}
 */
export function sanitizePlace(value) {
  if (typeof value !== "object" || value === null) return null;
  const raw = /** @type {Record<string, unknown>} */ (value);
  const id = optionalText(raw.id);
  const name = optionalText(raw.name);
  if (!id || !name || raw.source !== "search") return null;
  if (!isCoordinate(raw.latitude, 90) || !isCoordinate(raw.longitude, 180)) {
    return null;
  }
  return {
    id,
    name,
    region: optionalText(raw.region),
    country: optionalText(raw.country),
    latitude: /** @type {number} */ (raw.latitude),
    longitude: /** @type {number} */ (raw.longitude),
    timezone: optionalText(raw.timezone),
    source: "search",
  };
}

/**
 * @param {string | null} raw
 * @returns {Place[]}
 */
function parseFavorites(raw) {
  if (!raw) return [];
  let entries;
  try {
    entries = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(entries)) return [];
  /** @type {Place[]} */
  const places = [];
  for (const entry of entries) {
    const place = sanitizePlace(entry);
    if (!place || places.some((item) => item.id === place.id)) continue;
    places.push(place);
    if (places.length === FAVORITES_LIMIT) break;
  }
  return places;
}

/** @param {KeyValueStore | null} storage */
export function loadFavorites(storage) {
  try {
    return storage ? parseFavorites(storage.getItem(FAVORITES_KEY)) : [];
  } catch {
    return [];
  }
}

/** @typedef {{ before: string | null, after: string, place: Place, add: boolean }} FavoriteEdit */

/**
 * Apply the user's intended state to the latest list. Never turn a failed
 * read into a write of an empty list, or invert another tab's identical edit.
 * @param {KeyValueStore | null} storage
 * @param {Place} place
 * @param {boolean} add
 * @param {{onWrite?: (edit: FavoriteEdit) => void, expected?: string}} [options]
 * @returns {"saved" | "full" | "error"}
 */
export function setFavorite(storage, place, add, options = {}) {
  const city = sanitizePlace(place);
  if (!storage || !city) return "error";
  try {
    const before = options.expected ?? storage.getItem(FAVORITES_KEY);
    const places = parseFavorites(before);
    const index = places.findIndex((item) => item.id === city.id);
    if (add === index >= 0) return "saved";
    if (add) {
      if (places.length >= FAVORITES_LIMIT) return "full";
      places.push(city);
    } else {
      places.splice(index, 1);
    }
    const after = JSON.stringify(places);
    // A repair must use the exact event snapshot or give up. Recheck it
    // immediately before writing, especially if another tab cleared storage.
    if (
      options.expected !== undefined &&
      storage.getItem(FAVORITES_KEY) !== before
    ) {
      return "error";
    }
    storage.setItem(FAVORITES_KEY, after);
    options.onWrite?.({ before, after, place: city, add });
    return "saved";
  } catch {
    return "error";
  }
}

/**
 * If two tabs edited different cities from the same list, the second
 * snapshot may have replaced the first. Only repair a single sibling edit
 * still in storage. Never replay over a newer list, a clear, or an edit of
 * the same city (including a deliberate undo).
 * @param {KeyValueStore | null} storage
 * @param {FavoriteEdit} edit
 * @param {Pick<StorageEvent, "oldValue" | "newValue">} event
 */
export function repairFavoriteEdit(storage, edit, { oldValue, newValue }) {
  if (
    !storage ||
    !newValue ||
    (oldValue !== edit.before && oldValue !== edit.after)
  ) {
    return;
  }
  const changed = new Set(parseFavorites(edit.before).map((city) => city.id));
  for (const { id } of parseFavorites(newValue)) {
    if (!changed.delete(id)) changed.add(id);
  }
  if (changed.size !== 1 || changed.has(edit.place.id)) return;
  setFavorite(storage, edit.place, edit.add, { expected: newValue });
}

/**
 * Coerces unknown data (e.g. parsed JSON) into valid preferences.
 * @param {unknown} value
 * @returns {Preferences}
 */
export function sanitizePreferences(value) {
  const preferences = defaultPreferences();
  if (typeof value !== "object" || value === null) return preferences;
  const raw = /** @type {Record<string, unknown>} */ (value);
  if (raw.units === "metric" || raw.units === "imperial") {
    preferences.units = raw.units;
  }
  preferences.place = sanitizePlace(raw.place);
  return preferences;
}

/** @param {string | null} raw */
function parsePreferences(raw) {
  try {
    return raw ? sanitizePreferences(JSON.parse(raw)) : defaultPreferences();
  } catch {
    return defaultPreferences();
  }
}

/**
 * @param {KeyValueStore | null} storage
 * @returns {Preferences}
 */
export function loadPreferences(storage) {
  try {
    return storage
      ? parsePreferences(storage.getItem(STORAGE_KEY))
      : defaultPreferences();
  } catch {
    return defaultPreferences();
  }
}

/**
 * Merge only the fields the user changed. If the read fails, do not
 * replace another tab's preferences with this tab's defaults.
 * @param {KeyValueStore | null} storage
 * @param {Partial<Preferences>} changes
 * @returns {boolean} Whether the preferences were written.
 */
export function savePreferences(storage, changes) {
  if (!storage) return false;
  try {
    const latest = parsePreferences(storage.getItem(STORAGE_KEY));
    const updated = sanitizePreferences({ ...latest, ...changes });
    storage.setItem(STORAGE_KEY, JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}

/**
 * The last forecast for a place the user searched for. Forecasts for the
 * device position or the default place are never written.
 */
export const FORECAST_CACHE_KEY = "time-weather:forecast:v1";

/**
 * @typedef {object} CachedForecast
 * @property {string} placeId
 * @property {import("./types.js").UnitSystem} units
 * @property {number} fetchedAt Epoch ms.
 * @property {unknown} data Raw API fields; re-validated when loaded.
 */

/**
 * @param {KeyValueStore | null} storage
 * @param {CachedForecast} entry
 * @returns {boolean} Whether the entry was written.
 */
export function saveForecastCache(storage, entry) {
  if (!storage) return false;
  try {
    storage.setItem(FORECAST_CACHE_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns the cached entry if it matches the place and units and is younger
 * than `maxAgeMs`. The `data` field is still untrusted.
 * @param {KeyValueStore | null} storage
 * @param {{ placeId: string, units: string, now: number, maxAgeMs: number }} query
 * @returns {CachedForecast | null}
 */
export function loadForecastCache(storage, query) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(FORECAST_CACHE_KEY);
    if (!raw) return null;
    /** @type {unknown} */
    const value = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const entry = /** @type {Record<string, unknown>} */ (value);
    const age =
      typeof entry.fetchedAt === "number" ? query.now - entry.fetchedAt : NaN;
    if (
      entry.placeId !== query.placeId ||
      entry.units !== query.units ||
      !(age >= 0 && age <= query.maxAgeMs)
    ) {
      return null;
    }
    return /** @type {CachedForecast} */ (entry);
  } catch {
    return null;
  }
}
