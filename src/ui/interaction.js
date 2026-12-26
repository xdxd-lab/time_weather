import {
  formatLocalTime,
  formatPercent,
  formatTemperature,
} from "../format.js";
import { trendHeight } from "../trend.js";
import { t } from "../i18n.js";
import { describeWeather } from "../weather-codes.js";
import { requireElement, setText } from "./dom.js";

/**
 * This preference carries no location data. A system request for less motion
 * always takes precedence, even over a previously saved "on" setting.
 */
export function bindMotion() {
  const key = "time-weather:motion:v1";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const toggle = requireElement("motion-toggle", HTMLButtonElement);
  let enabled = true;
  try {
    enabled = localStorage.getItem(key) !== "off";
  } catch {
    // The control is still useful for the lifetime of this page.
  }
  const sync = () => {
    const active = enabled && !reduced.matches;
    toggle.setAttribute("aria-pressed", String(active));
    toggle.setAttribute("aria-disabled", String(reduced.matches));
    toggle.title = t(
      reduced.matches ? "motion.reduced" : active ? "motion.on" : "motion.off",
    );
    toggle.setAttribute("aria-description", toggle.title);
    document.body.dataset.motion = active && !document.hidden ? "on" : "off";
  };
  toggle.addEventListener("click", () => {
    if (reduced.matches) return;
    enabled = !enabled;
    sync();
    try {
      localStorage.setItem(key, enabled ? "on" : "off");
    } catch {
      // Storage is optional.
    }
  });
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  sync();
}

/** @param {KeyboardEvent} event @param {number} index @param {number} last */
function targetIndex(event, index, last) {
  if (event.ctrlKey || event.metaKey || event.altKey || last < 0) return null;
  switch (event.key) {
    case "Home":
      return 0;
    case "End":
      return last;
    case "ArrowUp":
    case "ArrowRight":
      return Math.min(last, index + 1);
    case "ArrowDown":
    case "ArrowLeft":
      return Math.max(0, index - 1);
    default:
      return null;
  }
}

/**
 * The strip and plot share one selected time. A refresh preserves it by
 * local hour (never by index), while a new city starts at Now.
 */
export class HourPicker {
  plot = requireElement("trend-plot", HTMLElement);
  guide = requireElement("trend-guide", HTMLElement);
  time = requireElement("trend-time", HTMLElement);
  temperature = requireElement("trend-temp", HTMLElement);
  rain = requireElement("trend-rain", HTMLElement);
  /** @type {import("../types.js").HourlySlot[]} */
  slots = [];
  /** @type {(number | null)[]} */
  positions = [];
  index = 0;
  placeId = "";
  /** @type {import("../types.js").UnitSystem} */
  units = "metric";

  /** @param {HTMLOListElement} list */
  constructor(list) {
    this.list = list;
    for (const control of [list, this.plot]) {
      control.addEventListener("keydown", (event) => {
        const index = targetIndex(event, this.index, this.slots.length - 1);
        if (index === null) return;
        event.preventDefault();
        this.select(index, true);
      });
    }
    list.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      const item = event.target.closest(".hour");
      if (item) this.select(Array.from(list.children).indexOf(item), true);
    });
    /** @param {PointerEvent} event */
    const scrub = (event) => {
      const bounds = this.plot.getBoundingClientRect();
      const ratio = Math.min(
        1,
        Math.max(0, (event.clientX - bounds.left) / bounds.width),
      );
      this.select(Math.round(ratio * (this.slots.length - 1)), true);
    };
    this.plot.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary || !this.slots.length) return;
      this.plot.setPointerCapture(event.pointerId);
      scrub(event);
    });
    this.plot.addEventListener("pointermove", (event) => {
      if (this.plot.hasPointerCapture(event.pointerId)) scrub(event);
    });
  }

  /** @param {HourPicker["slots"]} slots @param {string} placeId @param {HourPicker["positions"]} positions @param {import("../types.js").UnitSystem} [units] */
  render(slots, placeId, positions, units = "metric") {
    this.units = units;
    const previous =
      placeId === this.placeId && this.index > 0
        ? this.slots[this.index].time.slice(0, 13)
        : null;
    const index = previous
      ? slots.findIndex((slot) => slot.time.startsWith(previous))
      : 0;
    if (placeId !== this.placeId) {
      this.list.scrollTo({ left: 0, behavior: "instant" });
    }
    this.placeId = placeId;
    this.slots = slots;
    this.positions = positions;
    this.plot.setAttribute(
      "aria-valuemax",
      String(Math.max(0, slots.length - 1)),
    );
    this.plot.setAttribute("aria-disabled", String(!slots.length));
    this.plot.tabIndex = slots.length ? 0 : -1;
    if (slots.length) {
      this.select(
        Math.max(0, index),
        index < 0 || document.activeElement === this.list,
      );
    } else {
      this.index = 0;
      this.list.scrollLeft = 0;
      this.list.removeAttribute("aria-activedescendant");
      this.plot.removeAttribute("aria-valuetext");
      this.plot.setAttribute("aria-valuenow", "0");
      this.guide.hidden = true;
      setText(this.time, "");
      setText(this.temperature, "");
      setText(this.rain, "");
    }
  }

  /** @param {number} index @param {boolean} reveal */
  select(index, reveal) {
    const slot = this.slots[index];
    const item = this.list.children[index];
    if (!slot || !(item instanceof HTMLElement)) return;
    this.list.children[this.index]?.setAttribute("aria-selected", "false");
    this.index = index;
    item.setAttribute("aria-selected", "true");
    this.list.setAttribute("aria-activedescendant", item.id);
    const day =
      slot.time.slice(0, 10) === this.slots[0].time.slice(0, 10)
        ? ""
        : t("daily.tomorrow");
    const values = {
      day,
      time: formatLocalTime(slot.time),
      temperature: formatTemperature(slot.temperature),
      rain: formatPercent(slot.precipitationProbability),
      condition:
        slot.weatherCode === null
          ? t("hourly.unknown")
          : describeWeather(slot.weatherCode).label,
    };
    this.plot.setAttribute("aria-valuenow", String(index));
    this.plot.setAttribute(
      "aria-valuetext",
      t("hourly.value", {
        ...values,
        temperature: formatTemperature(slot.temperature, {
          units: this.units,
          withUnit: true,
        }),
      }),
    );
    setText(this.time, day + values.time);
    setText(this.temperature, values.temperature);
    setText(this.rain, t("hourly.rain", values));
    const y = this.positions[index];
    this.guide.hidden = typeof y !== "number";
    if (typeof y === "number") {
      this.guide.style.setProperty(
        "--x",
        `${(index / (this.slots.length - 1)) * 100}%`,
      );
      this.guide.style.setProperty("--y", `${(y / trendHeight) * 100}%`);
    }
    if (reveal) {
      // Keep the page still, even when dragging below the visible strip.
      const list = this.list;
      if (
        item.offsetLeft < list.scrollLeft ||
        item.offsetLeft + item.offsetWidth > list.scrollLeft + list.clientWidth
      ) {
        list.scrollTo({
          left: item.offsetLeft - (list.clientWidth - item.offsetWidth) / 2,
          behavior: "instant",
        });
      }
    }
  }
}

/** @param {HTMLElement} list */
export function bindCities(list) {
  const prev = requireElement("cities-prev", HTMLButtonElement);
  const next = requireElement("cities-next", HTMLButtonElement);
  const sync = () => {
    const remaining = list.scrollWidth - list.clientWidth;
    prev.hidden = next.hidden = remaining < 2;
    prev.setAttribute("aria-disabled", String(list.scrollLeft <= 1));
    next.setAttribute(
      "aria-disabled",
      String(remaining - list.scrollLeft <= 1),
    );
  };
  for (const button of [prev, next]) {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      list.scrollBy({
        left: (button === prev ? -1 : 1) * list.clientWidth * 0.8,
      });
    });
  }
  list.addEventListener("keydown", (event) => {
    const index = Array.from(list.children).findIndex(
      (node) => node === event.target,
    );
    const next = targetIndex(event, index, list.childElementCount - 1);
    if (index < 0 || next === null) return;
    event.preventDefault();
    const item = list.children[next];
    if (item instanceof HTMLElement) item.focus();
  });
  list.addEventListener("scroll", sync);
  new ResizeObserver(sync).observe(list);
  return sync;
}
