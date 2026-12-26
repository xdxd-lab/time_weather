import { it } from "node:test";
import assert from "node:assert/strict";
import { almanac } from "../scripts/almanac.mjs";
import { snapshot, parseKp } from "../scripts/refresh-sky.mjs";
it("keeps valid feeds when other providers fail and stops before publishing when all fail", () => {
  assert.throws(() => snapshot({}, 0), /No valid sky feeds/);
  const weather = [
    {
      time_tag: "2026-12-25T03:00:00",
      observed: "estimated",
      kp: 4.67,
      noaa_scale: "G1",
    },
  ];
  const partial = snapshot({ weather }, Date.parse("2026-12-25T05:00Z"));
  assert.deepEqual(partial.incomplete, ["recent", "launches", "nasa"]);
  assert.equal(partial.events[0].kind, "estimated");
  assert.equal(parseKp([{ ...weather[0], noaa_scale: null }]).length, 0);
});
it("retains predicted maxima independently of publication timestamps", () => {
  assert.ok(almanac.length >= 9);
  for (const entry of almanac) {
    assert.ok(Number.isFinite(entry.time) && entry.end >= entry.time);
    assert.match(entry.url, /^https:\/\/www\.(imo\.net|timeanddate\.com)\//u);
  }
});
