// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mapThread } from "@gonnakeepthis/adapter-reddit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Sighting, ThreadSighting } from "./pool";
import { SEEN_KEY } from "./store";
import { inComposer, mountSeenWatch, opensBranch, voteIn } from "./watch";

const FIXTURE = join(import.meta.dirname, "../../../../packages/adapter-reddit/fixtures/recorded/comments-giphy-pics.html");
const goTo = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
const tick = () => new Promise((r) => setTimeout(r, 0));

interface Sent {
  op: string;
  sightings: Sighting[];
  threads: ThreadSighting[];
}

function setUp(stored: Record<string, unknown>, incognito = false) {
  const sent: Sent[] = [];
  const changed: ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[] = [];
  const api = {
    storage: {
      local: { get: async (key: string) => ({ [key]: stored[key] }) },
      onChanged: { addListener: (fn: (typeof changed)[number]) => void changed.push(fn), removeListener: () => undefined },
    },
    runtime: { sendMessage: async (m: unknown) => void sent.push(m as Sent) },
    extension: { inIncognitoContext: incognito },
  };
  const flip = (on: boolean) => {
    for (const fn of changed) fn({ [SEEN_KEY]: { newValue: { on } } }, "local");
  };
  return { api, sent, flip };
}

/** An observer the test drives: happy-dom never says what is on screen. */
function fakeShowing() {
  let callback: IntersectionObserverCallback = () => undefined;
  const watched = new Set<Element>();
  class Fake {
    constructor(cb: IntersectionObserverCallback) {
      callback = cb;
    }
    observe(el: Element) {
      watched.add(el);
    }
    unobserve(el: Element) {
      watched.delete(el);
    }
    disconnect() {
      watched.clear();
    }
  }
  (window as unknown as { IntersectionObserver: unknown }).IntersectionObserver = Fake;
  return {
    watched,
    show: (el: Element, on: boolean) => callback([{ target: el, isIntersecting: on, intersectionRatio: on ? 1 : 0 } as unknown as IntersectionObserverEntry], {} as IntersectionObserver),
  };
}

async function open(stored: Record<string, unknown> = { [SEEN_KEY]: { on: true } }, incognito = false) {
  vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["Date", "setTimeout", "setInterval", "clearTimeout", "clearInterval"] });
  goTo("https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/");
  document.documentElement.innerHTML = readFileSync(FIXTURE, "utf8");
  const showing = fakeShowing();
  const kit = setUp(stored, incognito);
  const unmount = mountSeenWatch(kit.api as never);
  await vi.advanceTimersByTimeAsync(1);
  return { ...kit, showing, unmount, reactions: mapThread(document).reactions };
}

afterEach(() => {
  vi.useRealTimers();
  document.documentElement.innerHTML = "";
});

describe("reading presses", () => {
  const el = (html: string) => {
    const box = document.createElement("div");
    box.innerHTML = html;
    return box.firstElementChild!;
  };
  it("knows Reddit's vote buttons", () => {
    expect(voteIn([el("<button upvote></button>")])).toBe("up");
    expect(voteIn([el('<button aria-label="Downvote"></button>')])).toBe("down");
    expect(voteIn([el("<button>Share</button>")])).toBeUndefined();
  });
  it("knows a press in a reply box, and one that opens more of the thread", () => {
    expect(inComposer([el("<button></button>"), el("<shreddit-composer></shreddit-composer>")])).toBe(true);
    expect(inComposer([el("<shreddit-composer></shreddit-composer>")])).toBe(false);
    expect(opensBranch([el('<faceplate-partial src="/svc/shreddit/more-comments/x"></faceplate-partial>')])).toBe(true);
    expect(opensBranch([el("<button>Share</button>")])).toBe(false);
  });
});

describe("the watch", () => {
  it("does nothing while the switch is off, and nothing at all in a private window", async () => {
    const off = await open({});
    expect(off.showing.watched.size).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(off.sent).toEqual([]);
    off.unmount();
    const hidden = await open({ [SEEN_KEY]: { on: true } }, true);
    expect(hidden.showing.watched.size).toBe(0);
  });

  it("reports a reaction that stayed on screen, with what it answered, and not one scrolled past", async () => {
    const { reactions, showing, sent } = await open();
    expect(reactions.length).toBeGreaterThan(1);
    const [first, second] = reactions;
    showing.show(first!.media.element, true);
    showing.show(second!.media.element, true);
    await vi.advanceTimersByTimeAsync(300);
    showing.show(second!.media.element, false);
    await vi.advanceTimersByTimeAsync(9000);
    const seen = sent.flatMap((m) => m.sightings);
    expect(seen.map((s) => s.key)).toEqual([first!.media.url]);
    expect(seen[0]).toMatchObject({ kind: first!.kind, thread: "reddit:1y6a3t6", source: { site: "reddit", community: "pics" } });
    expect(seen[0]!.onScreenMs).toBeGreaterThanOrEqual(1000);
    expect(seen[0]!.source.permalink).toMatch(/^https:\/\/www\.reddit\.com\//);
    // The thread's own time is reported beside it.
    expect(sent.flatMap((m) => m.threads)[0]).toMatchObject({ thread: "reddit:1y6a3t6" });
  });

  it("takes a press on a GIF that is already playing as opening it, however often its player fires play", async () => {
    const { reactions, sent } = await open();
    const gif = reactions.find((r) => r.kind !== "picture")!;
    const video = document.createElement("video");
    Object.defineProperty(video, "paused", { value: false });
    gif.media.element.append(video);
    gif.media.element.dispatchEvent(new Event("click", { bubbles: true, composed: true }));
    // Reddit's player loops by hand: a "play" at every round.
    video.dispatchEvent(new Event("play"));
    video.dispatchEvent(new Event("play"));
    await vi.advanceTimersByTimeAsync(9000);
    expect(sent.flatMap((m) => m.sightings).find((s) => s.key === gif.media.url)).toMatchObject({ plays: 0, opened: 1, auto: true });
  });

  it("counts a press on a GIF as a play, and a press on a picture as opening it", async () => {
    const { reactions, sent } = await open();
    const gif = reactions.find((r) => r.kind !== "picture")!;
    const picture = reactions.find((r) => r.kind === "picture")!;
    gif.media.element.dispatchEvent(new Event("click", { bubbles: true, composed: true }));
    picture.media.element.dispatchEvent(new Event("click", { bubbles: true, composed: true }));
    await vi.advanceTimersByTimeAsync(9000);
    const seen = sent.flatMap((m) => m.sightings);
    expect(seen.find((s) => s.key === gif.media.url)).toMatchObject({ plays: 1 });
    expect(seen.find((s) => s.key === picture.media.url)).toMatchObject({ opened: 1 });
  });

  it("starts when the switch goes on and stops when it goes off", async () => {
    const { showing, flip, sent, reactions } = await open({});
    flip(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(showing.watched.size).toBe(reactions.length);
    flip(false);
    expect(showing.watched.size).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toEqual([]);
  });
});
