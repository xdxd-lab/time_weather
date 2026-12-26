import { t } from "./i18n.js";
import { createElement as el } from "./ui/dom.js";

const tracks = /** @type {const} */ ([
  "nature",
  "water",
  "wind",
  "forest",
  "insects",
]);

/**
 * Only load a selected first-party recording after explicit playback.
 * @param {string} track
 * @returns {Promise<string>}
 */
async function loadTrack(track) {
  const file = await import(`../assets/audio/${track}.js`);
  return file.default;
}

/** @param {typeof loadTrack} [load] */
export function initSounds(load = loadTrack) {
  const root = document.getElementById("sounds");
  if (!root) return;
  const trigger = el("button", "sound-trigger");
  trigger.type = "button";
  trigger.setAttribute("aria-haspopup", "dialog");
  const bars = el("span", "sound-bars");
  bars.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 5; i++) bars.append(el("i"));
  trigger.append(bars, el("span", "sound-caption", t("sound.name")));
  const dialog = el("dialog", "sound-dialog");
  dialog.setAttribute("aria-label", t("sound.name"));
  const head = el("div", "sound-line");
  const close = el("button", "sound-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", t("sound.close"));
  head.append(el("h2", "card-title", t("sound.name")), close);
  const choices = el("div", "sound-choices");
  const volume = el("input");
  volume.type = "range";
  volume.min = "0";
  volume.max = "25";
  volume.value = "10";
  const label = el("label", "sound-line");
  const level = el("span");
  label.append(el("span", "", t("sound.volume")), volume, level);
  const play = el("button", "sound-play");
  play.type = "button";
  const status = el("p", "sound-note");
  status.setAttribute("role", "status");
  dialog.append(head, choices, label, play, status);
  root.append(trigger, dialog);
  let selection = 0;
  /** @type {AudioContext|undefined} */
  let context;
  /** @type {{source:AudioBufferSourceNode, gain:GainNode}|undefined} */
  let active;
  let loading = false;
  let revision = 0;

  function sync() {
    const on = Boolean(active) || loading;
    const title = active
      ? t("sound.active", { track: t(`sound.${tracks[selection]}`) })
      : t("sound.name");
    trigger.setAttribute("aria-label", title);
    trigger.dataset.playing = String(Boolean(active));
    play.textContent = t(on ? "sound.stop" : "sound.play");
    status.textContent = t(loading ? "sound.loading" : "sound.quiet");
    Array.from(choices.children).forEach((button, index) =>
      button.setAttribute("aria-pressed", String(index === selection)),
    );
  }
  function updateLevel() {
    level.textContent = volume.value + "%";
    volume.setAttribute("aria-valuetext", level.textContent);
    if (active && context) {
      active.gain.gain.setTargetAtTime(
        Number(volume.value) / 100,
        context.currentTime,
        0.03,
      );
    }
  }
  function stop() {
    revision++;
    loading = false;
    if (active && context) {
      const now = context.currentTime;
      const { source, gain } = active;
      gain.gain.setTargetAtTime(0, now, 0.025);
      source.stop(now + 0.15);
      active = undefined;
    }
    sync();
  }
  async function start() {
    stop();
    const id = revision;
    loading = true;
    sync();
    try {
      const ctx = (context ??= new AudioContext());
      await ctx.resume();
      if (id !== revision) return;
      const encoded = await load(tracks[selection]);
      if (id !== revision) return;
      const bytes = Uint8Array.from(atob(encoded), (char) =>
        char.charCodeAt(0),
      );
      const buffer = await ctx.decodeAudioData(bytes.buffer);
      if (id !== revision) return;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      source.loop = true;
      gain.gain.value = 0;
      source.connect(gain).connect(ctx.destination);
      source.start();
      active = { source, gain };
      loading = false;
      updateLevel();
      sync();
    } catch {
      if (id !== revision) return;
      stop();
      status.textContent = t("sound.error");
    }
  }
  tracks.forEach((track, i) => {
    const button = el("button", "sound-track", t(`sound.${track}`));
    button.type = "button";
    button.onclick = () => {
      if (i === selection) return;
      selection = i;
      if (active || loading) void start();
      else sync();
    };
    choices.append(button);
  });
  trigger.onclick = () => dialog.showModal();
  close.onclick = () => dialog.close();
  dialog.onclick = (event) => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        dialog.close();
      }
    }
  };
  play.onclick = () => {
    if (loading || active) stop();
    else void start();
  };
  volume.oninput = updateLevel;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  window.addEventListener("pagehide", stop);
  updateLevel();
  sync();
}
