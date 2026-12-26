import { it } from "node:test";
import assert from "node:assert/strict";
import { collectSky, createLiveSky } from "../scripts/live-sky.mjs";

it("limits live requests to public endpoints and keeps the healthy providers", async () => {
  const addresses = [];
  const data = await collectSky(
    async (url, timeout) => {
      addresses.push(url);
      assert.equal(timeout, 8000);
      if (url.includes("swpc")) {
        return [
          { kp: 7, observed: "observed", time_tag: "2026-12-25T00:00:00" },
        ];
      }
      throw new Error("offline");
    },
    () => Date.parse("2026-12-25T01:00Z"),
  );
  assert.equal(addresses.length, 4);
  assert.deepEqual(data.incomplete, ["recent", "launches", "nasa"]);
  assert.equal(data.events[0].kind, "observed");
});
it("coalesces simultaneous tabs and backs off on failed refresh", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  let requests = 0;
  let now = 0;
  const server = createLiveSky(
    async () => {
      requests++;
      if (requests === 2) throw new Error("unavailable");
      return { updated: now, incomplete: [], events: [] };
    },
    () => now,
  );
  server.warm();
  const [a, b] = await Promise.all([server.get(), server.get()]);
  assert.equal(a, b);
  assert.match(a, /^export default /);
  assert.equal(requests, 1);
  now = 3599999;
  assert.equal(await server.get(), a);
  now++;
  assert.equal(await server.get(), a);
  assert.equal(await server.get(), a);
  assert.equal(requests, 2);
  now += 900000;
  assert.notEqual(await server.get(), a);
  assert.equal(requests, 3);
});
it("bounds first paint and never turns a failed request into fresh data", async (ctx) => {
  ctx.mock.method(console, "warn", () => {});
  const failed = createLiveSky(async () => {
    throw new Error("offline");
  });
  assert.equal(await failed.get(), null);
  let resolve;
  const slow = createLiveSky(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
    Date.now,
    5,
  );
  assert.equal(await slow.get(), null);
  resolve({ updated: 123, incomplete: ["nasa"], events: [] });
  assert.match(await slow.get(), /"updated":123/);
});
