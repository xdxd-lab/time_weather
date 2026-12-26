// Opt-in local preview. Cache in this server only; never write the repository.
// No request URL, headers, location or settings are forwarded to a provider.
import { download, feeds, snapshot } from "./refresh-sky.mjs";

const hour = 3600000;

export async function collectSky(read = download, clock = Date.now) {
  const results = {};
  await Promise.all(
    Object.entries(feeds).map(async ([name, url]) => {
      try {
        results[name] = await read(url, 8000);
      } catch {
        // snapshot reports missing/invalid sources; all unavailable throws.
      }
    }),
  );
  return snapshot(results, clock());
}

export function createLiveSky(
  load = collectSky,
  clock = Date.now,
  wait = 2500,
) {
  let cached = null;
  let retryAt = 0;
  let pending;
  async function refresh() {
    try {
      const data = await load();
      cached = "export default " + JSON.stringify(data) + ";\n";
      retryAt = clock() + (data.incomplete.length ? hour / 4 : hour);
      if (data.incomplete.length) {
        console.warn("Sky preview missing:", data.incomplete.join(", "));
      }
    } catch {
      retryAt = clock() + hour / 4;
      console.warn("Sky preview unavailable. Using the last snapshot.");
    } finally {
      pending = undefined;
    }
    return cached;
  }
  function warm() {
    if (clock() >= retryAt && !pending) {
      pending = Promise.resolve().then(refresh);
    }
    return pending;
  }
  async function get() {
    const current = warm();
    if (!current) return cached;
    let timer;
    try {
      return await Promise.race([
        current,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(cached), wait);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { warm, get };
}
