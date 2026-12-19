import TOKENS from "../ui/tokens.css?inline";
import { PAGE_ROOT } from "./page-root";
import { pageHost } from "./page-host";
import { showKeepToast, showNotice } from "./keep-toast";
import type { KeepToast } from "./keep";
import {
  clock,
  defaultMark,
  moveMark,
  RECORD_BITS_PER_SECOND,
  RECORD_TYPES,
  seconds,
  stripView,
  VIDEO_CLIP_MESSAGE,
  VIDEO_FRAME_MESSAGE,
  VIDEO_OFFER_MESSAGE,
  type VideoHere,
  youtubeId,
} from "./video-take";

/**
 * The page side of taking from a playing video (lib/video-take.ts): find the
 * player, keep its frame, and the strip that marks and records a few seconds.
 * Built node by node, inside shadow roots: no markup strings in other
 * people's pages, and their styles cannot reach in.
 */

type Send = (message: unknown) => Promise<unknown>;

const MIN_W = 200;
const MIN_H = 110;

/** The video worth taking from: YouTube's main player, else the biggest visible one that has a picture. */
export function findVideo(doc: Document = document): HTMLVideoElement | undefined {
  const yt = doc.querySelector<HTMLVideoElement>("#movie_player video.html5-main-video, video.html5-main-video");
  if (yt && usable(yt)) return yt;
  let best: HTMLVideoElement | undefined;
  let area = 0;
  for (const v of doc.querySelectorAll("video")) {
    if (!usable(v)) continue;
    const r = v.getBoundingClientRect();
    const a = r.width * r.height;
    if (a > area) {
      best = v;
      area = a;
    }
  }
  return best;
}

function usable(v: HTMLVideoElement): boolean {
  const r = v.getBoundingClientRect();
  return r.width >= MIN_W && r.height >= MIN_H && v.readyState >= 1 && v.videoWidth > 0 && r.bottom > 0 && r.top < innerHeight;
}

/** What the video is called and whose it is, as the page says. */
export function describePage(doc: Document = document): { page: string; title?: string; channel?: string } {
  const text = (sel: string) => doc.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() || undefined;
  const meta = (name: string) => doc.querySelector<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"]`)?.content?.trim() || undefined;
  if (youtubeId(location.href)) {
    return {
      page: location.href,
      title: text("ytd-watch-metadata h1 yt-formatted-string") ?? text("h1.ytd-watch-metadata") ?? doc.title.replace(/\s*-\s*YouTube$/, "") ?? undefined,
      channel: text("ytd-watch-metadata ytd-channel-name a") ?? text("#owner #channel-name a") ?? text("ytd-reel-player-header-renderer #channel-name a"),
    };
  }
  return { page: location.href, title: meta("og:title") ?? (doc.title || undefined) };
}

const durationMs = (v: HTMLVideoElement) => {
  if (Number.isFinite(v.duration)) return Math.round(v.duration * 1000);
  // A live stream: as far as can be sought.
  return v.seekable.length ? Math.round(v.seekable.end(v.seekable.length - 1) * 1000) : Math.round(v.currentTime * 1000);
};

export function videoHere(doc: Document = document): VideoHere {
  const v = findVideo(doc);
  if (!v) return { video: false };
  return { video: true, ...(v.mediaKeys ? { locked: true } : {}), site: youtubeId(location.href) ? "youtube" : location.hostname };
}

/**
 * Play and pause the way the page itself would. YouTube's player keeps its
 * own idea of playing or paused and puts the element back to it, so a bare
 * play() from outside stops again after a moment: there, its own play button
 * is pressed (a DOM click reaches the page's handlers from any world).
 */
export function playerControl(v: HTMLVideoElement): { play(): void; pause(): void } {
  const button = () => (v.closest("#movie_player, .html5-video-player") ?? document).querySelector<HTMLElement>(".ytp-play-button") ?? (youtubeId(location.href) ? document.querySelector<HTMLElement>(".ytp-play-button") : null);
  const press = (want: "play" | "pause") => {
    const b = button();
    if (b && (want === "play") === v.paused) {
      b.click();
      return true;
    }
    return !!b;
  };
  return {
    play: () => {
      if (!press("play")) void v.play().catch(() => undefined);
    },
    pause: () => {
      if (!press("pause")) v.pause();
    },
  };
}

/** No new frame for this long while taking a bit: the player stopped, say so instead of waiting. */
const STALL_MS = 4000;
/** The last frame can sit a few milliseconds short of the end mark (a frame is ~16-40 ms): that is the end. */
const END_SLACK_MS = 120;

const LOCKED = "This video is protected, so nothing can be taken from it.";
const NOT_READABLE = "This site doesn't let add-ons read its video picture.";

function readable(v: HTMLVideoElement): boolean {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 2;
    const g = c.getContext("2d")!;
    g.drawImage(v, 0, 0, 2, 2);
    g.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

const toDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error("read failed"));
    r.readAsDataURL(blob);
  });

/** After a take on a page without the stickers: offer them, once per page. */
let offered = false;
function offerStickers(send: Send, withStickers: boolean) {
  if (withStickers || offered || !youtubeId(location.href)) return;
  offered = true;
  window.setTimeout(
    () =>
      showNotice(
        {
          kind: "info",
          title: "Keep and GIF buttons on YouTube?",
          sub: "Show both buttons on players from now on. YouTube asks for your OK once.",
          action: { label: "Turn on", run: () => void send({ type: VIDEO_OFFER_MESSAGE }) },
          ms: 9000,
        },
        document,
      ),
    2800,
  );
}

/** Keeps the frame on screen. */
export async function keepFrame(send: Send, open: (id: string) => void, withStickers: boolean, video = findVideo()): Promise<void> {
  if (!video) return showNotice({ kind: "info", title: "No video here", sub: "Start the video, then try again.", ms: 4000 });
  if (video.mediaKeys) return showNotice({ kind: "error", title: "Could not keep it", sub: LOCKED, ms: 7000 });
  if (!readable(video)) return showNotice({ kind: "error", title: "Could not keep it", sub: NOT_READABLE, ms: 7000 });
  const atMs = Math.round(video.currentTime * 1000);
  const c = document.createElement("canvas");
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext("2d")!.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
  if (!blob) return showNotice({ kind: "error", title: "Could not keep it", sub: NOT_READABLE, ms: 7000 });
  showKeepToast({ kind: "busy" });
  const reply = (await send({ type: VIDEO_FRAME_MESSAGE, ...describePage(), atMs, width: c.width, data: await toDataUrl(blob) }).catch((e: unknown) => ({
    ok: false,
    error: e instanceof Error ? e.message : String(e),
  }))) as { ok: boolean; id?: string; status?: "saved" | "duplicate"; error?: string } | undefined;
  const toast: KeepToast = reply?.ok && reply.id ? { kind: reply.status ?? "saved", id: reply.id } : { kind: "error", message: reply?.error ?? "The add-on did not answer." };
  showKeepToast(toast, document, open);
  if (reply?.ok) offerStickers(send, withStickers);
}

const STYLE = `
${TOKENS}
:host { all: initial; }
.strip {
  position: fixed; z-index: 2147483646; box-sizing: border-box; padding: 10px 12px;
  font: 400 14px/1.3 var(--gk-font-prose); color: var(--gk-ink);
  background: var(--gk-panel); border: var(--gk-rule) solid var(--gk-edge); box-shadow: var(--gk-soft);
  animation: gk-in var(--gk-fast) var(--gk-out) both; user-select: none; -webkit-user-select: none;
}
.strip:focus { outline: none; }
.track { position: relative; height: 34px; margin: 16px 0 8px; background: var(--gk-paper-2); border: var(--gk-rule) solid var(--gk-line); cursor: pointer; touch-action: none; }
.tick { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--gk-line); }
.tick span { position: absolute; left: 0; top: -15px; transform: translateX(-50%); font: 600 10px/1 var(--gk-font-facts); color: var(--gk-ink-3); white-space: nowrap; }
.sel { position: absolute; top: -1px; bottom: -1px; border: 2px solid var(--gk-act); background: color-mix(in srgb, var(--gk-act) 14%, transparent); cursor: grab; box-sizing: border-box; }
.fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: color-mix(in srgb, var(--gk-act) 45%, transparent); }
.grip { position: absolute; top: 4px; bottom: 4px; width: 10px; cursor: ew-resize; }
.grip::after { content: ""; position: absolute; top: 0; bottom: 0; left: 3px; width: 4px; background: var(--gk-act); }
.grip.a { left: -7px; } .grip.b { right: -7px; }
.now { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: var(--gk-mark); pointer-events: none; }
.row { display: flex; align-items: center; gap: 10px; }
.facts { font: 600 12px/1 var(--gk-font-facts); white-space: nowrap; }
.sp { flex: 1; }
.say { margin-top: 8px; color: var(--gk-say); font-size: 14px; }
.rec { display: inline-block; width: 9px; height: 9px; border-radius: var(--gk-r-dot); background: var(--gk-mark); margin-right: 6px; }
button {
  height: 32px; padding: 0 12px; cursor: pointer; font: 600 14px/1 var(--gk-font-prose);
  color: var(--gk-ink); background: var(--gk-panel); border: var(--gk-bw) solid var(--gk-control-edge); border-radius: var(--gk-r);
}
button:hover { background: var(--gk-paper-2); }
button.p { color: var(--gk-on-act); background: var(--gk-act); border-color: var(--gk-act); }
button:focus-visible { outline: 2px solid var(--gk-act); outline-offset: 2px; }
@keyframes gk-in { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .strip { animation: none; } }
`;

let closeOpen: (() => void) | undefined;

/** Opens the strip on the player: mark a bit, then record it and hand it to the maker. */
export function openCutStrip(send: Send, withStickers: boolean, video = findVideo()): void {
  if (!video) return showNotice({ kind: "info", title: "No video here", sub: "Start the video, then try again.", ms: 4000 });
  if (video.mediaKeys) return showNotice({ kind: "error", title: "Could not cut from it", sub: LOCKED, ms: 7000 });
  if (!readable(video)) return showNotice({ kind: "error", title: "Could not cut from it", sub: NOT_READABLE, ms: 7000 });
  closeOpen?.();
  const v = video;
  const doc = document;
  const wasPaused = v.paused;
  const control = playerControl(v);
  control.pause();
  const total = durationMs(v);
  const pausedAt = Math.round(v.currentTime * 1000);
  let mark = defaultMark(pausedAt, total);
  const view = stripView(pausedAt, total);
  const span = Math.max(1, view.toMs - view.fromMs);
  const pct = (ms: number) => `${(((ms - view.fromMs) / span) * 100).toFixed(3)}%`;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const host = pageHost(doc, "gonnakeepthis-cut");
  const root = host.attachShadow(PAGE_ROOT);
  const style = el("style");
  style.textContent = STYLE;
  const strip = el("div", "strip");
  strip.tabIndex = -1;
  strip.setAttribute("role", "dialog");
  strip.setAttribute("aria-label", "Cut a GIF from this video");
  const track = el("div", "track");
  for (let t = Math.ceil(view.fromMs / 5000) * 5000; t <= view.toMs; t += 5000) {
    const tick = el("div", "tick");
    tick.style.left = pct(t);
    // A time at either edge would stick out of the strip: the line alone.
    const edge = (t - view.fromMs) / span;
    if (edge > 0.04 && edge < 0.96) tick.append(el("span", "", clock(t)));
    track.append(tick);
  }
  const sel = el("div", "sel");
  const fill = el("div", "fill");
  const gripA = el("div", "grip a");
  const gripB = el("div", "grip b");
  sel.append(fill, gripA, gripB);
  const now = el("div", "now");
  now.style.left = pct(pausedAt);
  track.append(sel, now);
  const facts = el("span", "facts");
  const cancel = el("button", "", "Cancel");
  const go = el("button", "p");
  const row = el("div", "row");
  row.append(facts, el("span", "sp"), cancel, go);
  const say = el("div", "say", "Drag the ends. Space plays the bit, Enter cuts.");
  strip.append(track, row, say);
  root.append(style, strip);
  doc.documentElement.append(host);

  const draw = () => {
    sel.style.left = pct(mark.startMs);
    sel.style.width = `${(((mark.endMs - mark.startMs) / span) * 100).toFixed(3)}%`;
    facts.textContent = `${clock(mark.startMs)} – ${clock(mark.endMs)} · ${seconds(mark.endMs - mark.startMs)}`;
    go.textContent = `Cut ${Math.round((mark.endMs - mark.startMs) / 100) / 10} s`;
  };
  const place = () => {
    const r = v.getBoundingClientRect();
    const w = Math.min(Math.max(320, r.width - 16), innerWidth - 16);
    strip.style.width = `${w}px`;
    strip.style.left = `${Math.max(8, Math.min(r.left + (r.width - w) / 2, innerWidth - w - 8))}px`;
    const h = strip.offsetHeight || 110;
    strip.style.top = `${Math.max(8, Math.min(r.bottom - h - 8, innerHeight - h - 8))}px`;
  };
  draw();
  place();
  strip.focus({ preventScroll: true });

  // Dragging: the ends move one side, the middle moves the whole bit.
  let drag: { end: "start" | "end" | "both"; offset: number } | undefined;
  const msAt = (x: number) => {
    const r = track.getBoundingClientRect();
    return Math.round(view.fromMs + ((x - r.left) / r.width) * span);
  };
  track.addEventListener("pointerdown", (e) => {
    if (busy) return;
    e.preventDefault();
    const target = e.target as Element;
    const at = msAt(e.clientX);
    const end = target === gripA ? "start" : target === gripB ? "end" : target === sel || target === fill ? "both" : at < mark.startMs ? "start" : "end";
    drag = { end, offset: end === "both" ? at - mark.startMs : 0 };
    if (end !== "both") mark = moveMark(mark, end, at, total);
    track.setPointerCapture(e.pointerId);
    draw();
  });
  track.addEventListener("pointermove", (e) => {
    if (!drag) return;
    mark = moveMark(mark, drag.end, msAt(e.clientX) - drag.offset, total);
    draw();
    // The player follows the end being moved, so you see where it lands.
    v.currentTime = (drag.end === "end" ? mark.endMs : mark.startMs) / 1000;
  });
  const endDrag = () => {
    drag = undefined;
  };
  track.addEventListener("pointerup", endDrag);
  track.addEventListener("pointercancel", endDrag);

  let busy = false;
  let stopPlay: (() => void) | undefined;
  /** Plays from start to end, calling back on each frame, until the end or a stop. */
  /** "done": reached the end; "stopped": someone stopped it; "stalled": the player stopped by itself. */
  const playBit = (onFrame?: (ms: number) => void) =>
    new Promise<"done" | "stopped" | "stalled">((resolve) => {
      let finished = false;
      let last = -1;
      let lastMoved = Date.now();
      let nudged = false;
      const finish = (how: "done" | "stopped" | "stalled") => {
        if (finished) return;
        finished = true;
        control.pause();
        v.removeEventListener("timeupdate", tick);
        window.clearInterval(watch);
        stopPlay = undefined;
        resolve(how);
      };
      const tick = () => {
        if (finished) return;
        const ms = v.currentTime * 1000;
        if (ms !== last) {
          last = ms;
          lastMoved = Date.now();
        }
        onFrame?.(ms);
        if (ms >= mark.endMs - END_SLACK_MS || v.ended) finish("done");
        else if ("requestVideoFrameCallback" in v) v.requestVideoFrameCallback(tick);
      };
      // The player may pause by itself (buffering, its own rules): press play once more, then give up.
      const watch = window.setInterval(() => {
        if (finished) return;
        if (v.paused && !nudged) {
          nudged = true;
          control.play();
        }
        // Stuck just short of the end (the player waiting for data it then skips): that is the bit.
        if (Date.now() - lastMoved > STALL_MS) finish(mark.endMs - v.currentTime * 1000 < 300 ? "done" : "stalled");
      }, 500);
      stopPlay = () => finish("stopped");
      v.addEventListener("timeupdate", tick);
      const started = () => {
        lastMoved = Date.now();
        control.play();
        if ("requestVideoFrameCallback" in v) v.requestVideoFrameCallback(tick);
      };
      v.addEventListener("seeked", started, { once: true });
      v.currentTime = mark.startMs / 1000;
    });

  const close = (restore = true) => {
    stopPlay?.();
    if (recorder?.state === "recording") recorder.stop();
    removeEventListener("keydown", onKey, true);
    removeEventListener("resize", place);
    removeEventListener("scroll", place, true);
    host.remove();
    closeOpen = undefined;
    if (restore) {
      v.currentTime = pausedAt / 1000;
      if (!wasPaused) control.play();
    }
  };
  closeOpen = () => close(true);

  let recorder: MediaRecorder | undefined;
  const cut = async () => {
    if (busy) return;
    busy = true;
    const type = RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const media = v as HTMLVideoElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream };
    const capture = media.captureStream?.() ?? media.mozCaptureStream?.();
    if (!type || !capture) {
      close();
      return showNotice({ kind: "error", title: "Could not cut from it", sub: "Recording from a video player doesn't work here.", ms: 7000 });
    }
    // The picture only: the maker writes silent GIFs and clips.
    const stream = new MediaStream(capture.getVideoTracks());
    const chunks: Blob[] = [];
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: RECORD_BITS_PER_SECOND });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise<void>((r) => recorder!.addEventListener("stop", () => r(), { once: true }));
    cancel.textContent = "Stop";
    go.hidden = true;
    say.textContent = "Taking the bit. Keep this tab in front.";
    const rec = el("span", "rec");
    const len = mark.endMs - mark.startMs;
    let started = false;
    // What the player did while taking, for the problem log when something goes wrong.
    const trail: string[] = [];
    const note = (e: Event) => trail.push(`${e.type}@${v.currentTime.toFixed(2)}`);
    for (const t of ["pause", "play", "waiting", "seeking", "seeked"]) v.addEventListener(t, note);
    const how = await playBit((ms) => {
      if (!started) {
        started = true;
        recorder!.start(250);
      }
      const done = Math.min(len, Math.max(0, ms - mark.startMs));
      fill.style.width = `${((done / len) * 100).toFixed(1)}%`;
      facts.replaceChildren(rec, doc.createTextNode(`${seconds(done)} of ${seconds(len)}`));
    });
    if (recorder.state === "recording") {
      recorder.stop();
      await stopped;
    }
    for (const t of capture.getTracks()) t.stop();
    for (const t of ["pause", "play", "waiting", "seeking", "seeked"]) v.removeEventListener(t, note);
    if (how !== "done") console.info("GonnaKeepThis: taking stopped", how, trail.join(" "));
    const taken = { ...mark };
    close();
    if (how === "stalled")
      return showNotice({ kind: "error", title: "Could not cut from it", sub: "The player stopped before the end of the bit. Try again with the tab in front.", ms: 7000 });
    if (how === "stopped") return;
    const blob = new Blob(chunks, { type: type.split(";")[0] });
    if (blob.size < 1000) return showNotice({ kind: "error", title: "Could not cut from it", sub: "Nothing came through from the player. Try again with the tab in front.", ms: 7000 });
    showNotice({ kind: "busy", title: "Opening the maker…", ms: 20_000 });
    const reply = (await send({ type: VIDEO_CLIP_MESSAGE, ...describePage(), startMs: taken.startMs, endMs: taken.endMs, data: await toDataUrl(blob) }).catch((e: unknown) => ({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    }))) as { ok: boolean; error?: string } | undefined;
    if (!reply?.ok) return showNotice({ kind: "error", title: "Could not open the maker", sub: reply?.error ?? "The add-on did not answer.", ms: 7000 });
    showNotice({ kind: "info", title: "In the maker", sub: "The bit opened in a new tab.", ms: 2500 });
    offerStickers(send, withStickers);
  };

  const preview = () => {
    if (busy) return;
    if (stopPlay) return stopPlay();
    void playBit();
  };

  function onKey(e: KeyboardEvent) {
    // While the strip is open, its keys win over the player's own.
    const keys: Record<string, () => void> = {
      Escape: () => close(),
      Enter: () => void cut(),
      " ": preview,
      ArrowLeft: () => nudge(e.shiftKey ? "start" : "end", -500),
      ArrowRight: () => nudge(e.shiftKey ? "start" : "end", 500),
    };
    const run = keys[e.key];
    if (!run || (busy && e.key !== "Escape")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    run();
  }
  const nudge = (end: "start" | "end", by: number) => {
    mark = moveMark(mark, end, (end === "start" ? mark.startMs : mark.endMs) + by, total);
    v.currentTime = (end === "end" ? mark.endMs : mark.startMs) / 1000;
    draw();
  };
  addEventListener("keydown", onKey, true);
  addEventListener("resize", place);
  addEventListener("scroll", place, true);
  cancel.addEventListener("click", () => close());
  go.addEventListener("click", () => void cut());
}

const STICKER_STYLE = `
${TOKENS}
:host { all: initial; }
.bar { position: fixed; z-index: 2147483645; display: none; gap: 6px; }
button {
  height: 30px; padding: 0 10px 0 8px; white-space: nowrap; cursor: pointer; box-sizing: border-box;
  font: 700 13px/26px var(--gk-font-facts); letter-spacing: 0.02em; color: var(--gk-ink); background: var(--gk-panel);
  border: var(--gk-bw) solid var(--gk-control-edge); border-radius: var(--gk-r-pill); box-shadow: var(--gk-soft);
}
button:hover { background: var(--gk-paper-2); }
button:focus-visible { outline: 2px solid var(--gk-act); outline-offset: 2px; }
svg { width: 14px; height: 14px; margin-right: 5px; vertical-align: -2px; }
`;
const PLUS = "M12 5v14M5 12h14";
const SCISSORS = "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12";

/**
 * Keep and ✂ GIF in the player's top-left corner while the pointer is over
 * it (the Reddit stickers' pair). Returns the unmount and the player under
 * the pointer, for the Keep key.
 */
export function mountVideoStickers(send: Send, open: (id: string) => void, doc: Document = document): { unmount: () => void; hovered: () => HTMLVideoElement | undefined } {
  const host = pageHost(doc, "gonnakeepthis-video");
  const root = host.attachShadow(PAGE_ROOT);
  const style = doc.createElement("style");
  style.textContent = STICKER_STYLE;
  const bar = doc.createElement("div");
  bar.className = "bar";
  const button = (d: string, label: string, title: string) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.title = title;
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [k, val] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": "2.6", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, val);
    svg.append(path);
    b.append(svg, doc.createTextNode(label));
    return b;
  };
  const keep = button(PLUS, "Keep", "Keep the frame on screen");
  const gif = button(SCISSORS, "GIF", "Cut a few seconds into a GIF");
  bar.append(keep, gif);
  root.append(style, bar);
  doc.documentElement.append(host);

  let current: HTMLVideoElement | undefined;
  let hideTimer: number | undefined;
  const place = () => {
    if (!current?.isConnected) return hide();
    const r = current.getBoundingClientRect();
    if (r.width < MIN_W || r.height < MIN_H || r.bottom < 0 || r.top > innerHeight) return hide();
    bar.style.left = `${Math.max(4, r.left + 10)}px`;
    bar.style.top = `${Math.max(4, r.top + 10)}px`;
    bar.style.display = "flex";
  };
  const hide = () => {
    current = undefined;
    bar.style.display = "none";
  };
  const under = (x: number, y: number) => {
    const v = findVideo(doc);
    if (!v) return undefined;
    const r = v.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? v : undefined;
  };
  const onMove = (e: PointerEvent) => {
    if (e.composedPath().includes(host)) {
      window.clearTimeout(hideTimer);
      return;
    }
    const v = under(e.clientX, e.clientY);
    if (v) {
      window.clearTimeout(hideTimer);
      current = v;
      place();
    } else if (current) {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(hide, 250);
    }
  };
  keep.addEventListener("click", (e) => {
    e.stopPropagation();
    if (current) void keepFrame(send, open, true, current);
  });
  gif.addEventListener("click", (e) => {
    e.stopPropagation();
    const v = current;
    hide();
    if (v) openCutStrip(send, true, v);
  });
  doc.addEventListener("pointermove", onMove, { passive: true });
  addEventListener("scroll", place, { passive: true, capture: true });
  return {
    hovered: () => current,
    unmount: () => {
      doc.removeEventListener("pointermove", onMove);
      removeEventListener("scroll", place, true);
      closeOpen?.();
      host.remove();
    },
  };
}
