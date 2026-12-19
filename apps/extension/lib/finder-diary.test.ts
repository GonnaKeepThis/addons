import { describe, expect, it } from "vitest";
import { FINDER_PORT, finderClose, type FinderTally, tallySearch, watchFinders } from "./finder-diary";

const EXT = "chrome-extension://abc/";
const OPENED = Date.parse("2026-12-03T10:00:00.000Z");

function fakePort(name: string, sender: { url?: string; tab?: unknown }) {
  const onMessage: Array<(m: unknown) => void> = [];
  const onDisconnect: Array<() => void> = [];
  return {
    port: { name, sender, onMessage: { addListener: (f: (m: unknown) => void) => onMessage.push(f) }, onDisconnect: { addListener: (f: () => void) => onDisconnect.push(f) } },
    send: (m: unknown) => onMessage.forEach((f) => f(m)),
    drop: () => onDisconnect.forEach((f) => f()),
  };
}

function setup() {
  const listeners: Array<(p: unknown) => void> = [];
  const entries: Array<Record<string, unknown>> = [];
  watchFinders({ addListener: (f) => listeners.push(f as never) }, EXT, async (e) => void entries.push(e as never), () => new Date(OPENED + 12_000));
  const connect = (name: string, sender: { url?: string; tab?: unknown }) => {
    const p = fakePort(name, sender);
    listeners.forEach((f) => f(p.port));
    return p;
  };
  return { connect, entries };
}

const tally = (over: Partial<FinderTally> = {}): FinderTally => ({ surface: "popup", openedAt: OPENED, searches: 0, typed: false, words: 0, picks: 0, ...over });

describe("popup and sidebar in the diary", () => {
  it("writes an open when one connects and a close with its tally when the port drops", () => {
    const { connect, entries } = setup();
    const p = connect(FINDER_PORT, { url: `${EXT}popup.html` });
    p.send(tally({ host: "www.reddit.com" }));
    p.send({ ...tally({ host: "www.reddit.com", searches: 2, typed: true, words: 1, picks: 1 }), resumed: true });
    p.drop();
    expect(entries).toEqual([
      { kind: "finder", surface: "popup", phase: "open", host: "reddit.com" },
      { kind: "finder", surface: "popup", phase: "close", host: "reddit.com", ms: 12_000, searches: 2, typed: true, words: 1, picks: 1 },
    ]);
  });

  it("after the worker restarts, a resumed session writes no second open", () => {
    const { connect, entries } = setup();
    const p = connect(FINDER_PORT, { url: `${EXT}sidepanel.html` });
    p.send({ ...tally({ surface: "sidebar", picks: 3 }), resumed: true });
    p.drop();
    expect(entries.map((e) => e.phase)).toEqual(["close"]);
    expect(entries[0]).toMatchObject({ surface: "sidebar", picks: 3 });
  });

  it("listens only to the extension's own pages, and ignores other ports and junk", () => {
    const { connect, entries } = setup();
    connect(FINDER_PORT, { url: "https://evil.example/", tab: { id: 1 } }).send(tally());
    connect("something-else", { url: `${EXT}popup.html` }).send(tally());
    const p = connect(FINDER_PORT, { url: `${EXT}popup.html` });
    p.send({ surface: "popup", text: "the words" });
    p.drop();
    expect(entries).toEqual([]);
  });

  it("counts typed searches and their words, never the words themselves", () => {
    const t = tallySearch(tallySearch(tally(), ""), "this is fine");
    expect(t).toMatchObject({ searches: 1, typed: true, words: 3 });
    expect(JSON.stringify(finderClose(t, new Date(OPENED)))).not.toContain("fine");
  });
});
