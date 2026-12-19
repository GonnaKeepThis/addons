import { keepAlarm, type AlarmsApi } from "./alarms";

/**
 * A new version waits for the work under way. Reloading the add-on closes
 * its pages and stops the worker: a picture half made in Make, an import or
 * export running in the library, a keep downloading, a sync or a Reddit
 * import would be cut off. So when the store has a new version
 * (runtime.onUpdateAvailable), the worker reloads only once none of that is
 * going on, and looks again every minute until then. A browser restart
 * applies the update anyway.
 *
 * The pages are asked at the moment of deciding (UPDATE_ASK_MESSAGE): a page
 * holding work answers with what it holds, the others stay silent. Nothing
 * about the pages is kept in the worker, which Chrome stops when idle.
 *
 * A reload that comes back on the same version (the store withdrew it) is
 * not tried again at once: once more after an hour, then the update is let
 * go until the browser offers it again.
 */

export const UPDATE_ASK_MESSAGE = "gonnakeepthis/update-holding";
/** From a page that let go of its work: look again now. */
export const UPDATE_RELEASED_MESSAGE = "gonnakeepthis/update-released";
export const UPDATE_ALARM = "gonnakeepthis-update";
export const UPDATE_PENDING_KEY = "gonnakeepthis:update-pending";
/** After a reload that did not bring the new version, the wait before the one more try. */
export const RETRY_RELOAD_MS = 60 * 60_000;

export interface UpdatePending {
  version: string;
  since: number;
  /** Reloads made for this version so far, and when the last one was. */
  reloads?: number;
  reloadedAt?: number;
}

export interface UpdateWaiterDeps {
  /** The worker's own work under way, by name ("sync", "keep"...). */
  busy: () => Promise<string[]> | string[];
  /** What the open pages hold, asked now (empty when none answers). */
  pages: () => Promise<string[]>;
  reload: () => void;
  alarms: AlarmsApi & { clear(name: string): Promise<boolean> | Promise<void> | void };
  load: () => Promise<UpdatePending | undefined>;
  save: (pending: UpdatePending | undefined) => Promise<void>;
  /** This copy's version (the manifest's). */
  version: string;
  now?: () => number;
}

/** Whether version a is newer than b (dotted numbers). */
export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

export class UpdateWaiter {
  private checking: Promise<string[]> | undefined;

  constructor(private readonly deps: UpdateWaiterDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** What holds the update now: pages' work and the worker's own. */
  async holding(): Promise<string[]> {
    const [own, pages] = await Promise.all([Promise.resolve(this.deps.busy()), this.deps.pages().catch(() => [] as string[])]);
    return [...new Set([...own, ...pages])];
  }

  /** The store has a new version. */
  async available(version: string): Promise<void> {
    const known = await this.deps.load().catch(() => undefined);
    // The same version offered again keeps its count of reloads.
    await this.deps.save(known?.version === version ? known : { version, since: this.now() });
    await this.check();
  }

  /**
   * At every worker start, every minute while an update waits, and when a
   * page lets go: reloads when nothing holds it. Returns what still holds it
   * (empty: reloading, or nothing waits). One look at a time.
   */
  check(): Promise<string[]> {
    this.checking ??= this.look().finally(() => {
      this.checking = undefined;
    });
    return this.checking;
  }

  private async look(): Promise<string[]> {
    const pending = await this.deps.load().catch(() => undefined);
    if (!pending) return [];
    // Already this version or past it: the browser applied it (a reload, a restart).
    if (!newer(pending.version, this.deps.version)) return this.forget();
    const reloads = pending.reloads ?? 0;
    // Reloaded twice and still the old version: the store no longer has it.
    if (reloads >= 2) return this.forget();
    if (reloads === 1 && this.now() - (pending.reloadedAt ?? 0) < RETRY_RELOAD_MS) {
      await keepAlarm(this.deps.alarms, UPDATE_ALARM, { periodInMinutes: 1, delayInMinutes: 1 });
      return [];
    }
    const holding = await this.holding();
    if (holding.length) {
      await keepAlarm(this.deps.alarms, UPDATE_ALARM, { periodInMinutes: 1, delayInMinutes: 1 });
      return holding;
    }
    await this.deps.save({ ...pending, reloads: reloads + 1, reloadedAt: this.now() });
    await this.deps.alarms.clear(UPDATE_ALARM);
    this.deps.reload();
    return [];
  }

  private async forget(): Promise<string[]> {
    await this.deps.save(undefined);
    await this.deps.alarms.clear(UPDATE_ALARM);
    return [];
  }
}

/** What this page holds, by why; answered when the worker asks. */
const held = new Map<symbol, string>();
let answering = false;

interface PageRuntime {
  onMessage: { addListener(fn: (message: unknown) => Promise<string[]> | undefined): void };
  sendMessage(message: unknown): Promise<unknown>;
}

/**
 * From a page: hold the update while `why` runs. Returns the release. Never
 * throws. The worker asks the open pages when it decides; a closed or
 * crashed page cannot answer, so it holds nothing.
 */
export function holdUpdate(why: string, runtime: PageRuntime = browser.runtime as never): () => void {
  if (!answering) {
    answering = true;
    // Only a page holding something answers; the rest leave the question to it.
    runtime.onMessage.addListener((message) =>
      (message as { type?: unknown } | undefined)?.type === UPDATE_ASK_MESSAGE && held.size ? Promise.resolve([...new Set(held.values())]) : undefined,
    );
  }
  const key = Symbol(why);
  held.set(key, why);
  return () => {
    if (!held.delete(key)) return;
    // A new version may be waiting for exactly this.
    if (!held.size) void runtime.sendMessage({ type: UPDATE_RELEASED_MESSAGE }).catch(() => undefined);
  };
}

/** Holds the update for the length of `work`. */
export async function holdingUpdate<T>(why: string, work: () => Promise<T>): Promise<T> {
  const release = holdUpdate(why);
  try {
    return await work();
  } finally {
    release();
  }
}

/** For tests. */
export const resetHolds = () => {
  held.clear();
  answering = false;
};
