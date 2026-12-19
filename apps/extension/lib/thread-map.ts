import { isThread, mapThread, originalFromDom, type ThreadMap, type ThreadReaction } from "@gonnakeepthis/adapter-reddit";
import { PAGE_ROOT } from "./page-root";
import TOKENS from "../ui/tokens.css?inline";
import { KEPT_MESSAGE, type KeptRequest, type KeptResponse } from "./kept";
import { showNotice } from "./keep-toast";
import { mapSummary, parseThreadMap, THREAD_MAP_KEY, THREAD_MAP_STATUS, type ThreadMapStatus } from "./thread-map-settings";
import { pageHost } from "./page-host";

/**
 * The thread map: a thin rail on the edge of a Reddit thread with one tick
 * per reaction in it, placed where the reaction sits in the page. Pointing at
 * a tick shows the picture and what it answered; a click goes there, and
 * Alt+Down / Alt+Up step through them without the reading in between.
 *
 * Off until asked for (the popup's line on a thread, or the browser command),
 * then remembered. It reads only what the page already holds and asks Reddit
 * for nothing: branches the reader opens themselves join the map as they
 * arrive, and the count is always "so far".
 */

interface Api {
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> };
    onChanged: {
      addListener(fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
      removeListener(fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void): void;
    };
  };
  runtime: {
    sendMessage(message: unknown): Promise<unknown>;
    onMessage: {
      addListener(fn: (message: unknown) => Promise<unknown> | undefined): void;
      removeListener(fn: (message: unknown) => Promise<unknown> | undefined): void;
    };
  };
}

const KIND_WORDS = { gif: "GIF", picture: "Picture", video: "Video" } as const;

/** What a tick says about its reaction: the setup first, since that is the fun of it. */
export function reactionLine(r: Pick<ThreadReaction, "setup" | "setupAuthor">): string {
  if (!r.setup) return "";
  const said = r.setup.length > 140 ? `${r.setup.slice(0, 139).trimEnd()}…` : r.setup;
  return r.setupAuthor ? `${r.setupAuthor}: ${said}` : said;
}

export function reactionFacts(r: Pick<ThreadReaction, "kind" | "author" | "score">): string {
  return [KIND_WORDS[r.kind], r.author, r.score === undefined ? undefined : String(r.score)].filter(Boolean).join(" · ");
}

/**
 * Which reaction a step lands on. `at` is where each reaction's middle sits
 * against the middle of the screen (negative: above). From the one just
 * visited while it is still on screen, else from where the reader scrolled to.
 */
export function stepTarget(at: readonly number[], dir: 1 | -1, last: number | undefined, lastOnScreen: boolean): number | undefined {
  if (last !== undefined && lastOnScreen) {
    const next = last + dir;
    return next >= 0 && next < at.length ? next : undefined;
  }
  const SLACK = 8;
  if (dir === 1) {
    const i = at.findIndex((y) => y > SLACK);
    return i === -1 ? undefined : i;
  }
  for (let i = at.length - 1; i >= 0; i--) if (at[i]! < -SLACK) return i;
  return undefined;
}

const STYLE = `
${TOKENS}
:host { all: initial; }
.rail {
  position: fixed; top: 64px; right: 0; bottom: 10px; width: 22px; z-index: 2147483646;
  display: flex; flex-direction: column; align-items: stretch;
  font: 700 11px/1 var(--gk-font-facts); color: var(--gk-ink);
  background: var(--gk-paper); border: var(--gk-rule) solid var(--gk-edge); border-right: 0;
}
.rail[hidden] { display: none; }
button { all: unset; box-sizing: border-box; cursor: pointer; }
.count { padding: 6px 0; text-align: center; border-bottom: var(--gk-rule) solid var(--gk-line); cursor: default; }
.track { position: relative; flex: 1; min-height: 40px; }
.view { position: absolute; left: 2px; right: 0; min-height: 6px; border: var(--gk-rule) solid var(--gk-ink-3); border-right: 0; pointer-events: none; }
.tick { position: absolute; right: 0; height: 5px; margin-top: -2px; background: var(--gk-ink); }
/* A bigger target than it looks. */
.tick::after { content: ""; position: absolute; inset: -4px 0 -4px -8px; }
.tick[data-kept] { background: var(--gk-mark); }
/* Inside a folded branch: there, but not showing on the page. */
.tick[data-folded] { background: transparent; border: var(--gk-rule) dashed var(--gk-ink); }
.tick:hover, .tick:focus-visible, .tick[data-here] { height: 9px; margin-top: -4px; background: var(--gk-sel); outline: none; }
.step { height: 22px; display: grid; place-items: center; border-top: var(--gk-rule) solid var(--gk-line); }
.step:hover { background: var(--gk-paper-2); }
.step:focus-visible { outline: 2px solid var(--gk-act); outline-offset: -2px; }
.step svg { width: 12px; height: 12px; }
.card {
  position: fixed; right: 30px; z-index: 2147483646; width: 250px; padding: 8px;
  font: 400 14px/1.35 var(--gk-font-prose); color: var(--gk-ink);
  background: var(--gk-panel); border: var(--gk-rule) solid var(--gk-edge); box-shadow: var(--gk-soft);
  pointer-events: none;
}
.card[hidden] { display: none; }
.card :is(img, video) { display: block; width: 100%; max-height: 150px; object-fit: contain; margin-bottom: 6px; background: var(--gk-paper-2); }
.card :is(img, video)[hidden] { display: none; }
.card .setup { display: block; overflow-wrap: anywhere; }
.card .where { display: block; margin-top: 4px; font-size: 13px; color: var(--gk-ink-2); }
.card .where[hidden] { display: none; }
.card .facts { display: block; margin-top: 4px; font: 400 12px/1.3 var(--gk-font-facts); color: var(--gk-ink-3); }
.frame { position: fixed; z-index: 2147483645; border: 3px solid var(--gk-sel); pointer-events: none; opacity: 1; transition: opacity 400ms var(--gk-out); }
.frame[hidden] { display: none; }
.frame.out { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .frame { transition: none; } }
`;

const SVG_NS = "http://www.w3.org/2000/svg";
/** Ticks narrow with depth, so a reply chain reads as steps. */
const WIDTHS = [18, 14, 10, 7];

const typing = (e: KeyboardEvent) => {
  const t = (e.composedPath?.()[0] ?? e.target) as Partial<HTMLElement> | null;
  const tag = t?.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable === true;
};

/**
 * What the card shows for a reaction, without asking for the whole file: a
 * picture's own address, or for a GIF the small clip its player plays.
 * Reddit's GIF players carry no still (seen live 2026-12-09), and a video
 * that streams in pieces has nothing a card could play.
 */
export function previewOf(r: Pick<ThreadReaction, "media">): { still?: string; clip?: string } {
  const el = r.media.element;
  if (el.tagName === "IMG") {
    const still = (el as HTMLImageElement).currentSrc || el.getAttribute("src");
    return still ? { still } : {};
  }
  const poster = el.getAttribute("poster");
  if (poster) return { still: poster };
  const src = el.getAttribute("src") ?? el.querySelector("source")?.getAttribute("src");
  return src && /^https:/.test(src) && !/\.m3u8|\.mpd/i.test(src) ? { clip: src } : {};
}

/** Folded away by the reader or by Reddit: still in the page, with nothing drawn. */
const hiddenNow = (el: Element) => (typeof el.checkVisibility === "function" ? !el.checkVisibility() : false);

export function mountThreadMap(api: Api, doc: Document = document): () => void {
  const win = doc.defaultView!;
  let shown = false;
  let host: HTMLElement | undefined;
  let parts: { rail: HTMLElement; count: HTMLElement; track: HTMLElement; view: HTMLElement; card: HTMLElement; frame: HTMLElement } | undefined;
  let map: ThreadMap = { reactions: [], loaded: 0, closed: 0 };
  let ticks: HTMLElement[] = [];
  let last: string | undefined;
  let observer: MutationObserver | undefined;
  let rescanTimer: ReturnType<typeof setTimeout> | undefined;
  let frameTimer: ReturnType<typeof setTimeout> | undefined;
  let queued = false;
  /** Media address to whether it is in the library; asked once, and again for the not-kept on each rescan. */
  const kept = new Map<string, boolean>();

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...kids: Node[]) => {
    const node = doc.createElement(tag);
    node.className = className;
    node.append(...kids);
    return node;
  };
  const arrow = (d: string) => {
    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(SVG_NS, "path");
    for (const [k, v] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": "3", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
    svg.append(path);
    return svg;
  };
  const button = (className: string, label: string, icon: Node, run: () => void) => {
    const b = el("button", className, icon);
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", run);
    return b;
  };

  const build = () => {
    host = pageHost(doc, "gonnakeepthis-map");
    const root = host.attachShadow(PAGE_ROOT);
    const style = doc.createElement("style");
    style.textContent = STYLE;
    const count = el("div", "count");
    const view = el("div", "view");
    const track = el("div", "track", view);
    const rail = el(
      "div",
      "rail",
      count,
      track,
      button("step", "Previous reaction (Alt+Up)", arrow("M6 15l6-6 6 6"), () => step(-1)),
      button("step", "Next reaction (Alt+Down)", arrow("M6 9l6 6 6-6"), () => step(1)),
      button("step", "Hide the thread map", arrow("M6 6l12 12M18 6L6 18"), () => void hide()),
    );
    rail.setAttribute("role", "navigation");
    rail.setAttribute("aria-label", "Reactions in this thread");
    const img = doc.createElement("img");
    img.alt = "";
    const clip = doc.createElement("video");
    clip.muted = true;
    clip.loop = true;
    clip.autoplay = true;
    clip.playsInline = true;
    const where = el("span", "where");
    where.textContent = "Inside a folded branch. Open it on the page to go there.";
    const card = el("div", "card", img, clip, el("span", "setup"), el("span", "facts"), where);
    card.hidden = true;
    const frame = el("div", "frame");
    frame.hidden = true;
    root.append(style, rail, card, frame);
    doc.documentElement.append(host);
    parts = { rail, count, track, view, card, frame };
  };

  const mediaRect = (r: ThreadReaction) => {
    const rect = r.media.element.getBoundingClientRect();
    // A picture not laid out yet has no box of its own: its comment stands for it.
    return rect.width || rect.height ? rect : r.owner.getBoundingClientRect();
  };

  /** Ticks and the "you are here" box follow the page's real geometry, which moves as pictures load. */
  const place = () => {
    queued = false;
    if (!parts || parts.rail.hidden) return;
    const height = Math.max(doc.documentElement.scrollHeight, 1);
    map.reactions.forEach((r, i) => {
      const folded = hiddenNow(r.media.element);
      // A folded reaction sits where its branch would open: at the foot of the comment that folds it.
      const foot = folded ? shownAncestor(r)?.getBoundingClientRect().bottom : undefined;
      const rect = foot === undefined ? mediaRect(r) : { top: foot, height: 0 };
      if (folded) ticks[i]!.setAttribute("data-folded", "");
      else ticks[i]!.removeAttribute("data-folded");
      ticks[i]!.style.top = `${(((rect.top + rect.height / 2 + win.scrollY) / height) * 100).toFixed(2)}%`;
    });
    parts.view.style.top = `${((win.scrollY / height) * 100).toFixed(2)}%`;
    parts.view.style.height = `${((win.innerHeight / height) * 100).toFixed(2)}%`;
  };
  const queuePlace = () => {
    if (queued) return;
    queued = true;
    win.requestAnimationFrame(place);
  };

  const showCard = (r: ThreadReaction, tick: HTMLElement) => {
    if (!parts) return;
    const { card } = parts;
    const img = card.querySelector("img")!;
    const clip = card.querySelector("video")!;
    const { still, clip: playing } = previewOf(r);
    img.hidden = !still;
    if (still) img.src = still;
    else img.removeAttribute("src");
    clip.hidden = !playing;
    if (playing && clip.getAttribute("src") !== playing) clip.src = playing;
    if (!playing) clip.removeAttribute("src");
    card.querySelector<HTMLElement>(".where")!.hidden = !hiddenNow(r.media.element);
    card.querySelector(".setup")!.textContent = reactionLine(r);
    card.querySelector(".facts")!.textContent = reactionFacts(r);
    card.hidden = false;
    const y = tick.getBoundingClientRect().top;
    card.style.top = `${Math.max(8, Math.min(y - 40, win.innerHeight - card.offsetHeight - 8))}px`;
  };
  const hideCard = () => {
    if (!parts) return;
    parts.card.hidden = true;
    parts.card.querySelector("video")!.pause();
  };

  const flash = (r: ThreadReaction) => {
    if (!parts) return;
    const { frame } = parts;
    clearTimeout(frameTimer);
    const until = Date.now() + 1600;
    frame.hidden = false;
    frame.classList.remove("out");
    // The page is still scrolling there: the frame rides along until it settles.
    const follow = () => {
      const rect = mediaRect(r);
      frame.style.left = `${rect.left - 5}px`;
      frame.style.top = `${rect.top - 5}px`;
      frame.style.width = `${rect.width + 4}px`;
      frame.style.height = `${rect.height + 4}px`;
      if (Date.now() < until && !frame.hidden) win.requestAnimationFrame(follow);
      else frame.classList.add("out");
    };
    follow();
    frameTimer = setTimeout(() => {
      frame.hidden = true;
    }, 2100);
  };

  /** The nearest comment above a folded reaction that the page still draws. */
  const shownAncestor = (r: ThreadReaction) => {
    let up: Element | null = r.owner;
    while (up && hiddenNow(up)) up = up.parentElement?.closest("shreddit-comment") ?? null;
    return up;
  };

  const go = (i: number) => {
    const r = map.reactions[i];
    if (!r) return;
    if (hiddenNow(r.media.element)) {
      // Unfolding is the reader's move; the map only shows where it is.
      const branch = shownAncestor(r);
      branch?.scrollIntoView({ block: "start" });
      showNotice({ kind: "info", title: "It is inside a folded branch", sub: "Open the branch here and the map goes straight to it.", ms: 5000 }, doc);
      return;
    }
    last = `${r.id}|${r.media.url}`;
    ticks.forEach((t, n) => (n === i ? t.setAttribute("data-here", "") : t.removeAttribute("data-here")));
    // At once, not smoothly: a step is a jump across a long page, and the frame shows where it landed.
    r.media.element.scrollIntoView({ block: "center" });
    flash(r);
  };

  const step = (dir: 1 | -1) => {
    const middle = win.innerHeight / 2;
    // Steps walk what the page shows; folded reactions keep their ticks and are reached by opening the branch.
    const walk = map.reactions.map((r, i) => ({ r, i })).filter(({ r }) => !hiddenNow(r.media.element));
    const rects = walk.map(({ r }) => mediaRect(r));
    const lastIndex = last === undefined ? -1 : walk.findIndex(({ r }) => `${r.id}|${r.media.url}` === last);
    const onScreen = lastIndex >= 0 && rects[lastIndex]!.bottom > 0 && rects[lastIndex]!.top < win.innerHeight;
    const found = stepTarget(
      rects.map((r) => r.top + r.height / 2 - middle),
      dir,
      lastIndex >= 0 ? lastIndex : undefined,
      onScreen,
    );
    const target = found === undefined ? undefined : walk[found]!.i;
    if (target !== undefined) return go(target);
    const closed = map.closed === 0 ? "" : map.closed === 1 ? "1 branch is still closed; open it and what it holds joins the map." : `${map.closed} branches are still closed; open one and what it holds joins the map.`;
    const title = map.reactions.length === 0 ? "No reactions in this thread so far" : dir === 1 ? "That was the last reaction so far" : "That was the first reaction";
    showNotice({ kind: "info", title, ...(dir === 1 && closed ? { sub: closed } : {}), ms: 4000 }, doc);
  };

  const askKept = (r: ThreadReaction, tick: HTMLElement) => {
    const known = kept.get(r.media.url);
    if (known) return tick.setAttribute("data-kept", "");
    const request: KeptRequest = { type: KEPT_MESSAGE, urls: [r.media.url, originalFromDom(r.media)].slice(0, 8) };
    void api.runtime
      .sendMessage(request)
      .then((reply) => {
        const is = typeof (reply as KeptResponse | undefined)?.id === "string";
        kept.set(r.media.url, is);
        if (is) tick.setAttribute("data-kept", "");
      })
      .catch(() => undefined);
  };

  const draw = () => {
    if (!shown || !isThread(doc)) {
      if (parts) parts.rail.hidden = true;
      hideCard();
      return;
    }
    if (!host?.isConnected) build();
    const { rail, count, track } = parts!;
    map = mapThread(doc);
    rail.hidden = false;
    count.textContent = String(map.reactions.length);
    count.title = mapSummary({ ...map, reactions: map.reactions.length });
    for (const t of ticks) t.remove();
    ticks = map.reactions.map((r, i) => {
      const label = [reactionFacts(r), reactionLine(r)].filter(Boolean).join(", answering ");
      const tick = button("tick", label, doc.createTextNode(""), () => go(i));
      tick.removeAttribute("title");
      tick.style.width = `${WIDTHS[Math.min(r.depth, WIDTHS.length - 1)]}px`;
      if (`${r.id}|${r.media.url}` === last) tick.setAttribute("data-here", "");
      tick.addEventListener("pointerenter", () => showCard(r, tick));
      tick.addEventListener("pointerleave", hideCard);
      tick.addEventListener("focus", () => showCard(r, tick));
      tick.addEventListener("blur", hideCard);
      askKept(r, tick);
      track.append(tick);
      return tick;
    });
    place();
  };

  const rescan = () => {
    clearTimeout(rescanTimer);
    rescanTimer = setTimeout(draw, 400);
  };

  const onKey = (e: KeyboardEvent) => {
    if (!shown || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    if (typing(e) || !isThread(doc)) return;
    e.preventDefault();
    e.stopPropagation();
    step(e.key === "ArrowDown" ? 1 : -1);
  };

  const afterClick = () => {
    win.setTimeout(queuePlace, 250);
  };

  const start = () => {
    if (observer) return;
    // Comments arrive as the reader scrolls and opens branches; Reddit also swaps whole pages without a reload.
    observer = new MutationObserver(rescan);
    observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true });
    win.addEventListener("scroll", queuePlace, { passive: true });
    win.addEventListener("resize", queuePlace, { passive: true });
    win.addEventListener("keydown", onKey, true);
    // Folding a branch changes no element the observer sees; it follows a click.
    doc.addEventListener("click", afterClick, true);
    draw();
  };
  const stop = () => {
    observer?.disconnect();
    observer = undefined;
    clearTimeout(rescanTimer);
    clearTimeout(frameTimer);
    win.removeEventListener("scroll", queuePlace);
    win.removeEventListener("resize", queuePlace);
    win.removeEventListener("keydown", onKey, true);
    doc.removeEventListener("click", afterClick, true);
    host?.remove();
    host = undefined;
    parts = undefined;
    ticks = [];
  };

  const hide = async () => {
    await api.storage.local.set({ [THREAD_MAP_KEY]: { shown: false } });
    showNotice(
      {
        kind: "info",
        title: "Thread map hidden",
        sub: "It comes back from the toolbar button, on any thread.",
        action: { label: "Undo", run: () => void api.storage.local.set({ [THREAD_MAP_KEY]: { shown: true } }) },
        ms: 7000,
      },
      doc,
    );
  };

  const apply = (raw: unknown) => {
    const next = parseThreadMap(raw).shown;
    if (next === shown) return;
    shown = next;
    if (shown) start();
    else stop();
  };

  const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === "local" && THREAD_MAP_KEY in changes) apply(changes[THREAD_MAP_KEY]!.newValue);
  };
  api.storage.onChanged.addListener(onChanged);

  const onMessage = (message: unknown): Promise<ThreadMapStatus> | undefined => {
    if ((message as { type?: unknown } | null)?.type !== THREAD_MAP_STATUS) return undefined;
    if (win.top !== win) return undefined;
    if (!isThread(doc)) return Promise.resolve({ thread: false, shown, reactions: 0, loaded: 0, closed: 0 });
    const now = mapThread(doc);
    return Promise.resolve({ thread: true, shown, reactions: now.reactions.length, loaded: now.loaded, closed: now.closed, ...(now.total === undefined ? {} : { total: now.total }) });
  };
  api.runtime.onMessage.addListener(onMessage);

  void api.storage.local
    .get(THREAD_MAP_KEY)
    .then((items) => apply(items[THREAD_MAP_KEY]))
    .catch(() => undefined);

  return () => {
    api.storage.onChanged.removeListener(onChanged);
    api.runtime.onMessage.removeListener(onMessage);
    stop();
  };
}
