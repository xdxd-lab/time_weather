import { roundHalfAwayFromZero } from "./format.js";

const width = 240;
export const trendHeight = 44;
const inset = 6;

/**
 * Geometry in the chart's SVG coordinate system. Preserve the original slot
 * indices across gaps so the time axis, pointer and keyboard agree.
 * @param {readonly (number | null)[]} temperatures
 */
export function buildTrend(temperatures) {
  const values = temperatures
    .filter((value) => value !== null)
    .filter(Number.isFinite);
  if (values.length < 2) return null;

  const low = Math.min(...values);
  const high = Math.max(...values);
  // Use the displayed tick values for the projection as well as the labels.
  const centre = roundHalfAwayFromZero(low, 1);
  const bottom =
    low === high ? roundHalfAwayFromZero(centre - 1, 1) : Math.floor(low);
  const top =
    low === high ? roundHalfAwayFromZero(centre + 1, 1) : Math.ceil(high);
  const y = (/** @type {number} */ value) =>
    roundHalfAwayFromZero(
      inset + ((top - value) / (top - bottom)) * (trendHeight - 2 * inset),
      2,
    );
  const ticks = [top, roundHalfAwayFromZero((top + bottom) / 2, 1), bottom].map(
    (value) => ({
      value,
      y: y(value),
    }),
  );
  const grid = ticks.map((tick) => `M0 ${tick.y}h${width}`).join(" ");
  const line = [];
  const area = [];
  /** @type {(number|null)[]} */
  const positions = [];
  const dots = [];
  let start = null;
  let last = "";
  for (const [index, value] of temperatures.entries()) {
    if (value === null || !Number.isFinite(value)) {
      positions.push(null);
      if (start !== null) area.push(`L${last} ${trendHeight}H${start}Z`);
      start = null;
      continue;
    }
    const x = ((index * width) / (temperatures.length - 1)).toFixed(2);
    const height = y(value);
    positions.push(height);
    // A lone SVG move has no stroke. Render isolated readings as round dots.
    if (start === null && !Number.isFinite(temperatures[index + 1])) {
      dots.push({ index, y: height });
    }
    const point = `${start === null ? "M" : "L"}${x} ${height.toFixed(2)}`;
    line.push(point);
    area.push(point);
    start ??= x;
    last = x;
  }
  if (start !== null) area.push(`L${last} ${trendHeight}H${start}Z`);
  return {
    low,
    high,
    ticks,
    grid,
    positions,
    dots,
    line: line.join(" "),
    area: area.join(" "),
  };
}
