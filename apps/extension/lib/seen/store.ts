import { z } from "zod";
import { mediaKey } from "../kept";
import { emptyPool, observe, type Outcome, outcomeOf, OutcomeRecord, OUTCOMES_KEPT, parsePool, type SeenItem, type SeenPool, settle, Sighting, ThreadSighting } from "./pool";

/**
 * Where Seen lately lives: extension storage on this device. Never synced,
 * never sent anywhere, and no part of the library's stored shape. Only the
 * worker writes the pool (one writer, so two tabs cannot undo each other);
 * pages read it and follow its changes.
 */

/** The switch. Off until the person turns it on. */
export const SEEN_KEY = "gonnakeepthis:seen";
export const SEEN_POOL_KEY = "gonnakeepthis:seen-pool";
/** What became of pooled reactions, for fitting the weights later. */
export const SEEN_OUTCOMES_KEY = "gonnakeepthis:seen-outcomes";
export const SEEN_MESSAGE = "gonnakeepthis/seen" as const;

export interface SeenSettings {
  on: boolean;
}
export const parseSeen = (raw: unknown): SeenSettings => ({ on: (raw as { on?: unknown } | null | undefined)?.on === true });

export const SeenRequestSchema = z.discriminatedUnion("op", [
  // A page reports what it showed since its last report.
  z.object({ type: z.literal(SEEN_MESSAGE), op: z.literal("observe"), sightings: z.array(Sighting).max(200), threads: z.array(ThreadSighting).max(20) }),
  // "Not for me".
  z.object({ type: z.literal(SEEN_MESSAGE), op: z.literal("dismiss"), key: z.string().max(4096) }),
  // Kept from the pool: it is in the library now.
  z.object({ type: z.literal(SEEN_MESSAGE), op: z.literal("kept"), key: z.string().max(4096) }),
  // Offered in the library and passed over.
  z.object({ type: z.literal(SEEN_MESSAGE), op: z.literal("passed"), keys: z.array(z.string().max(4096)).max(500) }),
  // Put back what "Not for me" took (its undo).
  z.object({ type: z.literal(SEEN_MESSAGE), op: z.literal("restore"), item: z.unknown() }),
  z.object({ type: z.literal(SEEN_MESSAGE), op: z.literal("clear") }),
]);
export type SeenRequest = z.infer<typeof SeenRequestSchema>;
export type SeenResponse = { ok: true; count: number } | { ok: false; error: string };

interface Local {
  get(key: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export const readSeen = async (local: Pick<Local, "get">): Promise<SeenSettings> => parseSeen((await local.get(SEEN_KEY))[SEEN_KEY]);
export const readPool = async (local: Pick<Local, "get">): Promise<SeenPool> => parsePool((await local.get(SEEN_POOL_KEY))[SEEN_POOL_KEY]);

export interface SeenDeps {
  local: Local;
  /** Is a picture with one of these addresses in the library already? */
  kept(urls: string[]): Promise<boolean>;
  now?: () => number;
}

/** The worker's side: every change to the pool goes through here, one at a time. */
export class SeenStore {
  #queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: SeenDeps) {}

  #now = () => (this.deps.now ?? Date.now)();

  #change(fn: (pool: SeenPool, now: number) => Promise<{ pool: SeenPool; left?: Array<{ item: SeenItem; outcome: Outcome }> } | undefined>): Promise<SeenResponse> {
    const run = async (): Promise<SeenResponse> => {
      const before = await readPool(this.deps.local);
      const now = this.#now();
      const changed = await fn(before, now);
      if (!changed) return { ok: true, count: before.items.length };
      const settled = settle(changed.pool, now);
      const left = [...(changed.left ?? []), ...settled.left];
      if (left.length) {
        const raw = (await this.deps.local.get(SEEN_OUTCOMES_KEY))[SEEN_OUTCOMES_KEY];
        const had = Array.isArray(raw) ? raw.flatMap((r) => (OutcomeRecord.safeParse(r).success ? [r as OutcomeRecord] : [])) : [];
        const next = [...had, ...left.map(({ item, outcome }) => outcomeOf(item, changed.pool, outcome, now))].slice(-OUTCOMES_KEPT);
        await this.deps.local.set({ [SEEN_OUTCOMES_KEY]: next });
      }
      await this.deps.local.set({ [SEEN_POOL_KEY]: settled.pool });
      return { ok: true, count: settled.pool.items.length };
    };
    const result = this.#queue.then(run, run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  async handle(request: SeenRequest): Promise<SeenResponse> {
    switch (request.op) {
      case "observe": {
        // Off means nothing is recorded, whatever an open tab still sends.
        if (!(await readSeen(this.deps.local)).on) return { ok: true, count: 0 };
        const fresh: typeof request.sightings = [];
        for (const s of request.sightings) {
          const key = mediaKey(s.key) ?? s.key;
          if (!(await this.deps.kept([s.key, s.source.originalMediaUrl, ...(s.seenUrl ? [s.seenUrl] : [])]).catch(() => false))) fresh.push({ ...s, key });
        }
        return this.#change(async (pool, now) => ({ pool: observe(pool, fresh, request.threads, now) }));
      }
      case "dismiss":
        return this.#take(request.key, "not-for-me");
      case "kept":
        return this.#take(request.key, "kept-pool");
      case "passed":
        return this.#change(async (pool) => {
          const keys = new Set(request.keys);
          if (!pool.items.some((i) => keys.has(i.key))) return undefined;
          return { pool: { ...pool, items: pool.items.map((i) => (keys.has(i.key) ? { ...i, signals: { ...i.signals, passes: i.signals.passes + 1 } } : i)) } };
        });
      case "restore":
        return this.#change(async (pool) => {
          const [item] = parsePool({ items: [request.item] }).items;
          if (!item || pool.items.some((i) => i.key === item.key)) return undefined;
          return { pool: { ...pool, items: [...pool.items, item] } };
        });
      case "clear":
        await this.#queue;
        await this.deps.local.remove([SEEN_POOL_KEY, SEEN_OUTCOMES_KEY]);
        return { ok: true, count: 0 };
    }
  }

  #take(key: string, outcome: Outcome): Promise<SeenResponse> {
    return this.#change(async (pool) => {
      const item = pool.items.find((i) => i.key === key);
      if (!item) return undefined;
      return { pool: { ...pool, items: pool.items.filter((i) => i !== item) }, left: [{ item, outcome }] };
    });
  }

  /** A keep, made on a page or from Seen lately itself: if the pool held it, it has its answer. */
  keptOnPage(urls: Array<string | undefined>, outcome: "kept-page" | "kept-pool" = "kept-page"): Promise<SeenResponse> {
    const keys = new Set(urls.flatMap((u) => (u ? [mediaKey(u) ?? u] : [])));
    return this.#change(async (pool) => {
      const gone = pool.items.filter((i) => keys.has(i.key));
      if (!gone.length) return undefined;
      return { pool: { ...pool, items: pool.items.filter((i) => !gone.includes(i)) }, left: gone.map((item) => ({ item, outcome })) };
    });
  }
}

export { emptyPool };
