import { describe, expect, it } from "vitest";
import { emptyPool, fitLine, fits, LIMITS, MAX_AGE_MS, observe, parsePool, ranked, reasonWords, score, type SeenItem, SeenSignals, settle, type Sighting } from "./pool";

const DAY = 24 * 3600e3;
const NOW = 1_800_000_000_000;

const sighting = (n: number, over: Partial<Sighting> = {}): Sighting => ({
  key: `i.redd.it/p${n}.gif`,
  source: { site: "reddit", permalink: `https://www.reddit.com/r/test/comments/abc/t/c${n}/`, originalMediaUrl: `https://i.redd.it/p${n}.gif`, nsfw: false, community: "test" },
  context: { replies: [], parentText: "my landlord when I ask about the heating", postTitle: "Pettiest landlord" },
  kind: "gif",
  thread: "reddit:abc",
  onScreenMs: 2000,
  plays: 0,
  opened: 0,
  ...over,
});

const item = (n: number, over: Partial<SeenItem> = {}, signals: Partial<SeenSignals> = {}): SeenItem => {
  const [made] = observe(emptyPool(), [sighting(n)], [], NOW).items;
  return { ...made!, thread: `reddit:t${n}`, ...over, signals: { ...made!.signals, ...signals } };
};

describe("observe", () => {
  it("takes a reaction that stayed on screen, and not a scroll past", () => {
    const pool = observe(emptyPool(), [sighting(1), sighting(2, { onScreenMs: 300 })], [], NOW);
    expect(pool.items.map((i) => i.key)).toEqual(["i.redd.it/p1.gif"]);
  });

  it("takes a short look that ended in a play", () => {
    const pool = observe(emptyPool(), [sighting(1, { onScreenMs: 200, plays: 1 })], [], NOW);
    expect(pool.items).toHaveLength(1);
  });

  it("adds up visits, and keeps the first meeting's time", () => {
    let pool = observe(emptyPool(), [sighting(1, { plays: 1 })], [{ thread: "reddit:abc", ms: 30_000, opened: 1 }], NOW);
    pool = observe(pool, [sighting(1, { plays: 1, upvoted: true })], [{ thread: "reddit:abc", ms: 40_000, opened: 0 }], NOW + DAY);
    expect(pool.items[0]).toMatchObject({ firstAt: NOW, lastAt: NOW + DAY, signals: { onScreenMs: 4000, plays: 2, upvoted: true } });
    expect(pool.threads["reddit:abc"]).toEqual({ ms: 70_000, opened: 1 });
  });

  it("takes a vote back when the person did", () => {
    let pool = observe(emptyPool(), [sighting(1, { upvoted: true })], [], NOW);
    pool = observe(pool, [sighting(1, { upvoted: false })], [], NOW);
    expect(pool.items[0]!.signals.upvoted).toBeUndefined();
  });

  it("cuts long conversations down", () => {
    const pool = observe(emptyPool(), [sighting(1, { context: { replies: ["a", "b", "c", "d", "e"], parentText: "x".repeat(2000) } })], [], NOW);
    expect(pool.items[0]!.context.parentText!.length).toBe(500);
    expect(pool.items[0]!.context.replies).toHaveLength(3);
  });
});

describe("score", () => {
  const worth = (signals: Partial<SeenSignals>, thread?: { ms: number; opened: number; replied?: boolean }, over: Partial<SeenItem> = {}) => score(item(1, over, signals), thread, NOW);

  it("puts what the person acted on above what they never played, and that above what they played once and left", () => {
    const acted = worth({ upvoted: true, plays: 1 }).interest;
    const unplayed = worth({}).interest;
    const left = worth({ plays: 1 }).interest;
    expect(acted).toBeGreaterThan(unplayed);
    expect(unplayed).toBeGreaterThan(left);
  });

  it("lifts an unplayed one from a thread the person stayed in", () => {
    expect(worth({}, { ms: 90_000, opened: 0 }).interest).toBeGreaterThan(worth({}, { ms: 5000, opened: 0 }).interest);
    expect(worth({}, { ms: 90_000, opened: 0 }).reason).toBe("unplayed-engaged");
  });

  it("does not call a picture, or a GIF that plays by itself, unplayed", () => {
    expect(worth({}, undefined, { kind: "picture" }).reason).toBe("new");
    expect(worth({ auto: true }).reason).toBe("new");
    // One that plays by itself was never "played once and left".
    expect(worth({ auto: true, plays: 1 }).interest).toBe(0);
  });

  it("sinks with every time it was offered and passed over, and with age", () => {
    expect(worth({ upvoted: true, passes: 3 }).interest).toBeLessThan(worth({ upvoted: true }).interest);
    const old = score(item(1, { firstAt: NOW - 20 * DAY }, { upvoted: true }), undefined, NOW).interest;
    expect(old).toBeLessThan(worth({ upvoted: true }).interest);
  });

  it("says why in a few words", () => {
    const it1 = item(1, {}, { upvoted: true, plays: 2 });
    expect(reasonWords(score(it1, undefined, NOW).reason, it1)).toBe("you upvoted it");
    const aged = item(2, { firstAt: NOW - 3 * DAY, kind: "picture" });
    expect(reasonWords(score(aged, undefined, NOW).reason, aged)).toBe("from r/test");
  });

  it("orders best first", () => {
    const pool = { items: [item(1, {}, { plays: 1 }), item(2, {}, { upvoted: true }), item(3)], threads: {} };
    expect(ranked(pool, NOW).map((r) => r.item.key)).toEqual(["i.redd.it/p2.gif", "i.redd.it/p3.gif", "i.redd.it/p1.gif"]);
  });
});

describe("settle", () => {
  const limits = { ...LIMITS, cap: 10, perThread: 4 };

  it("lets go of what is too old", () => {
    const { pool, left } = settle({ items: [item(1, { firstAt: NOW - MAX_AGE_MS - 1 }), item(2)], threads: {} }, NOW);
    expect(pool.items.map((i) => i.key)).toEqual(["i.redd.it/p2.gif"]);
    expect(left.map((l) => l.outcome)).toEqual(["expired"]);
  });

  it("never pushes a better older one out for a worse newer one", () => {
    // Ten old ones the person upvoted, then three newcomers nobody acted on.
    const old = Array.from({ length: 10 }, (_, n) => item(n, { firstAt: NOW - 5 * DAY + n }, { upvoted: true }));
    const fresh = Array.from({ length: 3 }, (_, n) => item(100 + n, { firstAt: NOW - 1000 + n }, { plays: 1 }));
    const { pool, left } = settle({ items: [...old, ...fresh], threads: {} }, NOW, limits);
    expect(pool.items).toHaveLength(10);
    // The two newest are in the fresh share (a fifth of ten); the third newcomer competes and loses.
    expect(left).toHaveLength(3);
    expect(left.some((l) => l.item.key === "i.redd.it/p100.gif")).toBe(true);
    // Every old one that left scored no higher than every judged one that stayed.
    const stayed = pool.items.filter((i) => !["i.redd.it/p101.gif", "i.redd.it/p102.gif"].includes(i.key));
    const low = Math.min(...stayed.map((i) => score(i, undefined, NOW).interest));
    for (const l of left) expect(score(l.item, undefined, NOW).interest).toBeLessThanOrEqual(low);
  });

  it("lets a better newcomer take the place of a worse older one once it competes", () => {
    const old = Array.from({ length: 10 }, (_, n) => item(n, { firstAt: NOW - 5 * DAY + n }, { plays: 1 }));
    const better = item(50, { firstAt: NOW - 2 * DAY }, { upvoted: true });
    const newest = [item(100, { firstAt: NOW - 2 }), item(101, { firstAt: NOW - 1 })];
    const { pool, left } = settle({ items: [...old, better, ...newest], threads: {} }, NOW, limits);
    expect(pool.items.some((i) => i.key === better.key)).toBe(true);
    expect(left).toHaveLength(3);
    expect(left.every((l) => l.outcome === "pushed-out" && l.item.signals.plays === 1)).toBe(true);
  });

  it("keeps one thread from filling the pool", () => {
    const same = Array.from({ length: 6 }, (_, n) => item(n, { thread: "reddit:one" }, n < 2 ? { upvoted: true } : { plays: 1 }));
    const { pool } = settle({ items: same, threads: { "reddit:one": { ms: 1, opened: 0 }, "reddit:gone": { ms: 1, opened: 0 } } }, NOW, limits);
    expect(pool.items).toHaveLength(4);
    expect(pool.items.filter((i) => i.signals.upvoted)).toHaveLength(2);
    // A thread with nothing left in the pool is forgotten.
    expect(Object.keys(pool.threads)).toEqual(["reddit:one"]);
  });
});

describe("search", () => {
  it("finds a pooled reaction by the words around it, accents or not", () => {
    const one = item(1, { context: { replies: [], parentText: "Ceaușescu la balcon", postTitle: "Istorie" } });
    expect(fits(one, "ceausescu balcon")).toBe(true);
    expect(fits(one, "ceausescu pisica")).toBe(false);
    expect(fitLine(one, "balcon")).toBe("in reply to “Ceaușescu la balcon”");
  });
});

describe("parsePool", () => {
  it("drops what it cannot read and keeps the rest", () => {
    const good = item(1);
    expect(parsePool({ items: [good, { key: 5 }], threads: 7 }).items).toEqual([good]);
    expect(parsePool(undefined)).toEqual(emptyPool());
  });
});
