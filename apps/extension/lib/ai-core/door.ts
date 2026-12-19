import { DEFAULT_READS } from "@gonnakeepthis/ai";
import { scrubContext } from "@gonnakeepthis/ai/scrub";
import type { Capture } from "@gonnakeepthis/core";
import type { Facts } from "./facts";
import { extraAi } from "../extra-ai";
import { BULK, type JobId, JOBS } from "./jobs";
import type { Entry } from "./ledger";
import { judge, type NotRead } from "./reads";
import { resolve, type NoWay, type Way } from "./resolve";

/**
 * The one door to a model. A screen names the job and hands over the input;
 * the door decides the way, keeps the rules (nothing new leaves unasked, a
 * keep the person holds back never leaves by itself, other people's words
 * are scrubbed, a paid connection never works through a pile unasked, no
 * call runs forever) and notes what happened.
 * No caller reaches a provider or a model of ours any other way; the only
 * exceptions are the checks of a connection in settings, which send a
 * built-in sample and nothing the person kept (one-door.test.ts lists them).
 */

/** There is no way to do the job on this device now. */
export class NoWayError extends Error {
  constructor(
    readonly job: JobId,
    readonly why: NoWay,
  ) {
    super(`no way to do ${job} here: ${why}`);
  }
}

/** A paid connection was about to work on many things: show the estimate, then run again with `agreedToMany`. */
export class EstimateFirst extends Error {
  constructor(
    readonly job: JobId,
    readonly way: Way,
    readonly many: number,
  ) {
    super(`${job}: ${many} at once needs a yes first`);
  }
}

/**
 * The job is about a keep that may not leave this device for it: the person
 * marked it not for AI, or no place it was kept from is switched on for
 * reading. Nothing was sent.
 */
export class HeldBack extends Error {
  constructor(
    readonly job: JobId,
    readonly why: NotRead,
  ) {
    super(`${job}: this keep is not sent (${why})`);
  }
}

/** Thrown by an engine that cannot take this input (a language it does not know): the door tries the next way. */
export class CannotTake extends Error {}

export interface Call<I> {
  input: I;
  way: Way;
  signal: AbortSignal;
}

/** How each engine does a job: by local engine name, by connection id, or "yours" for any connection. */
export type Engines<I, O> = Partial<Record<string, (call: Call<I>) => Promise<O>>>;

export interface DoorDeps {
  facts: () => Facts | Promise<Facts>;
  /** The sources switched on for reading (the AI settings). Absent: only what is read from the start. */
  reads?: () => readonly string[] | Promise<readonly string[]>;
  note?: (e: Entry) => void | Promise<void>;
  now?: () => number;
}

export interface RunOptions<I> {
  /** How many things this run is part of (a backlog). */
  many?: number;
  /** The person saw the estimate for `many` and said yes. */
  agreedToMany?: boolean;
  /** The input with other people's words passed through `scrub`; called only for jobs that send them out. */
  scrubbed?: (input: I, scrub: (text: string | undefined) => string) => I;
  /** About what one call costs on a paid connection, for the ledger. */
  usd?: (way: Way) => number | undefined;
  /**
   * The keeps the input is about. Every caller whose input comes from a keep
   * names it here; the door then never lets a way that leaves this device
   * take a job that runs by itself (one the person did not press for) on a
   * keep that is held back.
   */
  keeps?: readonly Capture[];
  /** The person pressed for exactly these keeps: the press is the yes for a source that is off. Never for their own mark. */
  asked?: boolean;
}

export interface Ran<O> {
  output: O;
  way: Way;
}

const paid = (w: Way) => w.on === "yours" && !w.stays;

export function door(deps: DoorDeps) {
  const now = deps.now ?? (() => performance.now());
  return async function run<I, O>(job: JobId, engines: Engines<I, O>, input: I, opts: RunOptions<I> = {}): Promise<Ran<O>> {
    const spec = JOBS[job];
    const found = resolve(job, await deps.facts());
    if (!found.way) throw new NoWayError(job, found.none ?? "device-cannot");
    const ways = [found.way, ...found.then];
    // A job done on a press beside a line saying what leaves ("click") has its yes in the press, mark or no mark.
    const held = opts.keeps?.length && spec.asks !== "click" ? await heldBack(opts.keeps, deps, !!opts.asked) : undefined;
    // The extras' connection never takes a keep marked not for AI, not even on a press: the person's
    // mark outranks a service in between. A key of their own still can, on a press (unchanged).
    const marked = !!opts.keeps?.some((k) => k.user.notForAi);
    let last: unknown;
    for (const way of ways) {
      const engine = engines[way.engine] ?? (way.on === "yours" ? engines.yours : undefined);
      if (!engine) continue;
      if (marked && way.engine === "extra") {
        last = new HeldBack(job, "marked");
        continue;
      }
      // Down is silent: a way on this device still serves a keep that may not leave.
      if (held && paid(way)) {
        last = new HeldBack(job, held);
        continue;
      }
      if (paid(way) && (opts.many ?? 1) > BULK && !opts.agreedToMany) throw new EstimateFirst(job, way, opts.many!);
      const sent = paid(way) && spec.scrub && opts.scrubbed ? opts.scrubbed(input, scrubContext) : input;
      const stop = new AbortController();
      const limit = way.engine === "extra" ? (extraAi()?.limits?.[job] ?? spec.limitMs) : way.on === "yours" && way.stays ? (spec.ownLimitMs ?? spec.limitMs) : spec.limitMs;
      const timer = setTimeout(() => stop.abort(new Error(`${job} took longer than ${Math.round(limit / 1000)} s`)), limit);
      const t0 = now();
      const said = (ok: boolean) => void deps.note?.({ job, engine: way.engine, ok, ms: now() - t0, ...(ok && paid(way) ? { usd: opts.usd?.(way) ?? 0 } : {}) });
      try {
        const output = await Promise.race([
          engine({ input: sent, way, signal: stop.signal }),
          new Promise<never>((_, reject) => stop.signal.addEventListener("abort", () => reject(stop.signal.reason as Error), { once: true })),
        ]);
        said(true);
        return { output, way };
      } catch (error) {
        last = error;
        // An input this engine cannot take is not a failure of the engine: the next way gets it.
        if (error instanceof CannotTake) continue;
        said(false);
        throw error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw last instanceof Error ? last : new NoWayError(job, "device-cannot");
  };
}

/** Why the first of these keeps that may not leave is held back; undefined when all may. */
async function heldBack(keeps: readonly Capture[], deps: DoorDeps, asked: boolean): Promise<NotRead | undefined> {
  const on = new Set((await deps.reads?.()) ?? DEFAULT_READS);
  for (const keep of keeps) {
    const verdict = judge(keep, on, { asked });
    if (!verdict.read) return verdict.why;
  }
  return undefined;
}

export type Door = ReturnType<typeof door>;
