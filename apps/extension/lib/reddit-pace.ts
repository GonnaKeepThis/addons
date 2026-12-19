import { platform } from "./platform";
import { isRedditRead } from "./reddit-pace-page";

export { isRedditRead };

/**
 * One pace for every read the add-on makes of reddit.com: the background
 * passes (better originals, the thread read again before tagging, the hourly
 * look for new saves) and the saved-posts import the person started. All of
 * them wait their turn in one line, a few seconds apart, so the add-on never
 * reads Reddit faster than someone clicking through it.
 *
 * When Reddit asks to slow down (429) everything stops until the time it
 * names (a minute when it names none). When Reddit refuses three reads in a
 * row (403: signed out, where every read is refused) the background passes
 * stop for a while rather than run the batch into it. One refusal alone is
 * one thread (removed, or a community closed to this account): the next
 * thread is read as usual. Something the person asked for is never stopped by a refusal, only by
 * a slow-down, and then it waits instead of failing.
 *
 * The pause is kept in storage, so a worker that restarts (every few minutes
 * in Chrome) does not start a fresh burst.
 *
 * Only the background passes and the saved-posts import go through here.
 * Pressing Keep on a Reddit page and the maker opening a Reddit link read
 * directly: one read, started by a person, a click apart. Files from Reddit's
 * media hosts (i.redd.it, v.redd.it) are plain downloads.
 *
 * A read that hangs gives up after READ_TIMEOUT_MS, so one stuck answer never
 * holds the whole line.
 */

export const REDDIT_PAUSE_KEY = "gonnakeepthis:reddit-pause";
/** Between the starts of two reads of reddit.com, the first of them one a person asked for. */
export const REDDIT_GAP_MS = 3000;
/** Before a read a person's click made (Keep on a Reddit tab): clicks are paced by hand already. */
export const CLICK_GAP_MS = 1000;
/** Between a background read and the read before it: ten a minute at most. */
export const BACKGROUND_GAP_MS = 6000;
/**
 * Reads of Reddit's own allowance (x-ratelimit-remaining) kept for the person:
 * below it, background reads stop until the allowance renews.
 */
export const SPARE_READS = 20;
/** How long background reads stop after REFUSALS_IN_A_ROW refusals (403). */
export const REFUSED_PAUSE_MS = 30 * 60_000;
/** Refusals in a row that mean every read would be refused (signed out). */
export const REFUSALS_IN_A_ROW = 3;
/** A slow-down that names no time. Reddit's own page says "wait a few minutes". */
export const SLOW_DOWN_MS = 10 * 60_000;
/** A read of reddit.com that has not answered by then gives up. */
export const READ_TIMEOUT_MS = 30_000;
/** The longest wait taken from Reddit's retry-after. */
const LONGEST_SLOW_DOWN_MS = 60 * 60_000;

export interface RedditPause {
  /** Until when (ms since 1970). */
  until: number;
  /**
   * "slow-down": Reddit answered 429 or its allowance is spent, every read waits.
   * "refused": 403 again and again, only background reads stop.
   * "spare": Reddit's allowance runs low, only background reads stop, the rest is kept for the person.
   */
  why: "slow-down" | "refused" | "spare";
}

/** A background read that was not made because Reddit asked for a pause. */
export class RedditPaused extends Error {
  constructor(readonly pause: RedditPause) {
    super(pause.why === "refused" ? "Reddit refused to answer; trying again later" : "Reddit asked to slow down; trying again later");
    this.name = "RedditPaused";
  }
}

/** Both kinds of pause, each with its own end: a short slow-down never cuts a long refusal short. */
export interface RedditPauses {
  slow?: RedditPause;
  refused?: RedditPause;
  spare?: RedditPause;
}

const KIND = { "slow-down": "slow", refused: "refused", spare: "spare" } as const;

export interface PacerDeps {
  fetch: typeof fetch;
  load: () => Promise<RedditPauses | RedditPause | undefined>;
  save: (pauses: RedditPauses | undefined) => Promise<void>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  gapMs?: number;
}

const plainSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted || ms <= 0) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

/** Reddit's retry-after: seconds, or an HTTP date. */
export function retryAfterMs(value: string | null, now: number): number {
  if (!value) return SLOW_DOWN_MS;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, LONGEST_SLOW_DOWN_MS) : SLOW_DOWN_MS;
}

export class RedditPacer {
  private line: Promise<unknown> = Promise.resolve();
  private lastStart = 0;
  private known: RedditPauses | null = null;
  /** Background refusals since the last read that got an answer. */
  private refusals = 0;

  constructor(private readonly deps: PacerDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private async pauses(): Promise<RedditPauses> {
    if (this.known === null) {
      const stored = await this.deps.load().catch(() => undefined);
      // Stored by an older build as one pause.
      this.known = stored && "why" in stored ? { [KIND[stored.why]]: stored } : { ...stored };
    }
    const now = this.now();
    for (const kind of ["slow", "refused", "spare"] as const) if ((this.known[kind]?.until ?? 0) <= now) delete this.known[kind];
    return this.known;
  }

  /** The pause in force now, if any: a slow-down first (it stops every read), then a refusal, then a low allowance. */
  async paused(): Promise<RedditPause | undefined> {
    const { slow, refused, spare } = await this.pauses();
    return slow ?? refused ?? spare;
  }

  /** The refusal pause in force now, if any, even while a slow-down is also in force. */
  async refused(): Promise<RedditPause | undefined> {
    return (await this.pauses()).refused;
  }

  private async pause(pause: RedditPause): Promise<void> {
    const pauses = await this.pauses();
    const kind = KIND[pause.why];
    // A longer pause of the same kind already in force stands.
    if ((pauses[kind]?.until ?? 0) >= pause.until) return;
    pauses[kind] = pause;
    await this.deps.save({ ...pauses }).catch(() => undefined);
  }

  /**
   * For reads nobody is waiting for: refused at once (RedditPaused) while a
   * pause is in force, and a 403 or 429 starts one.
   */
  readonly background: typeof fetch = (input, init) => this.read(input, init, false);

  /**
   * For reads the person asked for: they wait out a slow-down (in the line,
   * so nothing else slips past), and a 403 only stops background reads.
   */
  readonly asked: typeof fetch = (input, init) => this.read(input, init, true);

  private read(input: RequestInfo | URL, init: RequestInit | undefined, asked: boolean): Promise<Response> {
    if (!isRedditRead(input)) return this.deps.fetch(input, init);
    const turn = this.line.then(() => this.take(input, init, asked));
    this.line = turn.catch(() => undefined);
    return turn;
  }

  private async take(input: RequestInfo | URL, init: RequestInit | undefined, asked: boolean): Promise<Response> {
    const signal = init?.signal ?? undefined;
    await this.wait(asked, signal);
    const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
    const response = await this.deps.fetch(input, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    await this.answered(response, asked);
    return response;
  }

  /** Waits for this read's turn (the pause, then the gap) and marks its start. */
  private async wait(asked: boolean, signal?: AbortSignal, gapMs?: number): Promise<void> {
    const sleep = this.deps.sleep ?? plainSleep;
    const pause = asked ? (await this.pauses()).slow : await this.paused();
    if (pause) {
      if (!asked) throw new RedditPaused(pause);
      await sleep(pause.until - this.now(), signal);
    }
    const wait = this.lastStart + (this.deps.gapMs ?? gapMs ?? (asked ? REDDIT_GAP_MS : BACKGROUND_GAP_MS)) - this.now();
    if (wait > 0) await sleep(wait, signal);
    if (signal?.aborted) throw new DOMException("stopped", "AbortError");
    this.lastStart = this.now();
  }

  /** What an answer says about the reads after it: Reddit's slow-down, its refusals, its allowance. */
  private async answered(response: { status: number; ok: boolean; headers: Headers }, asked: boolean): Promise<void> {
    const now = this.now();
    if (response.status === 429) await this.pause({ until: now + retryAfterMs(response.headers.get("retry-after"), now), why: "slow-down" });
    else if (response.status === 403 && !asked) {
      if (++this.refusals >= REFUSALS_IN_A_ROW) {
        this.refusals = 0;
        await this.pause({ until: now + REFUSED_PAUSE_MS, why: "refused" });
      }
    } else if (response.ok) this.refusals = 0;
    // Reddit says how many reads are left in its window and when it renews.
    const left = Number(response.headers.get("x-ratelimit-remaining") ?? NaN);
    const reset = Number(response.headers.get("x-ratelimit-reset") ?? NaN);
    if (Number.isFinite(left) && Number.isFinite(reset) && reset > 0) {
      const until = now + Math.min(reset * 1000, LONGEST_SLOW_DOWN_MS);
      if (left < 1) await this.pause({ until, why: "slow-down" });
      else if (left < SPARE_READS) await this.pause({ until, why: "spare" });
    }
  }

  /**
   * A read made elsewhere (a Reddit tab's Keep, the maker page) taking its
   * place in the line: waits for its turn, or says how long Reddit asked
   * everyone to wait when that is longer than a person should wait for a click.
   */
  async turn(longestWaitMs = REDDIT_GAP_MS): Promise<{ go: true } | { go: false; until: number }> {
    const slow = (await this.pauses()).slow;
    if (slow && slow.until - this.now() > longestWaitMs) return { go: false, until: slow.until };
    const turn = this.line.then(() => this.wait(true, undefined, CLICK_GAP_MS));
    this.line = turn.catch(() => undefined);
    await turn;
    return { go: true };
  }

  /** The answer to a read made elsewhere, with what its headers say. */
  async heard(answer: { status: number; headers: Record<string, string> }): Promise<void> {
    await this.answered({ status: answer.status, ok: answer.status >= 200 && answer.status < 300, headers: new Headers(answer.headers) }, true);
  }
}

let here: RedditPacer | undefined;
/** The one pacer of this worker. */
export function redditPacer(): RedditPacer {
  here ??= new RedditPacer({
    // Called on its own: a fetch called as a method throws "Illegal invocation" in a worker.
    fetch: (input, init) => fetch(input, init),
    load: async () => (await platform().storage.get(REDDIT_PAUSE_KEY))[REDDIT_PAUSE_KEY] as RedditPauses | RedditPause | undefined,
    save: (pauses) => (pauses ? platform().storage.set({ [REDDIT_PAUSE_KEY]: pauses }) : platform().storage.remove(REDDIT_PAUSE_KEY)),
    // Long waits in short steps with a browser call between, so the worker is not put to sleep halfway.
    sleep: async (ms, signal) => {
      for (let left = ms; left > 0 && !signal?.aborted; left -= 10_000) {
        await plainSleep(Math.min(left, 10_000), signal);
        await browser.runtime.getPlatformInfo().catch(() => undefined);
      }
    },
  });
  return here;
}
