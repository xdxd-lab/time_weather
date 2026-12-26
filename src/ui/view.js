/**
 * The view layer: turns app state into DOM updates. Interaction state lives
 * in the controls. The view never fetches data.
 */

import {
  describePlaceRegion,
  describeSearchResults,
} from "../api/geocoding.js";
import {
  PLACEHOLDER,
  formatClock,
  isValidTimeZone,
  formatDayLabel,
  formatLocalTime,
  formatPercent,
  formatPrecipitation,
  formatPressure,
  formatTemperature,
  formatUvIndex,
  formatWind,
} from "../format.js";
import { t } from "../i18n.js";
import { buildTrend, trendHeight } from "../trend.js";
import { describeWeather } from "../weather-codes.js";
import {
  createElement,
  requireElement,
  setText,
  visuallyHidden,
} from "./dom.js";
import { AirCard } from "./air.js";
import { Orbit } from "./orbit.js";
import { bindCities, bindMotion, HourPicker } from "./interaction.js";
import { DROPLET_MARKUP, createWeatherIcon } from "./icons.js";

/** @typedef {import("../types.js").Forecast} Forecast */
/** @typedef {import("../types.js").Place} Place */
/** @typedef {import("../types.js").UnitSystem} UnitSystem */

/**
 * @typedef {object} ClockZone
 * @property {string} [timeZone] IANA zone to display; undefined = device.
 * @property {boolean} remote Whether it differs from the device's zone.
 * @property {string} label e.g. "UTC+9", or "" for the device's own zone.
 */

/** @typedef {"info" | "warning" | "error"} StatusTone */

export class WeatherView {
  /** @param {string} locale */
  constructor(locale) {
    this.locale = locale;
    this.root = document.body;
    bindMotion();
    this.sky = requireElement("sky", HTMLElement);
    this.orbit = new Orbit();
    this.air = new AirCard();
    this.feelsNow = requireElement("feels-now", HTMLElement);
    this.rainNow = requireElement("rain-now", HTMLElement);
    this.weekSummary = requireElement("week-summary", HTMLElement);
    this.hero = requireElement("hero", HTMLElement);
    this.clockLabel = requireElement("clock-label", HTMLElement);
    this.clockZone = requireElement("clock-zone", HTMLElement);
    this.clockTime = requireElement("clock-time", HTMLElement);
    this.clockDate = requireElement("clock-date", HTMLElement);
    this.placeName = requireElement("place-name", HTMLElement);
    this.placeRegion = requireElement("place-region", HTMLElement);
    this.favorites = requireElement("favorites", HTMLElement);
    this.favoriteList = requireElement("favorite-list", HTMLElement);
    this.syncCities = bindCities(this.favoriteList);
    this.favoriteToggle = requireElement("favorite-toggle", HTMLButtonElement);
    this.favoriteMessage = requireElement("favorite-message", HTMLElement);
    setText(
      requireElement("favorites-label", HTMLElement),
      t("favorites.label"),
    );
    this.conditionIcon = requireElement("condition-icon", HTMLElement);
    this.conditionText = requireElement("condition-text", HTMLElement);
    this.temperature = requireElement("temperature", HTMLElement);
    this.temperatureRange = requireElement("temperature-range", HTMLElement);
    this.detailFeels = requireElement("detail-feels", HTMLElement);
    this.detailHumidity = requireElement("detail-humidity", HTMLElement);
    this.detailWind = requireElement("detail-wind", HTMLElement);
    this.detailPrecipitation = requireElement(
      "detail-precipitation",
      HTMLElement,
    );
    this.detailUv = requireElement("detail-uv", HTMLElement);
    this.detailPressure = requireElement("detail-pressure", HTMLElement);
    this.detailSunrise = requireElement("detail-sunrise", HTMLElement);
    this.detailSunset = requireElement("detail-sunset", HTMLElement);
    this.status = requireElement("status", HTMLElement);
    this.refreshButton = requireElement("refresh-button", HTMLButtonElement);
    this.locateButton = requireElement("locate-button", HTMLButtonElement);
    this.hourlyList = requireElement("hourly-list", HTMLOListElement);
    this.hourPicker = new HourPicker(this.hourlyList);
    this.hourlySwipe = requireElement("hourly-swipe", HTMLElement);
    this.hourlyHint = requireElement("hourly-hint", HTMLElement);
    this.hourlyPrev = requireElement("hourly-prev", HTMLButtonElement);
    this.hourlyNext = requireElement("hourly-next", HTMLButtonElement);
    this.hourlyPrev.addEventListener("click", () => this.scrollHours(-1));
    this.hourlyNext.addEventListener("click", () => this.scrollHours(1));
    const sync = () => this.updateHourlyControls();
    this.hourlyList.addEventListener("scroll", sync);
    new ResizeObserver(sync).observe(this.hourlyList);
    this.hourlyTrend = requireElement("hourly-trend", HTMLElement);
    this.hourlyTrendTimes = requireElement("hourly-trend-times", HTMLElement);
    this.hourlyTrendRange = requireElement("hourly-trend-range", HTMLElement);
    this.trendAxis = requireElement("trend-axis", HTMLElement);
    this.trendGrid = requireElement("trend-grid", SVGPathElement);
    this.trendDots = requireElement("trend-dots", HTMLElement);
    this.trendUnit = requireElement("trend-unit", HTMLElement);
    this.hourlyTrendArea = requireElement("hourly-trend-area", SVGPathElement);
    this.hourlyTrendLine = requireElement("hourly-trend-line", SVGPathElement);
    this.dailyList = requireElement("daily-list", HTMLOListElement);
    this.unitButtons = [
      requireElement("units-metric", HTMLButtonElement),
      requireElement("units-imperial", HTMLButtonElement),
    ];
  }

  /**
   * Called every second; only touches nodes whose text changed.
   * @param {Date} now
   * @param {ClockZone} zone
   */
  renderClock(now, zone) {
    const { time, date } = formatClock(now, this.locale, zone.timeZone);
    this.orbit.update(now.getTime());
    this.air.update(now.getTime());
    if (this.clockTime.textContent !== time) {
      this.clockTime.replaceChildren(
        time.slice(0, 5),
        createElement("span", "clock-seconds", time.slice(5)),
      );
    }
    if (this.clockDate.textContent !== date) {
      // Keep the Chinese weekday intact while allowing the date to wrap.
      const weekday = date.match(/星期[一二三四五六日天]$/u)?.[0];
      if (weekday) {
        this.clockDate.replaceChildren(
          date.slice(0, -weekday.length),
          createElement("span", "clock-weekday", weekday),
        );
      } else {
        setText(this.clockDate, date);
      }
    }
    setText(
      this.clockLabel,
      zone.remote ? t("clock.remote") : t("clock.local"),
    );
    setText(this.clockZone, zone.label);
  }

  /** @param {Place[]} places */
  renderFavorites(places) {
    const focused = document.activeElement;
    const focusId =
      focused instanceof HTMLButtonElement &&
      this.favoriteList.contains(focused)
        ? focused.dataset.id
        : undefined;
    const regions = describeSearchResults(places);
    const labels = places.map((place, index) => {
      const duplicate = places.some(
        (other) => other.id !== place.id && other.name === place.name,
      );
      return duplicate && regions[index]
        ? `${place.name}・${regions[index]}`
        : place.name;
    });
    const buttons = places.map((place, index) => {
      // Distinct GeoNames records can even share rounded coordinates.
      const text = labels[index];
      const label =
        labels.indexOf(text) === labels.lastIndexOf(text)
          ? text
          : `${text} · ${place.id}`;
      const button = createElement("button", "favorite-city", label);
      button.type = "button";
      button.dataset.id = place.id;
      return button;
    });
    this.favoriteList.replaceChildren(...buttons);
    this.favorites.hidden = buttons.length === 0;
    this.syncCities();
    if (focusId) {
      const target = buttons.find((button) => button.dataset.id === focusId);
      (target ?? buttons[0] ?? this.placeName).focus();
    }
  }

  /** @param {Place | null} place */
  renderFavoriteState(place) {
    const city = place?.source === "search" ? place : null;
    let active;
    for (const button of this.favoriteList.querySelectorAll("button")) {
      if (button.dataset.id === city?.id) {
        active = button;
        button.setAttribute("aria-current", "true");
      } else {
        button.removeAttribute("aria-current");
      }
    }
    setText(this.favoriteMessage, "");
    this.favoriteToggle.hidden = !city;
    if (!city) return;
    // Reveal the selected chip without changing the page's vertical position
    // or scrolling a different keyboard-focused chip out of view.
    const list = this.favoriteList;
    if (active && !list.contains(document.activeElement)) {
      const bounds = list.getBoundingClientRect();
      const item = active.getBoundingClientRect();
      if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left;
      if (item.right > bounds.right) {
        list.scrollLeft += item.right - bounds.right;
      }
    }
    const label = t(active ? "favorites.remove" : "favorites.add", {
      name: city.name,
    });
    this.favoriteToggle.title = label;
    this.favoriteToggle.setAttribute("aria-label", label);
    this.favoriteToggle.setAttribute("aria-pressed", String(Boolean(active)));
  }

  /** @param {Place} place */
  renderPlace(place) {
    this.air.select(place);
    if (isValidTimeZone(place.timezone)) {
      this.sky.dataset.timezone = place.timezone;
    } else delete this.sky.dataset.timezone;
    const name =
      place.source === "default"
        ? `${place.name}${t("place.defaultSuffix")}`
        : place.name;
    setText(this.placeName, name);
    setText(this.placeRegion, describePlaceRegion(place));
    this.renderFavoriteState(place);
  }

  /** Shown while waiting for the device's position. */
  renderLocating() {
    this.air.select(null);
    setText(this.placeName, t("place.locating"));
    setText(this.placeRegion, "");
    this.renderFavoriteState(null);
  }

  /**
   * @param {Forecast} forecast
   * @param {Place} place
   */
  renderForecast(forecast, place) {
    const { current, units } = forecast;
    const today = forecast.daily[0];
    const weather = describeWeather(current.weatherCode);

    if (isValidTimeZone(forecast.timezone)) {
      this.sky.dataset.timezone = forecast.timezone;
    }
    this.root.dataset.sky = weather.sky;
    this.root.dataset.overcast = String(current.weatherCode === 3);
    this.root.dataset.daylight = current.isDay ? "day" : "night";

    this.conditionIcon.replaceChildren(
      createWeatherIcon(current.weatherCode, current.isDay, "condition-glyph"),
    );
    setText(
      this.conditionText,
      current.estimated
        ? t("weather.estimated", { condition: weather.label })
        : weather.label,
    );
    setText(this.temperature, formatTemperature(current.temperature));
    setText(
      this.temperatureRange,
      today
        ? t("weather.range", {
            max: formatTemperature(today.temperatureMax),
            min: formatTemperature(today.temperatureMin),
          })
        : "",
    );

    setText(
      this.detailFeels,
      formatTemperature(current.apparentTemperature, { units, withUnit: true }),
    );
    setText(this.detailHumidity, formatPercent(current.humidity));
    setText(
      this.detailWind,
      formatWind(current.windSpeed, current.windDirection, units),
    );
    setText(
      this.detailPrecipitation,
      formatPrecipitation(current.precipitation, units),
    );
    setText(this.detailUv, formatUvIndex(today?.uvIndexMax));
    setText(this.detailPressure, formatPressure(current.pressure));
    setText(this.detailSunrise, formatLocalTime(today?.sunrise));
    setText(this.detailSunset, formatLocalTime(today?.sunset));

    setText(
      this.feelsNow,
      t("comfort.feels", {
        temperature: formatTemperature(current.apparentTemperature),
      }),
    );
    setText(
      this.rainNow,
      t("comfort.rain", {
        rain: formatPercent(forecast.hourly[0]?.precipitationProbability),
      }),
    );
    this.renderMetrics(forecast);
    this.orbit.render(place, forecast);
    this.renderHourly(forecast, place.id);
    this.renderDaily(forecast, place.id);
    document.title = t("document.title", {
      temperature: formatTemperature(current.temperature),
      condition: weather.label,
      place: place.name,
    });
  }

  /** @param {Forecast | null} forecast */
  renderMetrics(forecast) {
    const current = forecast?.current;
    const today = forecast?.daily[0];
    const low = today?.temperatureMin;
    const high = today?.temperatureMax;
    // Bars represent explicit scales. The daily temperature bounds are
    // shared with the weekly chart. Missing values never imply a zero.
    /** @param {HTMLElement} node @param {number | null | undefined} value @param {number} min @param {number} max */
    const meter = (node, value, min, max) => {
      const tile = node.parentElement;
      if (!tile) return;
      if (typeof value !== "number" || max <= min) {
        tile.style.removeProperty("--level");
        tile.classList.remove("has-reading");
        return;
      }
      const level = Math.max(
        0,
        Math.min(100, (100 * (value - min)) / (max - min)),
      );
      tile.style.setProperty("--level", `${level}%`);
      tile.classList.add("has-reading");
    };
    meter(this.detailHumidity, current?.humidity, 0, 100);
    meter(this.detailUv, today?.uvIndexMax, 0, 11);
    meter(
      this.detailFeels,
      current?.apparentTemperature,
      low ?? 0,
      typeof low === "number" ? (high ?? low) : 0,
    );
    meter(this.detailPressure, current?.pressure, 950, 1050);
    const wind = this.detailWind.parentElement;
    if (
      typeof current?.windDirection === "number" &&
      current.windSpeed !== null &&
      current.windSpeed >= 1
    ) {
      wind?.style.setProperty("--bearing", `${current.windDirection}deg`);
      wind?.classList.add("has-direction");
    } else {
      wind?.classList.remove("has-direction");
    }
  }

  /**
   * Scroll by whole cards so no hour is skipped.
   * @param {-1 | 1} direction
   */
  scrollHours(direction) {
    const button = direction < 0 ? this.hourlyPrev : this.hourlyNext;
    if (button.getAttribute("aria-disabled") === "true") return;
    const list = this.hourlyList;
    const [first, second] = list.children;
    if (!(first instanceof HTMLElement && second instanceof HTMLElement)) {
      return;
    }
    const step = second.offsetLeft - first.offsetLeft;
    if (step <= 0) return;
    const count = Math.max(1, Math.floor(list.clientWidth / step));
    list.scrollBy({ left: direction * count * step });
  }

  updateHourlyControls() {
    const { scrollLeft, scrollWidth, clientWidth } = this.hourlyList;
    const fits = scrollWidth - clientWidth <= 1;
    if (this.hourlySwipe.hidden !== fits) {
      this.hourlySwipe.hidden = fits;
      setText(this.hourlyHint, fits ? "" : t("hourly.hint"));
    }
    // scrollLeft can be fractional, whereas the widths are rounded.
    // Keep keyboard focus on the button when the last page arrives.
    this.hourlyPrev.setAttribute("aria-disabled", String(scrollLeft <= 1));
    this.hourlyNext.setAttribute(
      "aria-disabled",
      String(scrollWidth - clientWidth - scrollLeft <= 1),
    );
  }

  /** @param {Forecast} forecast @param {string} placeId */
  renderHourly(forecast, placeId) {
    // Keep the hour's rain probability, but use the same "now" as the hero.
    // After an hour rollover current already contains the forecast estimate.
    const slots = forecast.hourly.slice();
    if (slots.length) {
      const { time, temperature, weatherCode, isDay } = forecast.current;
      slots[0] = { ...slots[0], time, temperature, weatherCode, isDay };
    }
    const items = slots.map((slot, index) => {
      const item = createElement("li", "hour");
      item.id = "forecast-hour-" + index;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      // API timestamps are local to the forecast city, not the device.
      const time = formatLocalTime(slot.time);
      const label = createElement(
        "time",
        "hour-time",
        index === 0 ? t("hourly.now") : time,
      );
      label.dateTime = slot.time;
      if (index > 0 && time === "00:00") {
        label.classList.add("hour-midnight");
        setText(label, t("hourly.midnight"));
      }
      item.append(
        label,
        createWeatherIcon(slot.weatherCode, slot.isDay, "hour-icon"),
        createElement("span", "hour-temp", formatTemperature(slot.temperature)),
        precipitationChance(slot.precipitationProbability, "hour-pop"),
      );
      return item;
    });
    this.hourlyList.replaceChildren(...items);
    const positions = this.renderHourlyTrend(slots, forecast.units);
    this.hourPicker.render(slots, placeId, positions, forecast.units);
    this.updateHourlyControls();
  }

  clearTrend() {
    this.hourlyTrendArea.setAttribute("d", "");
    this.hourlyTrendLine.setAttribute("d", "");
    this.trendGrid.setAttribute("d", "");
    this.trendDots.replaceChildren();
    this.trendAxis.replaceChildren();
    this.hourlyTrendTimes.replaceChildren();
    setText(this.trendUnit, "");
    setText(this.hourlyTrendRange, "");
  }

  /** @param {Forecast["hourly"]} slots @param {UnitSystem} units */
  renderHourlyTrend(slots, units) {
    const trend = buildTrend(slots.map((slot) => slot.temperature));
    this.hourlyTrend.hidden = !trend;
    if (!trend) {
      this.clearTrend();
      return [];
    }
    setText(this.trendUnit, units === "metric" ? "°C" : "°F");
    this.trendAxis.replaceChildren(
      ...trend.ticks.map(({ value, y }) => {
        const tick = createElement("span", "", `${value}°`);
        tick.style.setProperty("--tick", `${(y / trendHeight) * 100}%`);
        return tick;
      }),
    );
    this.trendGrid.setAttribute("d", trend.grid);
    this.trendDots.replaceChildren(
      ...trend.dots.map(({ index, y }) => {
        const dot = createElement("span", "trend-dot");
        dot.style.setProperty("--x", `${(index / (slots.length - 1)) * 100}%`);
        dot.style.setProperty("--y", `${(y / trendHeight) * 100}%`);
        return dot;
      }),
    );
    this.hourlyTrendArea.setAttribute("d", trend.area);
    this.hourlyTrendLine.setAttribute("d", trend.line);
    const lastIndex = slots.length - 1;
    const times = this.hourlyTrendTimes;
    times.replaceChildren(
      createElement("span", "", formatLocalTime(slots[0].time)),
    );
    if (lastIndex > 1) {
      const middle = Math.round(lastIndex / 2);
      const label = createElement(
        "span",
        "trend-middle",
        formatLocalTime(slots[middle].time),
      );
      label.style.setProperty("--middle", `${(middle / lastIndex) * 100}%`);
      times.append(label);
    }
    times.append(
      createElement("span", "", formatLocalTime(slots[lastIndex].time)),
    );
    setText(
      this.hourlyTrendRange,
      t("weather.range", {
        min: formatTemperature(trend.low),
        max: formatTemperature(trend.high),
      }),
    );
    return trend.positions;
  }

  /**
   * @param {Forecast} forecast
   * @param {string} placeId
   */
  renderDaily(forecast, placeId) {
    const days = forecast.daily;
    const today = days[0]?.date ?? "";
    const highs = days.map((day) => day.temperatureMax);
    const lows = days.map((day) => day.temperatureMin);
    const values = [...highs, ...lows].filter(
      (value) => typeof value === "number",
    );
    const floor = Math.min(...values);
    setText(
      this.weekSummary,
      values.length
        ? t("week.summary", {
            max: formatTemperature(Math.max(...values)),
            min: formatTemperature(floor),
          })
        : "",
    );
    const span = Math.max(...values) - floor || 1;
    const focusedDate = this.dailyList
      .querySelector("details:focus-within")
      ?.getAttribute("data-date");
    const opened =
      this.dailyList.dataset.place === placeId
        ? new Set(
            [...this.dailyList.querySelectorAll("details[open]")].map((entry) =>
              entry.getAttribute("data-date"),
            ),
          )
        : new Set();
    this.dailyList.dataset.place = placeId;

    const items = days.map((day) => {
      const item = createElement("li", "day");
      const disclosure = createElement("details", "day-toggle");
      disclosure.dataset.date = day.date;
      disclosure.open = opened.has(day.date);
      const summary = createElement("summary", "day-summary");
      const label = formatDayLabel(day.date, today, this.locale);
      const name = createElement("span", "day-name", label.name);
      name.append(createElement("span", "day-date", label.date));

      const bar = createElement("span", "range");
      bar.setAttribute("aria-hidden", "true");
      if (day.temperatureMin !== null && day.temperatureMax !== null) {
        const fill = createElement("span", "range-fill");
        const start = ((day.temperatureMin - floor) / span) * 100;
        const end = ((day.temperatureMax - floor) / span) * 100;
        // CSSOM property writes are allowed under the CSP; style="" is not.
        fill.style.setProperty("--range-start", `${start.toFixed(1)}%`);
        fill.style.setProperty("--range-end", `${end.toFixed(1)}%`);
        bar.append(fill);
        const current = forecast.current.temperature;
        if (
          day.date === today &&
          current >= day.temperatureMin &&
          current <= day.temperatureMax
        ) {
          const marker = createElement("span", "today-marker");
          marker.style.setProperty(
            "--current",
            `${((current - floor) / span) * 100}%`,
          );
          marker.title = t("week.marker", {
            temperature: formatTemperature(current),
          });
          bar.append(marker);
        }
      }

      const minimum = createElement("span", "day-min");
      minimum.append(
        visuallyHidden(t("daily.minimum")),
        formatTemperature(day.temperatureMin),
      );
      const maximum = createElement("span", "day-max");
      maximum.append(
        visuallyHidden(t("daily.maximum")),
        formatTemperature(day.temperatureMax),
      );
      const arrow = createElement("span", "day-chevron");
      arrow.setAttribute("aria-hidden", "true");
      summary.append(
        name,
        createWeatherIcon(day.weatherCode, true, "day-icon"),
        precipitationChance(day.precipitationProbability, "day-pop"),
        minimum,
        bar,
        maximum,
        arrow,
      );
      const details = createElement("dl", "day-details");
      for (const [term, value] of [
        [
          t("daily.condition"),
          day.weatherCode === null
            ? PLACEHOLDER
            : describeWeather(day.weatherCode).label,
        ],
        [t("daily.uv"), formatUvIndex(day.uvIndexMax)],
        [t("daily.sunrise"), formatLocalTime(day.sunrise)],
        [t("daily.sunset"), formatLocalTime(day.sunset)],
      ]) {
        const entry = createElement("div");
        entry.append(
          createElement("dt", "", term),
          createElement("dd", "", value),
        );
        details.append(entry);
      }
      disclosure.append(summary, details);
      item.append(disclosure);
      return item;
    });
    this.dailyList.replaceChildren(...items);
    if (focusedDate) {
      const index = days.findIndex((day) => day.date === focusedDate);
      (items[index] ?? items[0])?.querySelector("summary")?.focus();
    }
  }

  /** Clears weather values after a failure with no data to fall back on. */
  renderUnavailable() {
    this.clearWeather(false);
  }

  /** Clears the previous place's values while the new forecast loads. */
  renderPending() {
    this.clearWeather(true);
  }

  /**
   * @param {boolean} loading Whether new data is on its way (vs. failed).
   */
  clearWeather(loading) {
    this.root.dataset.sky = "pending";
    delete this.root.dataset.overcast;
    this.root.dataset.daylight = "day";
    this.orbit.clear();
    this.hourPicker.render([], "", []);
    this.renderMetrics(null);
    setText(this.weekSummary, "");
    setText(this.feelsNow, t("comfort.feels", { temperature: PLACEHOLDER }));
    setText(this.rainNow, t("comfort.rain", { rain: PLACEHOLDER }));
    const condition = t(loading ? "weather.loading" : "weather.unavailable");
    const listMessage = t(
      loading ? "forecast.loading" : "forecast.unavailable",
    );
    // While loading, keep the empty trend frame so nothing below shifts.
    this.hourlyTrend.hidden = !loading;
    this.clearTrend();
    this.conditionIcon.replaceChildren();
    setText(this.conditionText, condition);
    setText(this.temperature, `${PLACEHOLDER}°`);
    setText(this.temperatureRange, "");
    for (const node of [
      this.detailFeels,
      this.detailHumidity,
      this.detailWind,
      this.detailPrecipitation,
      this.detailUv,
      this.detailPressure,
      this.detailSunrise,
      this.detailSunset,
    ]) {
      setText(node, PLACEHOLDER);
    }
    for (const list of [this.hourlyList, this.dailyList]) {
      list.replaceChildren(
        createElement("li", "list-placeholder", listMessage),
      );
    }
    this.updateHourlyControls();
    document.title = t("document.titleDefault");
  }

  /**
   * @param {string} message
   * @param {StatusTone} [tone]
   */
  renderStatus(message, tone = "info") {
    setText(this.status, message);
    this.status.dataset.tone = tone;
  }

  /**
   * Marks the weather area busy. The button stays focusable (aria-disabled
   * rather than disabled) so keyboard focus is not lost mid-refresh.
   * @param {boolean} busy
   */
  setBusy(busy) {
    this.hero.setAttribute("aria-busy", String(busy));
    this.refreshButton.setAttribute("aria-disabled", String(busy));
    setText(this.refreshButton, busy ? t("refresh.busy") : t("refresh.idle"));
  }

  /** @param {UnitSystem} units */
  renderUnits(units) {
    for (const button of this.unitButtons) {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.units === units),
      );
    }
  }
}

/**
 * "💧 20%" with an accessible label; empty when the value is unknown.
 * @param {number | null} probability
 * @param {string} className
 */
function precipitationChance(probability, className) {
  const element = createElement("span", className);
  if (probability === null) return element;
  element.innerHTML = DROPLET_MARKUP;
  element.append(
    visuallyHidden(t("weather.precipitationChance")),
    formatPercent(probability),
  );
  return element;
}
