/**
 * Place search as an accessible combobox (WAI-ARIA 1.2 pattern: a text input
 * that controls a listbox popup). Supports keyboard navigation, debounced
 * requests, cancellation of stale requests and CJK input methods.
 * @see https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 */

import {
  MIN_QUERY_LENGTH,
  describeSearchResults,
  normalizeQuery,
} from "../api/geocoding.js";
import { isAbortError } from "../api/http.js";
import { t } from "../i18n.js";
import { createElement, setText, visuallyHidden } from "./dom.js";

/** @typedef {import("../types.js").Place} Place */

// Only offer a second query after an empty response. Appending 市 can
// resolve to a different country, so leave the choice to the user.
const ENGLISH_QUERIES = new Map([
  ["大阪", "Osaka"],
  ["札幌", "Sapporo"],
  ["廣島", "Hiroshima"],
  ["首爾", "Seoul"],
  ["台北", "Taipei"],
  ["臺北", "Taipei"],
  ["台中", "Taichung"],
  ["廣州", "Guangzhou"],
  ["厦门", "Xiamen"],
  ["廈門", "Xiamen"],
  ["重慶", "Chongqing"],
  ["纽约", "New York"],
  ["胡志明市", "Ho Chi Minh City"],
]);

/**
 * @typedef {object} PlaceSearchOptions
 * @property {HTMLFormElement} form
 * @property {HTMLInputElement} input Has role="combobox".
 * @property {HTMLButtonElement} clearButton
 * @property {HTMLElement} panel Popup container, hidden while closed.
 * @property {HTMLElement} list Has role="listbox".
 * @property {HTMLElement} message Live region for feedback.
 * @property {(query: string, signal: AbortSignal) => Promise<Place[]>} search
 * @property {(place: Place) => void} onSelect
 * @property {number} debounceMs
 */

export class PlaceSearch {
  /** @param {PlaceSearchOptions} options */
  constructor(options) {
    this.options = options;
    /** @type {Place[]} */
    this.results = [];
    this.activeIndex = -1;
    this.resultsQuery = "";
    /** @type {string | undefined} */
    this.alternative = undefined;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    this.debounceTimer = undefined;
    /** @type {{ query: string, controller: AbortController } | null} */
    this.request = null;
    /** When an input method last committed text; see handleSubmit. */
    this.composedAt = -Infinity;

    const { form, input, panel, list } = options;
    input.addEventListener("input", (event) => {
      // Wait until an input method (e.g. Zhuyin, Pinyin) commits the text.
      if (event instanceof InputEvent && event.isComposing) return;
      this.scheduleSearch();
    });
    input.addEventListener("compositionend", () => {
      this.composedAt = performance.now();
      this.scheduleSearch();
    });
    input.addEventListener("keydown", (event) => this.handleKeydown(event));
    input.addEventListener("blur", () => this.close());
    options.clearButton.addEventListener("click", () => {
      this.clear();
      input.focus();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.handleSubmit();
    });
    // Keep focus in the input while pressing an option, so the input's blur
    // handler does not close the popup before the click lands.
    panel.addEventListener("mousedown", (event) => event.preventDefault());
    list.addEventListener("click", (event) => {
      const option =
        event.target instanceof Element
          ? event.target.closest("[data-index]")
          : null;
      if (option instanceof HTMLElement) {
        this.select(Number(option.dataset.index));
      }
    });
  }

  get isOpen() {
    return !this.options.panel.hidden;
  }

  scheduleSearch() {
    const query = normalizeQuery(this.options.input.value);
    if (query.length < MIN_QUERY_LENGTH) {
      this.setResults([], "");
      this.close();
      return;
    }
    if (this.request?.query === query) return;
    // Abort obsolete work now, not after the next debounce interval.
    this.cancel();
    if (query === this.resultsQuery) {
      if (!this.isOpen) {
        this.open();
        this.setActive(this.activeIndex);
      }
      return;
    }
    if (this.resultsQuery) this.setResults([], "");
    if (this.isOpen) this.showMessage(t("search.searching"));
    this.debounceTimer = setTimeout(() => {
      void this.run(query);
    }, this.options.debounceMs);
  }

  /** @param {string} query Already normalised. */
  async run(query) {
    if (this.request?.query === query) return;
    this.cancel();
    const controller = new AbortController();
    const request = { query, controller };
    this.request = request;
    const isCurrent = () =>
      this.request === request &&
      normalizeQuery(this.options.input.value) === query;
    this.showMessage(t("search.searching"));
    this.open();
    try {
      const places = await this.options.search(query, controller.signal);
      if (!isCurrent()) return;
      this.setResults(places, query);
      if (this.alternative) {
        this.showMessage(
          t("search.alternative", { query, name: this.alternative }),
        );
      } else if (places.length) {
        this.options.message.replaceChildren(
          t("search.count", { count: places.length }),
          visuallyHidden(t("search.keyboard")),
        );
      } else {
        this.showMessage(t("search.empty", { query }));
      }
    } catch (error) {
      if (isAbortError(error) || !isCurrent()) return;
      this.setResults([], "");
      this.showMessage(t("search.error"));
    } finally {
      if (this.request === request) this.request = null;
    }
  }

  /**
   * @param {Place[]} places
   * @param {string} query The query these results answer.
   */
  setResults(places, query) {
    this.results = places;
    this.resultsQuery = query;
    this.alternative =
      places.length === 0 ? ENGLISH_QUERIES.get(query) : undefined;
    const regions = describeSearchResults(places);
    const items = places.map((place, index) => {
      const item = createElement("li", "search-option");
      item.id = `search-option-${index}`;
      item.dataset.index = String(index);
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      item.append(
        createElement("span", "search-option-name", place.name),
        createElement("span", "search-option-region", regions[index]),
      );
      return item;
    });
    this.options.list.replaceChildren(...items);
    this.activeIndex = -1;
    this.setActive(places.length > 0 ? 0 : -1);
  }

  /** @param {number} index -1 for none. */
  setActive(index) {
    const { input, list } = this.options;
    const previous = list.children[this.activeIndex];
    const selected = list.children[index];
    this.activeIndex = index;
    if (previous !== selected) {
      previous?.setAttribute("aria-selected", "false");
      selected?.setAttribute("aria-selected", "true");
    }
    selected?.scrollIntoView({ block: "nearest" });
    if (index >= 0 && this.isOpen) {
      input.setAttribute("aria-activedescendant", `search-option-${index}`);
    } else {
      input.removeAttribute("aria-activedescendant");
    }
  }

  /** @param {KeyboardEvent} event */
  handleKeydown(event) {
    if (event.isComposing) return;
    const count = this.results.length;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (count === 0) return;
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        let start = this.activeIndex;
        if (!this.isOpen) start = step > 0 ? -1 : count;
        this.open();
        this.setActive((start + step + count) % count);
        break;
      }
      case "Escape":
        if (this.isOpen) {
          event.preventDefault();
          this.close();
        } else if (this.options.input.value) {
          event.preventDefault();
          this.clear();
        }
        break;
      default:
        break;
    }
  }

  handleSubmit() {
    // Safari ends composition before the Enter that committed it submits the
    // form; that Enter only confirmed the text, so do not pick a result.
    if (performance.now() - this.composedAt < 50) return;
    const query = normalizeQuery(this.options.input.value);
    if (
      query === this.resultsQuery &&
      (this.results.length || this.alternative)
    ) {
      if (!this.isOpen) {
        this.open();
        this.setActive(this.activeIndex);
        return;
      }
      if (this.alternative) {
        const name = this.alternative;
        this.options.input.value = name;
        this.setResults([], "");
        void this.run(name);
        return;
      }
      this.select(Math.max(this.activeIndex, 0));
      return;
    }
    if (query.length < MIN_QUERY_LENGTH) {
      this.cancel();
      this.setResults([], "");
      this.showMessage(t("search.tooShort", { min: MIN_QUERY_LENGTH }));
      this.open();
      return;
    }
    clearTimeout(this.debounceTimer);
    void this.run(query);
  }

  /** @param {number} index */
  select(index) {
    const place = this.results[index];
    const { input } = this.options;
    if (!place || normalizeQuery(input.value) !== this.resultsQuery) return;
    this.clear();
    // Dismiss the on-screen keyboard on touch devices to reveal the forecast.
    input.blur();
    this.options.onSelect(place);
  }

  clear() {
    this.close();
    this.options.input.value = "";
    this.setResults([], "");
  }

  open() {
    this.options.panel.hidden = false;
    this.options.input.setAttribute(
      "aria-describedby",
      this.options.message.id,
    );
    this.options.input.setAttribute("aria-expanded", "true");
  }

  close() {
    this.cancel();
    this.options.panel.hidden = true;
    this.options.input.removeAttribute("aria-describedby");
    this.options.input.setAttribute("aria-expanded", "false");
    this.options.input.removeAttribute("aria-activedescendant");
  }

  cancel() {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    this.request?.controller.abort();
    this.request = null;
  }

  /** @param {string} text */
  showMessage(text) {
    setText(this.options.message, text);
  }
}
