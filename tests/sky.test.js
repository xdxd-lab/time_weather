import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initSky, storyStatus, selectStories, until } from "../src/sky.js";
import { initSounds } from "../src/sounds.js";
import {
  parseNasa,
  parseKp,
  parseLaunches,
  snapshot,
} from "../scripts/refresh-sky.mjs";

const now = Date.parse("2026-12-26T03:00Z");
const day = 86400000;
const sample = {
  category: "space",
  kind: "scheduled",
  countdown: true,
  time: now + 1000,
  end: now + 5000,
  title: "Spaceflight",
  source: "The Space Devs",
  url: "https://spacelaunchnow.app/launch/test/",
  region: "West",
};
const item = (time) => ({ ...sample, time, end: time });

describe("48-hour journal", () => {
  it("includes exact boundaries and ongoing windows, never future publications", () => {
    const input = [
      item(now + day),
      item(now - day),
      item(now - day - 1),
      item(now + day + 1),
      { ...sample, time: now - 2 * day },
      { ...sample, kind: "news" },
    ];
    assert.deepEqual(selectStories(input, now, "all"), [
      input[4],
      input[1],
      input[0],
    ]);
    assert.deepEqual(selectStories(input, now, "weather"), []);
    assert.equal(selectStories(input, now, "space").length, 3);
  });
  it("does not infer a launch from elapsed time", () => {
    assert.equal(storyStatus(sample, now), "預定發射");
    assert.equal(storyStatus(sample, now + 1000), "發射窗口內");
    assert.equal(storyStatus(sample, now + 5001), "待確認結果");
    assert.equal(
      storyStatus({ ...sample, kind: "hold" }, now + 6000),
      "待確認結果",
    );
    assert.equal(
      storyStatus({ ...sample, kind: "tentative" }, now + 1000),
      "時間待確認",
    );
    assert.equal(
      storyStatus({ ...sample, kind: "confirmed" }, now + 5001),
      "發射成功",
    );
    assert.equal(until(3599999), "約 1 小時 0 分後");
    assert.equal(until(1), "約 1 分後");
  });
  it("keeps a stale hold historical until the launch window closes", () => {
    const hold = { ...sample, kind: "hold" };
    const updated = now - 3 * 3600000;
    assert.equal(storyStatus(hold, now, updated), "倒數暫停");
    assert.equal(
      storyStatus(hold, now + 1, updated),
      "上次倒數暫停，目前狀態待查證",
    );
    assert.equal(
      storyStatus(hold, hold.end, updated),
      "上次倒數暫停，目前狀態待查證",
    );
    assert.equal(storyStatus(hold, hold.end + 1, updated), "待確認結果");
    assert.equal(storyStatus(hold, now, now + 1), "發射時間待查證");
  });
  it("rejects invalid, foreign and disguised links", () => {
    for (const url of [
      "javascript:foo",
      "http://www.nasa.gov/",
      "https://www.nasa.gov.evil.test/",
      "https://nasa.gov@evil.test/",
    ]) {
      assert.deepEqual(selectStories([{ ...sample, url }], now, "all"), []);
    }
    for (const value of [
      { kind: "x" },
      { title: " " },
      { category: "all" },
      { end: now },
      { time: NaN },
    ]) {
      assert.deepEqual(
        selectStories([{ ...sample, ...value }], now, "all"),
        [],
      );
    }
  });
});
const nasa =
  "<item><title>APOD: Sky &amp; Light</title><link>https://science.nasa.gov/demo/</link><pubDate>Sat, 26 Dec 2026 02:00:00 GMT</pubDate></item>";
const launch = {
  net: "2026-12-26T02:00Z",
  last_updated: "2026-12-26T00:00Z",
  net_precision: { name: "Minute" },
  window_start: "2026-12-26T01:00Z",
  window_end: "2026-12-26T04:00Z",
  status: { abbrev: "Go" },
  name: "Flight",
  slug: "flight",
  pad: { location: { name: "Pad A" } },
};
const weather = [
  { kp: 5, time_tag: "2026-12-26T00:00:00", observed: "observed" },
  { kp: 1, time_tag: "2026-12-26T03:00:00", observed: "estimated" },
];
describe("snapshot ingestion", () => {
  it("parses release times and checks providers", () => {
    assert.equal(parseNasa(nasa)[0].title, "APOD: Sky & Light");
    assert.deepEqual(
      parseNasa(nasa.replace("science.nasa.gov", "evil.test")),
      [],
    );
    assert.equal(
      parseNasa(nasa.replace("APOD:", "Aurora"))[0].category,
      "weather",
    );
    assert.equal(parseNasa(nasa.replace("APOD:", "NASA"))[0].category, "space");
    assert.throws(() => parseNasa("invalid"));
    assert.throws(() => parseLaunches({}));
    assert.throws(() => parseKp([]));
  });
  it("preserves forecast status and excludes low activity", () => {
    assert.equal(parseKp(weather)[0].kind, "observed");
    assert.equal(
      parseKp([{ ...weather[0], observed: "predicted" }])[0].kind,
      "forecast",
    );
    assert.deepEqual(parseKp([{ ...weather[0], kp: 4 }]), []);
  });
  it("deduplicates the same launch and prefers confirmed results", () => {
    const recent = {
      results: [
        {
          ...launch,
          last_updated: "2026-12-26T02:30Z",
          status: { abbrev: "Success" },
        },
      ],
    };
    const launches = {
      results: [
        launch,
        { ...launch, slug: "../x" },
        { ...launch, status: { abbrev: "TBD" } },
        { ...launch, net_precision: { name: "Month" } },
      ],
    };
    assert.equal(parseLaunches(launches).length, 1);
    const data = snapshot({ recent, launches, weather, nasa }, now);
    assert.equal(data.events.filter((e) => e.kind !== "almanac").length, 3);
    assert.equal(
      data.events.find((e) => e.category === "space").kind,
      "confirmed",
    );
  });
});

class Element {
  children = [];
  dataset = {};
  attrs = {};
  textContent = "";
  scrollTop = 0;
  append(...nodes) {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = nodes;
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  contains(node) {
    return this === node || this.children.some((c) => c.contains(node));
  }
  get lastElementChild() {
    return this.children.at(-1);
  }
  querySelectorAll() {
    return this.children.flatMap((c) => [c, ...c.querySelectorAll()]);
  }
  focus() {
    globalThis.document.activeElement = this;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  getBoundingClientRect() {
    return { top: 20, left: 20, right: 300, bottom: 300 };
  }
}
function page(ctx) {
  const root = new Element();
  const events = {};
  const on = (name, fn) => {
    events[name] = fn;
  };
  const globals = {
    document: {
      getElementById: () => root,
      createElement: () => new Element(),
      addEventListener: on,
    },
    window: { setInterval: (fn) => on("minute", fn), addEventListener: on },
    HTMLElement: Element,
    MutationObserver: class {
      constructor(fn) {
        on("change", fn);
      }
      observe() {}
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    globalThis[key] = value;
    ctx.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
  }
  return { root, events };
}
describe("journal rendering", () => {
  it("handles missing and broken snapshots", async (ctx) => {
    const { root } = page(ctx);
    await initSky(async () => ({}));
    assert.match(root.children[2].textContent, /無法載入/);
    globalThis.document.getElementById = () => null;
    await initSky();
    initSounds();
  });
  it("renders local time, preserves selection, handles stale and empty results", async (ctx) => {
    const { root, events } = page(ctx);
    const current = Date.now();
    const entry = item(current + 600000);
    const s106 = {
      ...entry,
      time: current - 1000,
      end: current - 1000,
      kind: "news",
      category: "astro",
      url: "https://science.nasa.gov/apod-2026-december-25-star-forming-region-s106-test/",
    };
    const weatherRow = {
      ...parseKp(weather)[0],
      time: current,
      end: current + 1000,
    };
    await initSky(async () => ({
      updated: current - day,
      events: [
        entry,
        s106,
        weatherRow,
        { ...s106, url: "https://www.nasa.gov/news/", time: current - 3000 },
      ],
    }));
    const [top, lead, content, footer] = root.children;
    assert.equal(footer.children.length, 2);
    root.dataset.timezone = "Asia/Taipei";
    events.change();
    assert.match(lead.textContent, /Taipei/);
    const rows = () => content.lastElementChild.children;
    rows()[1].focus();
    rows()[1].onclick();
    assert.match(content.children[0].children[3].textContent, /S106/);
    assert.equal(globalThis.document.activeElement, rows()[1]);
    rows()[2].onclick();
    assert.match(content.children[0].children[3].textContent, /Kp 5/);
    top.children[1].children[3].onclick();
    assert.equal(rows().length, 1);
    root.dataset.timezone = "invalid";
    events.minute();
    assert.match(lead.textContent, /UTC/);
    events.visibilitychange();
  });
  it("shows source links instead of inventing local events", async (ctx) => {
    const { root } = page(ctx);
    await initSky(async () => ({ updated: Date.now(), events: [] }));
    assert.equal(root.children[2].lastElementChild.children.length, 4);
  });
});

const tick = () => new Promise((resolve) => setImmediate(resolve));
describe("sound scenes", () => {
  it("loads on demand, stops stale loads and fades on user input or page hide", async (ctx) => {
    const { root, events } = page(ctx);
    const levels = [],
      sources = [],
      loads = [];
    class Context {
      currentTime = 0;
      async resume() {}
      async decodeAudioData(bytes) {
        assert.equal(bytes.byteLength, 1);
        return {};
      }
      createGain() {
        return {
          gain: { setTargetAtTime: (n) => levels.push(n) },
          connect() {},
        };
      }
      createBufferSource() {
        const source = {
          start() {
            this.playing = true;
          },
          stop() {
            this.playing = false;
          },
          connect(g) {
            return g;
          },
        };
        sources.push(source);
        return source;
      }
    }
    globalThis.AudioContext = Context;
    ctx.after(() => {
      delete globalThis.AudioContext;
    });
    let finish;
    initSounds(async (name) => {
      loads.push(name);
      if (name === "water") {
        return new Promise((resolve) => {
          finish = resolve;
        });
      }
      if (name === "forest") throw new Error("unavailable");
      return "YQ==";
    });
    const [trigger, dialog] = root.children;
    trigger.onclick();
    assert.ok(dialog.open);
    const [head, choices, label, play, status] = dialog.children;
    const tracks = choices.children;
    assert.equal(tracks.length, 5);
    assert.deepEqual(loads, []);
    assert.equal(label.children[1].max, "25");
    tracks[0].onclick();
    play.onclick();
    await tick();
    assert.deepEqual(loads, ["nature"]);
    assert.equal(levels.at(-1), 0.1);
    assert.equal(sources[0].loop, true);
    label.children[1].value = "0";
    label.children[1].oninput();
    assert.equal(levels.at(-1), 0);
    tracks[1].onclick();
    await tick();
    assert.equal(sources[0].playing, false);
    tracks[2].onclick();
    await tick();
    finish("YQ==");
    await tick();
    assert.equal(sources.length, 2);
    tracks[3].onclick();
    await tick();
    assert.match(status.textContent, /無法播放/);
    tracks[4].onclick();
    play.onclick();
    await tick();
    globalThis.document.hidden = true;
    events.visibilitychange();
    assert.equal(sources.at(-1).playing, false);
    play.onclick();
    play.onclick();
    await tick();
    assert.equal(play.textContent, "播放");
    events.pagehide();
    head.children[1].onclick();
    assert.equal(dialog.open, false);
    trigger.onclick();
    dialog.onclick({ target: dialog, clientX: 0, clientY: 0 });
    assert.equal(dialog.open, false);
  });
});

describe("dated events and snapshot freshness", () => {
  it("keeps forecasts distinct from observations and hides unverified launch countdowns", () => {
    const peak = {
      ...sample,
      kind: "almanac",
      category: "astro",
      url: "https://www.imo.net/calendar/",
    };
    assert.deepEqual(selectStories([peak], now, "all"), [peak]);
    assert.equal(storyStatus(peak, now), "預計極大");
    assert.equal(storyStatus(peak, peak.time), "極大時段");
    assert.equal(storyStatus(peak, peak.end + 1), "已過預測時間");
    assert.equal(
      storyStatus({ ...sample, kind: "estimated" }, now),
      "地磁估計",
    );
    assert.equal(storyStatus(sample, now, now - 10800001), "發射時間待查證");
  });
  it("updates a countdown in place and keeps empty-state links focused", async (ctx) => {
    const { root, events } = page(ctx);
    const current = Date.now();
    const story = item(current + 3600000);
    await initSky(async () => ({
      updated: current,
      events: [story],
      incomplete: ["weather"],
    }));
    const [top, , content, footer] = root.children;
    assert.match(footer.children.at(-1).textContent, /部分來源/);
    const original = content.children[0];
    ctx.mock.method(Date, "now", () => current + 60000);
    events.minute();
    assert.equal(original, content.children[0]);
    assert.match(original.children[2].textContent, /59 分/);
    content.lastElementChild.scrollTop = 43;
    top.children[1].children[2].onclick();
    assert.equal(content.lastElementChild.scrollTop, 0);
    const link = content.lastElementChild.children[1];
    link.focus();
    events.minute();
    assert.equal(content.lastElementChild.children[1], link);
    root.dataset.timezone = "Asia/Tokyo";
    events.change();
    assert.equal(
      globalThis.document.activeElement,
      content.lastElementChild.children[1],
    );
  });
  it("ignores inherited and unknown statuses and picks a rescheduled launch", () => {
    for (const abbrev of ["__proto__", "constructor", "toString", "Unknown"]) {
      assert.deepEqual(
        parseLaunches({ results: [{ ...launch, status: { abbrev } }] }),
        [],
      );
    }
    const postponed = {
      ...launch,
      last_updated: "2026-12-26T02:30Z",
      window_start: "2026-12-26T10:00Z",
      window_end: "2026-12-26T11:00Z",
    };
    const result = snapshot(
      { recent: { results: [launch] }, launches: { results: [postponed] } },
      now,
    );
    assert.equal(
      result.events.find((row) => row.category === "space").time,
      Date.parse(postponed.window_start),
    );
  });
});

describe("source dates and revisions", () => {
  const mission = {
    ...launch,
    id: "94a33127-a886-4b0d-b9a3-1615785564b6",
    window_start: "2026-12-26T05:00Z",
    window_end: "2026-12-26T06:00Z",
    last_updated: "2026-12-12T00:00Z",
  };
  const revision = {
    ...mission,
    slug: "renamed",
    last_updated: "2026-12-26T02:59Z",
  };
  const outcome = (recent, upcoming) => {
    const data = snapshot(
      { recent: { results: recent }, launches: { results: upcoming } },
      now,
    );
    return {
      stories: data.events.filter((e) => e.source === "The Space Devs"),
      skipped: data.launchConflict,
    };
  };

  it("never revives superseded windows when a new record is hidden or outside the horizon", () => {
    for (const change of [
      { status: { abbrev: "TBD" } },
      { status: { abbrev: "Cancelled" } },
      { net_precision: { name: "Day" } },
      { window_start: "invalid" },
      { window_start: "2026-12-26T05:00" },
      { window_end: "2026-12-26T04:00Z" },
      { window_start: "2026-12-29T10:00Z", window_end: "2026-12-29T11:00Z" },
    ]) {
      const next = { ...revision, ...change };
      for (const result of [
        outcome([mission], [next]),
        outcome([next], [mission]),
      ]) {
        assert.deepEqual(result.stories, []);
        assert.equal(
          result.skipped,
          change.window_start !== "2026-12-29T10:00Z",
        );
      }
    }
    const early = { ...revision, window_start: "2026-12-26T04:00Z" };
    const oldResult = { ...mission, status: { abbrev: "Success" } };
    assert.equal(
      outcome([oldResult], [early]).stories[0].time,
      Date.parse(early.window_start),
    );
  });

  it("omits ambiguous records and future outcomes instead of guessing from endpoint order", () => {
    for (const last_updated of [
      null,
      "bad",
      mission.last_updated,
      "2026-12-26T04:00Z",
    ]) {
      const other = { ...revision, last_updated, status: { abbrev: "Hold" } };
      assert.deepEqual(outcome([mission], [other]), {
        stories: [],
        skipped: true,
      });
    }
    const result = {
      ...mission,
      status: { abbrev: "Success" },
      net: mission.window_start,
    };
    assert.deepEqual(outcome([result], []), { stories: [], skipped: true });
    const partial = { ...mission, status: { abbrev: "Partial Failure" } };
    assert.equal(
      storyStatus(outcome([partial], []).stories[0], now),
      "部分失敗",
    );
  });

  it("uses revision time for ordering only and restricts countdowns to precise upcoming Go records", () => {
    const read = (change) =>
      outcome([], [{ ...mission, ...change }]).stories[0];
    assert.equal(read({}).countdown, true);
    assert.equal(read({}).revised, Date.parse(mission.last_updated));
    assert.equal(
      read({ net_precision: { name: "Hour" } }).countdown,
      undefined,
    );
    assert.equal(read({ last_updated: null }).kind, "verify");
    assert.equal(read({ net_precision: null }).kind, "verify");
    assert.equal(outcome([mission], []).stories[0].kind, "verify");
    for (const abbrev of ["TBC", "Hold"]) {
      const story = read({ status: { abbrev } });
      assert.equal(story.countdown, undefined);
      assert.equal(
        storyStatus(story, now),
        abbrev === "Hold" ? "倒數暫停" : "時間待確認",
      );
      assert.equal(storyStatus(story, story.end + 1), "待確認結果");
    }
  });

  it("distinguishes an empty publication window from a failed RSS request", async (ctx) => {
    const { root, events } = page(ctx);
    const old = nasa.replace("26 Dec", "25 Dec");
    const future = nasa.replace("26 Dec", "27 Dec");
    const data = snapshot({ nasa: old + future }, now);
    assert.equal(data.latestNews, now - day - 3600000);
    assert.equal(data.incomplete.includes("nasa"), false);
    assert.equal(snapshot({ nasa: future }, now).latestNews, null);
    assert.equal(
      snapshot({ nasa: future + old + nasa }, now).latestNews,
      now - 3600000,
    );
    let at = now;
    ctx.mock.method(Date, "now", () => at);
    const boundary = snapshot({ nasa: old.replace("02:00", "03:00") }, now);
    await initSky(async () => boundary);
    const footer = root.children[3];
    const notice = () =>
      footer.children.some((el) => el.textContent.includes("NASA"));
    assert.equal(notice(), false);
    at++;
    events.minute();
    assert.equal(notice(), true);
  });
});
