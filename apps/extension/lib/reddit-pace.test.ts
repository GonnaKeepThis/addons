import { describe, expect, it } from "vitest";
import { pacedRedditFetch, REDDIT_HEARD_MESSAGE, REDDIT_TURN_MESSAGE } from "./reddit-pace-page";
import { BACKGROUND_GAP_MS, isRedditRead, REDDIT_GAP_MS, REFUSALS_IN_A_ROW, RedditPacer, type RedditPauses, RedditPaused, REFUSED_PAUSE_MS, retryAfterMs, SLOW_DOWN_MS } from "./reddit-pace";

function setup(answers: Record<string, number | { status: number; retryAfter?: string }> = {}) {
  let clock = 1_000_000;
  const calls: { url: string; at: number }[] = [];
  let stored: RedditPauses | undefined;
  const pacer = new RedditPacer({
    now: () => clock,
    sleep: async (ms) => {
      clock += Math.max(0, ms);
    },
    fetch: async (input) => {
      const url = String(input);
      calls.push({ url, at: clock });
      const a = answers[url] ?? 200;
      const { status, retryAfter } = typeof a === "number" ? { status: a, retryAfter: undefined } : a;
      return new Response(null, { status, headers: retryAfter ? { "retry-after": retryAfter } : {} });
    },
    load: async () => stored,
    save: async (p) => {
      stored = p;
    },
  });
  return { pacer, calls, stored: () => stored, tick: (ms: number) => (clock += ms), now: () => clock };
}

const thread = (n: number) => `https://www.reddit.com/r/a/comments/${n}/x.json`;

describe("one pace for Reddit", () => {
  it("knows which addresses are reads of reddit.com", () => {
    expect(isRedditRead("https://www.reddit.com/r/a.json")).toBe(true);
    expect(isRedditRead("https://old.reddit.com/r/a.json")).toBe(true);
    expect(isRedditRead("https://i.redd.it/a.gif")).toBe(false);
    expect(isRedditRead("https://notreddit.com/a")).toBe(false);
    expect(isRedditRead("https://media.giphy.com/a.gif")).toBe(false);
  });

  it("reads one at a time, a gap apart, however many ask at once", async () => {
    const t = setup();
    await Promise.all([1, 2, 3].map((n) => t.pacer.background(thread(n))));
    expect(t.calls.map((c) => c.url)).toEqual([thread(1), thread(2), thread(3)]);
    expect(t.calls[1]!.at - t.calls[0]!.at).toBeGreaterThanOrEqual(REDDIT_GAP_MS);
    expect(t.calls[2]!.at - t.calls[1]!.at).toBeGreaterThanOrEqual(REDDIT_GAP_MS);
  });

  it("lets other hosts through without waiting", async () => {
    const t = setup();
    await t.pacer.background(thread(1));
    const at = t.now();
    await t.pacer.background("https://i.redd.it/a.gif");
    expect(t.now()).toBe(at);
  });

  it("stops every background read after a 429, for the time Reddit names", async () => {
    const t = setup({ [thread(1)]: { status: 429, retryAfter: "120" } });
    expect((await t.pacer.background(thread(1))).status).toBe(429);
    await expect(t.pacer.background(thread(2))).rejects.toBeInstanceOf(RedditPaused);
    expect(t.calls).toHaveLength(1);
    expect(t.stored()).toMatchObject({ slow: { why: "slow-down" } });
    t.tick(121_000);
    expect((await t.pacer.background(thread(2))).status).toBe(200);
  });

  it("makes what the person asked for wait out a slow-down instead of failing", async () => {
    const t = setup({ [thread(1)]: 429 });
    await t.pacer.background(thread(1));
    const at = t.now();
    expect((await t.pacer.asked(thread(2))).status).toBe(200);
    expect(t.calls[1]!.at - at).toBeGreaterThanOrEqual(SLOW_DOWN_MS - REDDIT_GAP_MS);
  });

  it("reads on after one refusal, and stops the background batch after a few in a row", async () => {
    const t = setup({ [thread(1)]: 403, [thread(2)]: 403, [thread(3)]: 403, [thread(4)]: 403 });
    await t.pacer.background(thread(1));
    expect(await t.pacer.paused()).toBeUndefined();
    // An answer in between starts the count again.
    await t.pacer.background(thread(9));
    for (let n = 2; n < 2 + REFUSALS_IN_A_ROW; n++) await t.pacer.background(thread(n));
    await expect(t.pacer.background(thread(7))).rejects.toBeInstanceOf(RedditPaused);
    expect((await t.pacer.asked(thread(8))).status).toBe(200);
    t.tick(REFUSED_PAUSE_MS);
    expect((await t.pacer.background(thread(7))).status).toBe(200);
  });

  it("refusals the person met do not stop the background reads", async () => {
    const t = setup({ [thread(1)]: 403 });
    for (let i = 0; i < REFUSALS_IN_A_ROW; i++) await t.pacer.asked(thread(1));
    expect(await t.pacer.paused()).toBeUndefined();
  });

  it("keeps the pause across a restart of the worker", async () => {
    const t = setup({ [thread(1)]: 429 });
    await t.pacer.background(thread(1));
    const again = new RedditPacer({ now: t.now, fetch: async () => new Response(null), load: async () => t.stored(), save: async () => undefined });
    await expect(again.background(thread(2))).rejects.toBeInstanceOf(RedditPaused);
  });

  it("a short slow-down does not cut a refusal pause short", async () => {
    const answers: Record<string, number> = { [thread(1)]: 403, [thread(2)]: 403, [thread(3)]: 403, [thread(4)]: 429 };
    const t = setup(answers);
    for (let n = 1; n <= REFUSALS_IN_A_ROW; n++) await t.pacer.background(thread(n));
    await t.pacer.asked(thread(4));
    expect((await t.pacer.paused())?.why).toBe("slow-down");
    t.tick(SLOW_DOWN_MS + 1);
    expect((await t.pacer.paused())?.why).toBe("refused");
    await expect(t.pacer.background(thread(5))).rejects.toBeInstanceOf(RedditPaused);
  });

  it("reads a pause an older build stored", async () => {
    const t = setup();
    const again = new RedditPacer({ now: t.now, fetch: async () => new Response(null), load: async () => ({ until: t.now() + 1000, why: "refused" }), save: async () => undefined });
    expect((await again.refused())?.why).toBe("refused");
    expect((await again.asked(thread(1))).status).toBe(200);
  });

  it("gives every read a time limit, so one hung answer does not hold the line", async () => {
    let seen: AbortSignal | undefined;
    const pacer = new RedditPacer({ fetch: async (_i, init) => ((seen = init?.signal ?? undefined), new Response(null)), load: async () => undefined, save: async () => undefined, gapMs: 0 });
    await pacer.background(thread(1));
    expect(seen).toBeInstanceOf(AbortSignal);
    expect(seen!.aborted).toBe(false);
  });

  it("reads retry-after as seconds or a date, with a minute when it is missing or odd", () => {
    expect(retryAfterMs("30", 0)).toBe(30_000);
    expect(retryAfterMs(null, 0)).toBe(SLOW_DOWN_MS);
    expect(retryAfterMs("soon", 0)).toBe(SLOW_DOWN_MS);
    expect(retryAfterMs(new Date(90_000).toUTCString(), 0)).toBe(90_000);
    expect(retryAfterMs("999999", 0)).toBe(60 * 60_000);
  });
});

describe("Reddit's own allowance and reads made elsewhere", () => {
  const headed = (status: number, headers: Record<string, string>) => async () => new Response(null, { status, headers });

  function pacerWith(fetchFn: typeof fetch) {
    let clock = 1_000_000;
    const pacer = new RedditPacer({ now: () => clock, sleep: async (ms) => void (clock += Math.max(0, ms)), fetch: fetchFn, load: async () => undefined, save: async () => undefined });
    return { pacer, tick: (ms: number) => (clock += ms), now: () => clock };
  }

  it("keeps the last reads of Reddit's window for the person", async () => {
    const t = pacerWith(headed(200, { "x-ratelimit-remaining": "5", "x-ratelimit-reset": "120" }));
    await t.pacer.background(thread(1));
    await expect(t.pacer.background(thread(2))).rejects.toBeInstanceOf(RedditPaused);
    expect((await t.pacer.paused())?.why).toBe("spare");
    expect((await t.pacer.asked(thread(3))).status).toBe(200);
    t.tick(125_000);
    expect(await t.pacer.paused()).toBeUndefined();
  });

  it("stops every read when the window is spent, until it renews", async () => {
    const t = pacerWith(headed(200, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "90" }));
    await t.pacer.background(thread(1));
    expect((await t.pacer.paused())?.why).toBe("slow-down");
  });

  it("spaces background reads wider than the person's", async () => {
    const at: number[] = [];
    const t = pacerWith(async () => (at.push(0), new Response(null)));
    await t.pacer.background(thread(1));
    const first = t.now();
    await t.pacer.background(thread(2));
    expect(t.now() - first).toBeGreaterThanOrEqual(BACKGROUND_GAP_MS);
  });

  it("gives a Reddit tab its turn, and a 429 it met stops the background reads", async () => {
    const t = pacerWith(headed(200, {}));
    expect(await t.pacer.turn()).toEqual({ go: true });
    await t.pacer.heard({ status: 429, headers: { "retry-after": "600" } });
    await expect(t.pacer.background(thread(1))).rejects.toBeInstanceOf(RedditPaused);
    // A click does not wait ten minutes: it is told, and keeps what the page shows.
    expect(await t.pacer.turn()).toMatchObject({ go: false });
  });
});

describe("paced fetch outside the worker", () => {
  it("asks for a turn, reads, and reports what Reddit said; other hosts go straight", async () => {
    const sent: unknown[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response("{}", { status: 200, headers: { "x-ratelimit-remaining": "50", "x-ratelimit-reset": "300" } })) as typeof fetch;
    try {
      const paced = pacedRedditFetch({ sendMessage: async (m) => (sent.push(m), (m as { type: string }).type === REDDIT_TURN_MESSAGE ? { go: true } : undefined) });
      expect((await paced("https://www.reddit.com/r/a/comments/1/x.json")).status).toBe(200);
      expect(sent).toEqual([{ type: REDDIT_TURN_MESSAGE }, { type: REDDIT_HEARD_MESSAGE, status: 200, headers: { "x-ratelimit-remaining": "50", "x-ratelimit-reset": "300" } }]);
      sent.length = 0;
      await paced("https://i.redd.it/a.gif");
      expect(sent).toEqual([]);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("does not read while Reddit asked everyone to wait", async () => {
    let read = false;
    const real = globalThis.fetch;
    globalThis.fetch = (async () => ((read = true), new Response(null))) as typeof fetch;
    try {
      const paced = pacedRedditFetch({ sendMessage: async () => ({ go: false, until: Date.now() + 60_000 }) });
      expect((await paced("https://www.reddit.com/r/a/comments/1/x.json")).status).toBe(429);
      expect(read).toBe(false);
    } finally {
      globalThis.fetch = real;
    }
  });
});
