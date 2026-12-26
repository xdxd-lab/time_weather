import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildTrend, trendHeight } from "../src/trend.js";

describe("buildTrend scale", () => {
  it("floors negative lows and ceils fractional highs", () => {
    const trend = buildTrend([-2.25, 3.1]);
    assert.deepEqual(
      trend.ticks.map(({ value }) => value),
      [4, 0.5, -3],
    );
    assert.equal(trend.low, -2.25);
    assert.equal(trend.high, 3.1);
  });

  it("keeps half-degree tick labels", () => {
    const trend = buildTrend([-2, 1]);
    assert.deepEqual(
      trend.ticks.map(({ value }) => value),
      [1, -0.5, -2],
    );
  });

  it("keeps negative readings inside the rounded bounds", () => {
    const trend = buildTrend([-9.8, -7, -4.1]);
    assert.deepEqual(trend.ticks, [
      { value: -4, y: 6 },
      { value: -7, y: 22 },
      { value: -10, y: 38 },
    ]);
    assert.deepEqual(trend.positions, [36.93, 22, 6.53]);
  });

  it("centres equal temperatures and includes zero", () => {
    const flat = buildTrend([0, 0]);
    assert.equal(flat.low, 0);
    assert.equal(flat.high, 0);
    assert.deepEqual(
      flat.ticks.map(({ value }) => value),
      [1, 0, -1],
    );
    assert.deepEqual(flat.positions, [trendHeight / 2, trendHeight / 2]);
    const fractional = buildTrend([-1.2, -1.2]);
    assert.deepEqual(fractional.positions, [22, 22]);
    assert.deepEqual(
      fractional.ticks.map(({ value }) => value),
      [-0.2, -1.2, -2.2],
    );
  });

  it("retains three-decimal Fahrenheit values while rounding axis labels", () => {
    const trend = buildTrend([68.333, 68.667]);
    assert.equal(trend.low, 68.333);
    assert.equal(trend.high, 68.667);
    assert.deepEqual(
      trend.ticks.map(({ value }) => value),
      [69, 68.5, 68],
    );
  });
});

describe("buildTrend positions and gaps", () => {
  it("preserves time-slot spacing and breaks both line and area at missing data", () => {
    const trend = buildTrend([0, null, 2]);
    assert.deepEqual(trend.positions, [38, null, 6]);
    assert.deepEqual(trend.dots, [
      { index: 0, y: 38 },
      { index: 2, y: 6 },
    ]);
    assert.deepEqual(buildTrend([0, 1, null, 2, null, 3, 4]).dots, [
      { index: 3, y: 22 },
    ]);
    assert.equal(trend.line, "M0.00 38.00 M240.00 6.00");
    assert.equal(
      trend.area,
      "M0.00 38.00 L0.00 44H0.00Z M240.00 6.00 L240.00 44H240.00Z",
    );
    assert.equal(trend.grid, "M0 6h240 M0 22h240 M0 38h240");
  });

  it("returns null when fewer than two finite points remain", () => {
    assert.equal(buildTrend([]), null);
    assert.equal(buildTrend([5]), null);
    assert.equal(buildTrend([null, 5, null]), null);
    assert.equal(buildTrend([Number.NaN, Number.POSITIVE_INFINITY, 0]), null);
  });

  it("treats non-finite entries as gaps without changing remaining slot indices", () => {
    const trend = buildTrend([0, Number.NaN, Number.POSITIVE_INFINITY, 2]);
    assert.deepEqual(trend.positions, [38, null, null, 6]);
    assert.equal(trend.line, "M0.00 38.00 M240.00 6.00");
  });
});
