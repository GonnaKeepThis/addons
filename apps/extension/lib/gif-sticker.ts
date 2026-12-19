import TOKENS from "../ui/tokens.css?inline";
import { PAGE_ROOT } from "./page-root";
import { vReddItAddress, vReddItId } from "@gonnakeepthis/adapter-reddit";
import { pageHost } from "./page-host";

/** Content script to worker: open the GIF maker on a video, at the moment it was paused on. */
export const OPEN_MAKER_MESSAGE = "gonnakeepthis/open-maker";
export interface OpenMakerRequest {
  type: typeof OPEN_MAKER_MESSAGE;
  url: string;
  atMs?: number;
}

const PLAYERS = "shreddit-player, shreddit-player-2";
const POST_LINK = /^https?:\/\/(?:[a-z]+\.)?reddit\.com\/(?:r\/[^/]+\/)?comments\/[a-z0-9]+/i;

const STYLE = `
${TOKENS}
:host { all: initial; }
.gif {
  position: fixed; z-index: 2147483646; display: none; box-sizing: border-box;
  height: 30px; padding: 0 10px 0 8px; white-space: nowrap;
  font: 700 13px/26px var(--gk-font-facts); letter-spacing: 0.02em;
  color: var(--gk-ink); background: var(--gk-panel);
  border: var(--gk-bw) solid var(--gk-control-edge); border-radius: var(--gk-r-pill); box-shadow: var(--gk-soft);
  cursor: pointer; animation: gk-in var(--gk-fast) var(--gk-out) both;
  transition: transform var(--gk-fast) var(--gk-out);
}
.gif:hover { background: var(--gk-paper-2); }
.gif:active { transform: translateY(1px); }
.gif:focus-visible { outline: 2px solid var(--gk-act); outline-offset: 2px; }
.gif svg { width: 14px; height: 14px; margin-right: 5px; vertical-align: -2px; }
@keyframes gk-in { from { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .gif { animation: none; transition: none; } }
`;
const SCISSORS =
  "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12";

function composedClosest(el: Element | null, selector: string): Element | undefined {
  let node: Element | null = el;
  while (node) {
    const hit = node.closest(selector);
    if (hit) return hit;
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return undefined;
}

/** The post a player belongs to: its card's permalink, or this page when it is the post. */
export function postUrlFor(player: Element, location: Pick<Location, "href" | "origin">): string | undefined {
  // A video in a comment is not the post's video: its own v.redd.it asset is the address.
  if (composedClosest(player, "shreddit-comment")) {
    const id = vReddItId(player.getAttribute("src") ?? undefined) ?? vReddItId(player.getAttribute("caption-url") ?? undefined);
    return id ? vReddItAddress(id) : undefined;
  }
  const post = composedClosest(player, "shreddit-post");
  const permalink = post?.getAttribute("permalink");
  if (permalink) return new URL(permalink, location.origin).toString();
  if (POST_LINK.test(location.href)) return location.href;
  // A v.redd.it player outside a post card (rare): its own playlist address.
  const src = player.getAttribute("src");
  const id = vReddItId(src ?? undefined);
  return id ? vReddItAddress(id) : undefined;
}

/**
 * A "GIF" sticker in the top-left corner of Reddit's video players, next to
 * the Keep sticker's corner. It opens the GIF maker on that post's video at
 * the moment the player is on.
 */
export function mountGifSticker(send: (m: OpenMakerRequest) => unknown, doc: Document = document): () => void {
  const host = pageHost(doc, "gonnakeepthis-gif");
  const shadow = host.attachShadow(PAGE_ROOT);
  const style = doc.createElement("style");
  style.textContent = STYLE;
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "gif";
  button.title = "Make from this video";
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [k, v] of Object.entries({ d: SCISSORS, fill: "none", stroke: "currentColor", "stroke-width": "2.6", "stroke-linecap": "round", "stroke-linejoin": "round" })) path.setAttribute(k, v);
  svg.append(path);
  button.append(svg, doc.createTextNode("GIF"));
  shadow.append(style, button);
  doc.documentElement.append(host);

  let current: Element | undefined;
  let hideTimer: number | undefined;
  const place = () => {
    if (!current?.isConnected) return hide();
    const r = current.getBoundingClientRect();
    if (r.width < 120 || r.height < 80 || r.bottom < 0 || r.top > innerHeight) return hide();
    button.style.left = `${Math.max(4, r.left + 10)}px`;
    button.style.top = `${Math.max(4, r.top + 10)}px`;
    button.style.display = "block";
  };
  const hide = () => {
    current = undefined;
    button.style.display = "none";
  };
  const isVideoPlayer = (p: Element) => {
    // GIF posts also use the player; only real videos (v.redd.it) get the sticker.
    const src = p.getAttribute("src") ?? p.getAttribute("packaged-media-json") ?? "";
    const inner = (p.shadowRoot?.querySelector("video") as HTMLVideoElement | null)?.currentSrc ?? "";
    return /v\.redd\.it|HLSPlaylist|DASH/.test(src + inner) || p.getAttribute("post-type") === "video";
  };

  const onOver = (e: PointerEvent) => {
    const path = e.composedPath();
    // On this sticker, or on the Keep sticker beside it over the same video: both stay.
    if (path.includes(host) || (current && path.some((n) => n instanceof Element && n.localName === "gonnakeepthis-save"))) {
      window.clearTimeout(hideTimer);
      return;
    }
    const target = path[0] instanceof Element ? path[0] : null;
    const player = composedClosest(target, PLAYERS);
    if (player && isVideoPlayer(player)) {
      window.clearTimeout(hideTimer);
      current = player;
      place();
    } else if (current) {
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(hide, 250);
    }
  };
  // Scrolling moves the page under a still pointer, and some browsers send no pointerover then:
  // the sticker follows its video, and goes once the pointer is no longer over it.
  let pointer: { x: number; y: number } | undefined;
  const onMove = (e: PointerEvent) => {
    pointer = { x: e.clientX, y: e.clientY };
  };
  const onScroll = () => {
    if (!current) return;
    place();
    if (!current || !pointer) return;
    const r = current.getBoundingClientRect();
    const over = pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;
    window.clearTimeout(hideTimer);
    if (!over) hideTimer = window.setTimeout(hide, 250);
  };
  button.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!current) return;
    const url = postUrlFor(current, location);
    if (!url) return;
    const video = (current.shadowRoot?.querySelector("video") ?? current.querySelector("video")) as HTMLVideoElement | null;
    const atMs = video && Number.isFinite(video.currentTime) ? Math.round(video.currentTime * 1000) : undefined;
    video?.pause();
    void send({ type: OPEN_MAKER_MESSAGE, url, ...(atMs ? { atMs } : {}) });
  });
  doc.addEventListener("pointerover", onOver, true);
  doc.addEventListener("pointermove", onMove, { capture: true, passive: true });
  addEventListener("scroll", onScroll, { passive: true, capture: true });
  return () => {
    window.clearTimeout(hideTimer);
    doc.removeEventListener("pointerover", onOver, true);
    doc.removeEventListener("pointermove", onMove, true);
    removeEventListener("scroll", onScroll, { capture: true });
    host.remove();
  };
}
