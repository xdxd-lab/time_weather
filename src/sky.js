import { t } from "./i18n.js";
import { createElement as el } from "./ui/dom.js";
import { dateTimeFormatter } from "./format.js";

/** @typedef {{category:string,title:string,url:string,time:number,end:number,kind:string,source:string,region:string,countdown?:boolean,revised?:number}} Story */
/** @typedef {{updated:number,events:Story[],incomplete?:string[],latestNews?:number|null,launchConflict?:boolean}} Snapshot */
const day = 86400000;
const categories = /** @type {const} */ (["all", "astro", "weather", "space"]);
const kinds = /** @type {const} */ ([
  "scheduled",
  "tentative",
  "hold",
  "verify",
  "confirmed",
  "failure",
  "partial",
  "news",
  "forecast",
  "observed",
  "almanac",
  "estimated",
]);

/** @param {Story} story @param {number} now */
export function storyStatus(story, now, updated = now) {
  const kind = kinds.find((k) => k === story.kind);
  if (!kind) return "";
  if (kind === "almanac") {
    if (now > story.end) return t("sky.pastPeak");
    return t(now < story.time ? "sky.almanac" : "sky.peak");
  }
  if (
    kind === "scheduled" ||
    kind === "tentative" ||
    kind === "hold" ||
    kind === "verify"
  ) {
    if (now > story.end) return t("sky.pending");
    if (updated > now) return t("sky.verify");
    if (now - updated > 3 * 3600000) {
      return t(kind === "hold" ? "sky.lastHold" : "sky.verify");
    }
    if (now >= story.time && kind === "scheduled") return t("sky.window");
  }
  return t(`sky.${kind}`);
}

/** @param {Story[]} events @param {number} now @param {string} category */
export function selectStories(events, now, category) {
  return events
    .filter(
      (story) =>
        story &&
        Number.isFinite(story.time) &&
        Number.isFinite(story.end) &&
        story.end >= story.time &&
        story.end >= now - day &&
        story.time <= now + day &&
        (story.kind !== "news" || story.time <= now) &&
        (category === "all" || category === story.category) &&
        categories.some((c) => c === story.category && c !== "all") &&
        storyStatus(story, now) &&
        typeof story.title === "string" &&
        story.title.trim() &&
        typeof story.source === "string" &&
        typeof story.region === "string" &&
        typeof story.url === "string" &&
        /^https:\/\/(?:(?:[a-z0-9-]+\.)*(?:nasa\.gov|noaa\.gov|spacelaunchnow\.app)|www\.(?:imo\.net|timeanddate\.com))\//iu.test(
          story.url,
        ),
    )
    .sort((a, b) => a.time - b.time);
}

/** @param {number} ms */
export function until(ms) {
  const minutes = Math.ceil(ms / 60000);
  return minutes >= 60
    ? t("sky.until", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
    : t("sky.minutes", { minutes });
}

/** @param {string} zone */
function formatter(zone, includeYear = false) {
  const options = /** @type {const} */ ({
    year: includeYear ? "numeric" : undefined,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  try {
    return dateTimeFormatter("zh-TW", { ...options, timeZone: zone });
  } catch {
    return dateTimeFormatter("zh-TW", { ...options, timeZone: "UTC" });
  }
}

/** @param {string} url @param {string} label */
function link(url, label) {
  const a = el("a", "sky-source", label + " ↗");
  a.href = url;
  a.dataset.key = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

/** @param {Story} story */
function title(story) {
  if (story.url.includes("/apod-2026-december-25-star-forming-region-s106-")) {
    return t("sky.s106");
  }
  if (story.source === "NOAA SWPC") {
    return t("sky.magnetic", { index: story.title });
  }
  return story.title;
}

/** @param {Story} story */
function summary(story) {
  if (story.kind === "almanac") return story.region;
  if (story.url.includes("/apod-2026-december-25-star-forming-region-s106-")) {
    return t("sky.s106Tip");
  }
  if (story.kind === "news") return t("sky.newsTip");
  if (story.source === "NOAA SWPC") return t("sky.geoTip");
  return [
    story.region,
    t(
      ["scheduled", "tentative", "hold", "verify"].includes(story.kind)
        ? "sky.launchTip"
        : "sky.result",
    ),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** @returns {Promise<Snapshot>} */
async function loadSnapshot() {
  return (await import("./sky-data.js")).default;
}

/** @param {typeof loadSnapshot} [load] */
export async function initSky(load = loadSnapshot) {
  const root = document.getElementById("sky");
  if (!root) return;
  const top = el("div", "sky-head");
  const heading = el("div");
  heading.append(
    el("p", "section-tag", t("sky.tag")),
    el("h2", "card-title", t("sky.name")),
  );
  const filter = el("div", "sky-filters");
  top.append(heading, filter);
  const lead = el("p", "sky-lead");
  const content = el("div", "sky-content", t("sky.loading"));
  const footer = el("div", "sky-footer");
  root.append(top, lead, content, footer);
  /** @type {Snapshot} */
  let data;
  try {
    data = await load();
    if (!Array.isArray(data.events) || !Number.isFinite(data.updated)) {
      throw new Error("Bad snapshot");
    }
  } catch {
    content.textContent = t("sky.error");
    return;
  }
  let category = "all";
  /** @type {IntersectionObserver | null} */
  let observer = null;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const image = /** @type {HTMLImageElement} */ (entry.target);
            if (!image.isConnected) continue;
            if (image.dataset.src) image.src = image.dataset.src;
            observer?.unobserve(image);
          }
        }
      },
      { rootMargin: "180px" },
    );
  }
  let selected = "";
  let lastRender = "";
  let lastCategory = "";
  const kicker = el("p", "sky-kicker");
  const buttons = categories.map((c) => {
    const button = el("button", "sky-filter", t(`sky.${c}`));
    button.type = "button";
    button.onclick = () => {
      category = c;
      selected = "";
      render();
    };
    filter.append(button);
    return button;
  });
  function render() {
    const now = Date.now();
    const fmt = formatter(root?.dataset.timezone || "UTC");
    const items = selectStories(data.events, now, category);
    const featured =
      items.find((s) => s.url + s.time === selected) ??
      items.find((s) => s.kind === "news") ??
      items.find((s) => s.end >= now) ??
      items.at(-1);
    /** @param {Story} story */
    const status = (story) => storyStatus(story, now, data.updated);
    if (featured) {
      const label = status(featured);
      const countdown =
        featured.time > now &&
        (featured.kind === "almanac" ||
          featured.kind === "forecast" ||
          (featured.kind === "scheduled" &&
            featured.countdown === true &&
            !data.incomplete?.includes("recent") &&
            !data.incomplete?.includes("launches") &&
            label === t("sky.scheduled")))
          ? until(featured.time - now)
          : "";
      const text = [label, countdown].filter(Boolean).join(" · ");
      if (kicker.textContent !== text) kicker.textContent = text;
    }
    // The snapshot is immutable for this page. Ticks normally change only
    // the countdown, so leave the image, focus and scrolling untouched.
    const stale = now - data.updated > day / 2;
    const newsGap =
      data.latestNews === null ||
      (data.latestNews !== undefined &&
        (now - data.latestNews > day || data.latestNews > now));
    const signature = JSON.stringify([
      newsGap,
      category,
      fmt.resolvedOptions().timeZone,
      stale,
      featured?.url,
      featured?.time,
      items.map((story) => [story.url, story.time, status(story)]),
    ]);
    if (lastRender === signature) return;
    lastRender = signature;
    const focus = document.activeElement;
    const key =
      focus instanceof HTMLElement && content.contains(focus)
        ? focus.dataset.key
        : undefined;
    buttons.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(categories[i] === category)),
    );
    lead.textContent = t("sky.lead", { zone: fmt.resolvedOptions().timeZone });
    const hero = el("article", "sky-feature");
    hero.tabIndex = -1;
    hero.dataset.key = "feature";
    hero.setAttribute("aria-labelledby", "sky-headline");
    const art = el("img", "sky-art");
    art.alt = "";
    art.loading = "eager";
    const theme = featured?.category ?? category;
    const cover =
      theme === "space"
        ? "satellite"
        : theme === "weather"
          ? "aurora"
          : "observatory";
    art.dataset.src = `assets/icons/${cover}.jpg`;
    hero.append(art, el("small", "sky-credit", t("sky.art")));
    const list = el("div", "sky-list");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", t("sky.list"));
    const headline = el("h3", "", featured ? title(featured) : t("sky.empty"));
    headline.id = "sky-headline";
    if (featured) {
      const revision = featured.revised;
      const note =
        revision !== undefined &&
        Number.isSafeInteger(revision) &&
        revision > 0 &&
        revision <= data.updated
          ? t("sky.revised", {
              time: formatter(fmt.resolvedOptions().timeZone, true).format(
                revision,
              ),
            })
          : "";
      hero.append(
        kicker,
        headline,
        el(
          "p",
          "sky-desc",
          [note, summary(featured)].filter(Boolean).join(" · "),
        ),
      );
      const source = link(
        featured.url,
        featured.source + " · " + t("sky.read"),
      );
      source.dataset.key = "source";
      hero.append(source);
      for (const story of items) {
        const row = el("button", "sky-row");
        row.type = "button";
        row.dataset.key = story.url + story.time;
        row.setAttribute("aria-pressed", String(story === featured));
        const start = fmt.format(story.time);
        const time =
          story.time === story.end
            ? start
            : t("sky.time", { start, end: fmt.format(story.end) });
        row.append(
          el("span", "sky-meta", status(story) + " · " + time),
          el("strong", "", title(story)),
        );
        row.onclick = () => {
          selected = story.url + story.time;
          render();
          // On a stacked layout the new summary can be a screen above the
          // selected row. Move focus only on explicit activation, never a tick.
          if (window.matchMedia?.("(max-width: 939px)").matches) {
            const article = content.querySelector("article");
            article?.focus({ preventScroll: true });
            article?.scrollIntoView({ block: "nearest", behavior: "instant" });
          }
        };
        list.append(row);
      }
    } else {
      hero.append(headline, el("p", "sky-desc", t("sky.emptyTip")));
      list.append(
        el("strong", "", t("sky.sources")),
        link("https://www.nasa.gov/events/", "NASA"),
        link("https://www.swpc.noaa.gov/", "NOAA SWPC"),
        link("https://spacelaunchnow.app/", "Space Launch Now"),
      );
    }
    const scroll =
      lastCategory === category
        ? (content.lastElementChild?.scrollTop ?? 0)
        : 0;
    lastCategory = category;
    observer?.disconnect();
    content.replaceChildren(hero, list);
    if (observer) observer.observe(art);
    else art.src = art.dataset.src;
    list.scrollTop = scroll;
    if (key) {
      for (const node of content.querySelectorAll("[data-key]")) {
        if (node instanceof HTMLElement && node.dataset.key === key) {
          node.focus({ preventScroll: true });
        }
      }
    }
    footer.replaceChildren(
      el("span", "", t("sky.updated", { time: fmt.format(data.updated) })),
    );
    if (newsGap) footer.append(el("span", "", t("sky.newsGap")));
    if (data.launchConflict) {
      footer.append(el("span", "sky-stale", t("sky.launchConflict")));
    }
    if (data.incomplete?.length) {
      footer.append(el("span", "sky-stale", t("sky.incomplete")));
    }
    if (stale) {
      footer.append(el("span", "sky-stale", t("sky.stale")));
    }
  }
  render();
  new MutationObserver(render).observe(root, {
    attributes: true,
    attributeFilter: ["data-timezone"],
  });
  window.setInterval(() => {
    if (!document.hidden) render();
  }, 60000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render();
  });
}
