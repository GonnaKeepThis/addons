import type { StorageProvider } from "@gonnakeepthis/core";
import type { RemovedPictures, SeenFiles } from "@gonnakeepthis/library";
import type { KeyValueStore } from "./platform";
import { bringRedditSaved, type RedditProgress, type RedditSavedResult, redditUser } from "./reddit-saved";

/**
 * The Reddit import as the worker runs it: one at a time, in the background,
 * so the page that started it can close. Its state lives under one storage
 * key that the import screen watches; a run the browser cut short (the
 * worker stopped) shows as stopped and can simply be started again, since a
 * second run downloads nothing it already brought in.
 */

export const REDDIT_IMPORT_KEY = "gonnakeepthis:reddit-import";
export const REDDIT_CHECK_MESSAGE = "gonnakeepthis/reddit-import-check";
export const REDDIT_START_MESSAGE = "gonnakeepthis/reddit-import-start";
export const REDDIT_STOP_MESSAGE = "gonnakeepthis/reddit-import-stop";
/** "Look for new saves now, if it is time": the library sends it when it opens. */
export const REDDIT_FOLLOW_MESSAGE = "gonnakeepthis/reddit-follow";
export const REDDIT_FOLLOW_ALARM = "gonnakeepthis-reddit-follow";

/**
 * Bringing in what the person saves on Reddit from now on (this device only:
 * the Reddit sign-in is this browser's). Turned on by a finished Reddit
 * import; the Keeping sheet turns it off.
 */
export const REDDIT_FOLLOW_KEY = "gonnakeepthis:reddit-follow";
export interface RedditFollow {
  on: boolean;
  /** When Reddit was last asked, and what that brought. */
  checkedAt?: number;
  added?: number;
  /** The last check found nobody signed in to Reddit. */
  signedOut?: boolean;
}
/** How often new saves are looked for, at most. */
export const FOLLOW_EVERY_MS = 3 * 60 * 60 * 1000;
/** A check when the library opens, if the last one is older than this. */
export const FOLLOW_OPEN_MS = 30 * 60 * 1000;
/** The newest saves read per check; a page full of new ones reads the next. */
const FOLLOW_PAGE = 25;

const parseFollow = (value: unknown): RedditFollow => {
  const raw = value as Partial<RedditFollow> | undefined;
  return { on: raw?.on === true, ...(typeof raw?.checkedAt === "number" ? { checkedAt: raw.checkedAt } : {}), ...(typeof raw?.added === "number" ? { added: raw.added } : {}), ...(raw?.signedOut ? { signedOut: true } : {}) };
};
export const readFollow = async (local: Pick<KeyValueStore, "get">): Promise<RedditFollow> => parseFollow((await local.get(REDDIT_FOLLOW_KEY))[REDDIT_FOLLOW_KEY]);

/**
 * Changes what is stored about following new saves, on what is stored at
 * that moment: the worker's look and the person's switch can meet, and the
 * switch must win.
 */
export const changeFollow = (local: Pick<KeyValueStore, "update">, change: (current: RedditFollow, stored: boolean) => RedditFollow | undefined): Promise<Record<string, unknown>> =>
  local.update(REDDIT_FOLLOW_KEY, (got) => {
    const next = change(parseFollow(got[REDDIT_FOLLOW_KEY]), got[REDDIT_FOLLOW_KEY] !== undefined);
    return next && { [REDDIT_FOLLOW_KEY]: next };
  });

/** The notes kept with a finished run; the rest go to the console. */
const MAX_NOTES = 200;
/** A running state not written for this long belongs to a worker that is gone. */
export const STALE_MS = 60_000;

export type RedditImportState =
  | { status: "running"; user: string; startedAt: number; beat: number; progress: RedditProgress }
  | {
      status: "done";
      finishedAt: number;
      result: Extract<RedditSavedResult, { ok: true }>;
    }
  | { status: "failed"; finishedAt: number; reason: "signed-out" | "unreachable"; detail?: string };

export type RedditCheck = { ok: true; user: string } | { ok: false; reason: "signed-out" | "unreachable"; detail?: string };

/** What the screen should show: a running state nobody has written for a minute is a run that ended without saying so. */
export function shownState(state: RedditImportState | undefined, now = Date.now()): RedditImportState | { status: "cut-short"; progress: RedditProgress } | undefined {
  if (state?.status === "running" && now - state.beat > STALE_MS) return { status: "cut-short", progress: state.progress };
  return state;
}

export interface RedditImportDeps {
  storage: () => StorageProvider;
  /** Where the state goes (browser.storage.local). */
  local: KeyValueStore;
  seen: () => SeenFiles;
  /** Pictures the person removed (lib/removed-pictures.ts): never brought back by themselves. */
  removed?: () => RemovedPictures;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** A pause Reddit asked for (lib/reddit-pace.ts): the quiet look for new saves waits it out. */
  paused?: () => Promise<unknown>;
  /** After pictures came in: thumbnails, Folder, sync. Called now and then during a run, and at its end. */
  arrived?: (ids: string[]) => void;
  /** How far along, for the toolbar button ("" clears it). */
  badge?: (text: string) => void;
  now?: () => number;
}

export class RedditImport {
  private controller: AbortController | undefined;
  private running: Promise<void> | undefined;

  constructor(private readonly deps: RedditImportDeps) {}

  check(): Promise<RedditCheck> {
    return redditUser(this.deps.fetch ?? fetch);
  }

  /**
   * Starts a run unless one is going; answers at once. `links`: permalinks
   * from Reddit's data request instead of the saved list. `again`: the person
   * asked to bring back what they removed too.
   */
  async start(links?: readonly string[], again = false): Promise<{ ok: true }> {
    if (!this.running) {
      this.running = this.run(links, again).finally(() => {
        this.running = undefined;
        this.controller = undefined;
      });
    }
    return { ok: true };
  }

  stop(): { ok: true } {
    this.controller?.abort();
    return { ok: true };
  }

  /**
   * Looks for new saves, quietly: no progress, no toolbar count. Only when it
   * is on, nothing else runs, and the last look is older than `minAge`.
   */
  async follow(minAge = FOLLOW_EVERY_MS): Promise<{ ok: true; added: number } | { ok: false; why: "off" | "busy" | "recent" | "signed-out" | "unreachable" }> {
    const now = this.deps.now ?? Date.now;
    const follow = await readFollow(this.deps.local);
    if (!follow.on) return { ok: false, why: "off" };
    if (this.running || (await this.deps.paused?.())) return { ok: false, why: "busy" };
    if (follow.checkedAt && now() - follow.checkedAt < minAge) return { ok: false, why: "recent" };
    let done: (() => void) | undefined;
    this.running = new Promise<void>((resolve) => (done = resolve));
    try {
      // Written first, so a second wake-up meanwhile does not ask Reddit again.
      await changeFollow(this.deps.local, (current) => ({ ...current, checkedAt: now() }));
      const added: string[] = [];
      const result = await bringRedditSaved({
        storage: this.deps.storage(),
        seen: this.deps.seen(),
        ...(this.deps.removed ? { removed: this.deps.removed() } : {}),
        pageSize: FOLLOW_PAGE,
        untilKnown: true,
        ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
        ...(this.deps.sleep ? { sleep: this.deps.sleep } : {}),
        onAdded: (id) => added.push(id),
      });
      // Turned off while it ran: leave the switch as the person set it.
      if (!result.ok) {
        await changeFollow(this.deps.local, (current) => ({ ...current, checkedAt: now(), signedOut: result.reason === "signed-out" }));
        return { ok: false, why: result.reason };
      }
      if (added.length) this.deps.arrived?.(added);
      await changeFollow(this.deps.local, ({ signedOut: _, ...rest }) => ({ ...rest, checkedAt: now(), added: added.length }));
      return { ok: true, added: added.length };
    } finally {
      this.running = undefined;
      done?.();
    }
  }

  /** Whether a run or a look for new saves is under way. */
  get busy(): boolean {
    return this.running !== undefined;
  }

  /** For tests: the run in progress. */
  get whenDone(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  private async write(state: RedditImportState) {
    await this.deps.local.set({ [REDDIT_IMPORT_KEY]: state }).catch(console.warn);
  }

  private async run(links?: readonly string[], again = false) {
    const now = this.deps.now ?? Date.now;
    const controller = new AbortController();
    this.controller = controller;
    const startedAt = now();
    let user = "";
    let lastWrite = 0;
    let pending: string[] = [];
    const flush = () => {
      if (pending.length) this.deps.arrived?.(pending);
      pending = [];
    };
    const result = await bringRedditSaved({
      storage: this.deps.storage(),
      seen: this.deps.seen(),
      signal: controller.signal,
      ...(this.deps.removed ? { removed: this.deps.removed() } : {}),
      ...(again ? { again } : {}),
      ...(links ? { links } : {}),
      ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
      ...(this.deps.sleep ? { sleep: this.deps.sleep } : {}),
      onProgress: (progress) => {
        const t = now();
        // A write a second keeps the screen live and the worker awake.
        if (t - lastWrite >= 1000 || progress.done === progress.total) {
          lastWrite = t;
          void this.write({ status: "running", user, startedAt, beat: t, progress });
          const share = progress.total ? Math.floor((progress.done / progress.total) * 100) : 0;
          this.deps.badge?.(progress.more || progress.done < progress.total ? `${share}%` : "");
        }
      },
      onAdded: (id) => {
        pending.push(id);
        if (pending.length >= 25) flush();
      },
      onUser: (name) => {
        user = name;
      },
    });
    this.deps.badge?.("");
    if (!result.ok) {
      await this.write({ status: "failed", finishedAt: now(), reason: result.reason, ...(result.detail ? { detail: result.detail } : {}) });
      return;
    }
    if (result.notes.length > MAX_NOTES) console.info("GonnaKeepThis Reddit import notes:\n" + result.notes.join("\n"));
    flush();
    // Before the done state, which the import screen reads it with. The first import turns on bringing in new saves; a choice made since is left alone.
    await changeFollow(this.deps.local, (_, stored) => (stored ? undefined : { on: true, checkedAt: now(), added: 0 }));
    await this.write({ status: "done", finishedAt: now(), result: { ...result, notes: result.notes.slice(0, MAX_NOTES) } });
  }
}
