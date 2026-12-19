// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountThreadMap, previewOf, reactionFacts, reactionLine, stepTarget } from "./thread-map";
import { mapSummary, parseThreadMap, THREAD_MAP_KEY, THREAD_MAP_STATUS } from "./thread-map-settings";

const FIXTURE = join(import.meta.dirname, "../../../packages/adapter-reddit/fixtures/recorded/comments-giphy-pics.html");

function fakeApi(stored: Record<string, unknown> = {}) {
  const changed: ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[] = [];
  const asked: ((message: unknown) => Promise<unknown> | undefined)[] = [];
  return {
    api: {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: stored[key] }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(stored, items);
            for (const fn of changed) fn(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }])), "local");
          },
        },
        onChanged: { addListener: (fn: (typeof changed)[number]) => void changed.push(fn), removeListener: () => undefined },
      },
      runtime: {
        sendMessage: async () => ({}),
        onMessage: { addListener: (fn: (typeof asked)[number]) => void asked.push(fn), removeListener: () => undefined },
      },
    },
    ask: (message: unknown) => asked.map((fn) => fn(message)).find(Boolean),
    stored,
  };
}

const rail = () => document.querySelector("gonnakeepthis-map")?.shadowRoot?.querySelector<HTMLElement>(".rail");
const goTo = (url: string) => (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("words", () => {
  it("always says so far, and what the thread still hides", () => {
    expect(mapSummary({ reactions: 0, loaded: 10, closed: 0 })).toBe("No reactions so far");
    expect(mapSummary({ reactions: 1, loaded: 100, total: 447, closed: 1 })).toBe("1 reaction so far · 100 of 447 comments are in the page · 1 branch is still closed");
    expect(mapSummary({ reactions: 7, loaded: 36, total: 36, closed: 43 })).toBe("7 reactions so far · 43 branches are still closed");
  });
  it("leads with who said what it answered", () => {
    expect(reactionLine({ setup: "Mine sent me a video on layering.", setupAuthor: "kettlelogic" })).toBe("kettlelogic: Mine sent me a video on layering.");
    expect(reactionLine({ setup: "x".repeat(300) }).length).toBe(140);
    expect(reactionFacts({ kind: "gif", author: "ptarmigan", score: 512 })).toBe("GIF · ptarmigan · 512");
  });
  it("is off unless switched on", () => {
    expect(parseThreadMap(undefined).shown).toBe(false);
    expect(parseThreadMap({ shown: true }).shown).toBe(true);
  });
});

describe("what a card shows", () => {
  const media = (html: string) => {
    document.body.innerHTML = html;
    return { media: { element: document.body.firstElementChild!, url: "https://i.redd.it/x.gif" } };
  };
  it("a picture's own address, a GIF player's clip, and nothing for a video that streams in pieces", () => {
    expect(previewOf(media('<img src="https://preview.redd.it/a.jpg">'))).toEqual({ still: "https://preview.redd.it/a.jpg" });
    expect(previewOf(media('<shreddit-player src="https://external-preview.redd.it/a.gif?format=mp4"></shreddit-player>'))).toEqual({ clip: "https://external-preview.redd.it/a.gif?format=mp4" });
    expect(previewOf(media('<shreddit-player poster="https://preview.redd.it/p.jpg" src="https://v.redd.it/x/HLSPlaylist.m3u8"></shreddit-player>'))).toEqual({ still: "https://preview.redd.it/p.jpg" });
    expect(previewOf(media('<shreddit-player src="https://v.redd.it/x/HLSPlaylist.m3u8"></shreddit-player>'))).toEqual({});
  });
});

describe("stepping", () => {
  it("goes on from the one just visited while it is on screen, even when it could not be centred", () => {
    expect(stepTarget([-900, 300, 340], 1, 1, true)).toBe(2);
    expect(stepTarget([-900, 300, 340], -1, 1, true)).toBe(0);
    expect(stepTarget([-900, 300, 340], 1, 2, true)).toBeUndefined();
  });
  it("starts from where the reader scrolled to otherwise", () => {
    expect(stepTarget([-900, -20, 400, 2000], 1, 0, false)).toBe(2);
    expect(stepTarget([-900, -20, 400, 2000], -1, undefined, false)).toBe(1);
    expect(stepTarget([50, 400], -1, undefined, false)).toBeUndefined();
  });
});

describe("the rail on a thread", () => {
  afterEach(() => {
    document.querySelector("gonnakeepthis-map")?.remove();
    vi.unstubAllGlobals();
  });
  const thread = () => {
    document.body.innerHTML = readFileSync(FIXTURE, "utf8");
    goTo("https://www.reddit.com/r/pics/comments/1y6a3t6/i_was_in_charge_of_decorating_the_pie/");
  };

  it("draws nothing until asked, then one tick per reaction, and goes away when switched off", async () => {
    thread();
    const { api } = fakeApi();
    const unmount = mountThreadMap(api);
    await settle();
    expect(document.querySelector("gonnakeepthis-map")).toBeNull();
    await api.storage.local.set({ [THREAD_MAP_KEY]: { shown: true } });
    expect(rail()!.querySelectorAll(".tick").length).toBe(3);
    expect(rail()!.querySelector(".count")!.textContent).toBe("3");
    expect(rail()!.querySelector(".tick")!.getAttribute("aria-label")).toMatch(/^GIF · user2 · \d+, answering /);
    await api.storage.local.set({ [THREAD_MAP_KEY]: { shown: false } });
    expect(document.querySelector("gonnakeepthis-map")).toBeNull();
    unmount();
  });

  it("answers the popup whether or not the rail is shown, and stays quiet off a thread", async () => {
    thread();
    const { api, ask } = fakeApi();
    const unmount = mountThreadMap(api);
    await settle();
    expect(await ask({ type: THREAD_MAP_STATUS })).toMatchObject({ thread: true, shown: false, reactions: 3 });
    goTo("https://www.reddit.com/r/pics/");
    expect(await ask({ type: THREAD_MAP_STATUS })).toMatchObject({ thread: false });
    unmount();
  });

  it("a click on a tick takes the page to that reaction", async () => {
    thread();
    const { api } = fakeApi({ [THREAD_MAP_KEY]: { shown: true } });
    const unmount = mountThreadMap(api);
    await settle();
    const seen: Element[] = [];
    Element.prototype.scrollIntoView = function () {
      seen.push(this);
    };
    rail()!.querySelectorAll<HTMLElement>(".tick")[1]!.click();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.closest("shreddit-comment")?.getAttribute("author")).toBe("user3");
    expect(rail()!.querySelectorAll(".tick")[1]!.hasAttribute("data-here")).toBe(true);
    unmount();
  });
});
