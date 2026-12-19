/**
 * What happened to the library, in human words, kept on this device only:
 * what was kept (and where), what arrived from your other browsers through
 * sync, and what went away because it was unkept elsewhere. The Settings map
 * lists it; a click opens the library filtered to exactly those pictures
 * (library.html?activity=<id>).
 *
 * Never synced, never sent. Capped at MAX_EVENTS and MAX_DAYS.
 */

export const ACTIVITY_KEY = "gonnakeepthis:activity";
export const MAX_EVENTS = 150;
export const MAX_DAYS = 30;
export const MAX_IDS = 500;
/** Keeps on the same site this close together read as one event. */
export const MERGE_MS = 60 * 60 * 1000;

export type ActivityKind = "kept" | "arrived" | "removed";

export interface ActivityEvent {
  id: string;
  /** ISO time of the latest change folded into this event. */
  at: string;
  kind: ActivityKind;
  /** How many pictures; can exceed ids.length when ids were capped. */
  count: number;
  ids: string[];
  /** Host the pictures were kept from ("reddit.com"), for kept events. */
  site?: string;
}

export interface ActivityStore {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export function parseActivity(value: unknown): ActivityEvent[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (e): e is ActivityEvent =>
      !!e &&
      typeof e === "object" &&
      typeof (e as ActivityEvent).id === "string" &&
      typeof (e as ActivityEvent).at === "string" &&
      ["kept", "arrived", "removed"].includes((e as ActivityEvent).kind) &&
      Array.isArray((e as ActivityEvent).ids),
  );
}

export async function loadActivity(store: ActivityStore): Promise<ActivityEvent[]> {
  return parseActivity((await store.get(ACTIVITY_KEY))[ACTIVITY_KEY]);
}

/** Folds one change into the list: newest first, merged with a matching recent event, trimmed. Pure. */
export function addActivity(
  list: readonly ActivityEvent[],
  change: { kind: ActivityKind; ids: readonly string[]; site?: string; count?: number },
  now: Date,
  newId: () => string = randomId,
): ActivityEvent[] {
  const count = change.count ?? change.ids.length;
  if (count <= 0) return [...list];
  const at = now.toISOString();
  const cutoff = now.getTime() - MAX_DAYS * 86_400_000;
  const kept = list.filter((e) => Date.parse(e.at) >= cutoff);
  const head = kept[0];
  if (head && head.kind === change.kind && change.kind === "kept" && head.site === change.site && now.getTime() - Date.parse(head.at) < MERGE_MS) {
    const ids = [...change.ids.filter((id) => !head.ids.includes(id)), ...head.ids].slice(0, MAX_IDS);
    const added = change.ids.filter((id) => !head.ids.includes(id)).length;
    return [{ ...head, at, ids, count: head.count + added }, ...kept.slice(1)];
  }
  const event: ActivityEvent = { id: newId(), at, kind: change.kind, count, ids: change.ids.slice(0, MAX_IDS), ...(change.site ? { site: change.site } : {}) };
  return [event, ...kept].slice(0, MAX_EVENTS);
}

let queue: Promise<unknown> = Promise.resolve();

/** Records a change. Calls run one after another so two keeps never overwrite each other. */
export function recordActivity(store: ActivityStore, change: Parameters<typeof addActivity>[1], now = new Date()): Promise<void> {
  const run = queue.then(async () => {
    const list = await loadActivity(store);
    await store.set({ [ACTIVITY_KEY]: addActivity(list, change, now) });
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Which ids appeared and which went away between two snapshots of the library. */
export function diffIds(before: ReadonlySet<string>, after: ReadonlySet<string>): { arrived: string[]; removed: string[] } {
  return {
    arrived: [...after].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "You kept 3 on reddit.com", "12 pictures arrived from your other devices". */
export function describeActivity(e: ActivityEvent): string {
  switch (e.kind) {
    case "kept":
      return e.site ? `You kept ${e.count} on ${e.site}` : `You kept ${plural(e.count, "picture")}`;
    case "arrived":
      return `${plural(e.count, "picture")} arrived from your other devices`;
    case "removed":
      return `${plural(e.count, "picture")} unkept on another device, gone here too`;
  }
}

/** "Today 09:12", "Yesterday 18:40", "Mon 22:05", "12 Nov". */
export function whenLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 86_400_000);
  if (days <= 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  if (days < 7) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The library chip: "Arrived yesterday 18:40 · 12". */
export function chipLabel(e: ActivityEvent, now = new Date()): string {
  const when = whenLabel(e.at, now);
  const lower = when.charAt(0).toLowerCase() + when.slice(1);
  const verb = e.kind === "kept" ? (e.site ? `Kept on ${e.site}` : "Kept") : e.kind === "arrived" ? "Arrived" : "Removed";
  return `${verb} ${/^\d/.test(lower) ? `on ${lower}` : lower}`;
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}
