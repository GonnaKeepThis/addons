import { canonical, nextStamp, type ObjectStore, PreconditionFailedError, same } from "@gonnakeepthis/core";
import { normalizePrefix } from "./manifest";

/**
 * Settings that follow you between browsers: one small document next to the
 * library's manifest, `settings.json`, read and written through the same
 * (encrypted, when the library is) store. Older builds never read it.
 *
 * Every setting the user changed is one entry, keyed by a setting id ("saving.store",
 * "overlay.hidden.bluesky", "shortcut.open-picker@firefox/mac", "secret.ai.gemini").
 * An entry carries the value and a hybrid logical clock stamp, the same kind
 * capture records use (core clock.ts). Two entries for the same id merge by
 * stamp: the newer one wins, exact ties are broken the same way on every
 * browser. That makes the document a map of last-writer-wins registers, so
 * merging needs no base and every browser converges in any order.
 *
 * Defaults never travel: an entry exists only once someone changed the
 * setting. Removing a value ("remove this key from all my browsers") is an
 * entry too, marked gone, and gone entries never expire, so a browser that
 * was offline for months cannot bring a removed key back.
 *
 * Entries this build cannot read (written by a newer one) are carried through
 * untouched, like foreign capture records.
 */

export const SETTINGS_FORMAT = "gonnakeepthis-settings";
export const SETTINGS_VERSION = 1;
export const settingsKey = (prefix: string) => `${normalizePrefix(prefix)}settings.json`;

/** Ids starting with this hold secrets (API keys, keys of shared shelves): written only to an end-to-end encrypted library. */
export const SECRET_PREFIX = "secret.";
export const isSecretSetting = (id: string) => id.startsWith(SECRET_PREFIX);

/**
 * The stamp of a value that predates settings sync on this browser. Any real
 * change beats it. Two browsers that both had a value of their own before
 * they synced settings disagree openly (see legacyConflicts) instead of one
 * silently winning.
 */
export const LEGACY_STAMP = "1970-01-01T00:00:00.000Z";

export interface SettingEntry {
  /** Absent when gone. */
  v?: unknown;
  /** Hybrid logical clock stamp, ISO 8601. */
  at: string;
  /** Which browser wrote it, as people read it ("Firefox on Mac"). For "changed on ..." lines only. */
  by?: string;
  /** Removed everywhere. */
  gone?: true;
}

export type SettingEntries = Map<string, SettingEntry>;

export interface SettingsDoc {
  entries: SettingEntries;
  /** Entries this build cannot read, by id, kept verbatim. */
  foreign: Map<string, unknown>;
}

export const emptySettingsDoc = (): SettingsDoc => ({ entries: new Map(), foreign: new Map() });

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** One entry, or undefined when this build cannot read it. */
export function readEntry(raw: unknown): SettingEntry | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.at !== "string" || !ISO.test(o.at)) return undefined;
  if (o.by !== undefined && typeof o.by !== "string") return undefined;
  if (o.gone !== undefined && o.gone !== true) return undefined;
  if (o.gone === true) return { at: o.at, gone: true, ...(o.by ? { by: o.by } : {}) };
  if (!("v" in o)) return undefined;
  return { v: o.v, at: o.at, ...(o.by ? { by: o.by } : {}) };
}

export function parseSettingsDoc(text: string): SettingsDoc {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("settings.json is not valid JSON; refusing to overwrite it.");
  }
  const o = (json ?? {}) as Record<string, unknown>;
  if (o.format !== SETTINGS_FORMAT || typeof o.version !== "number") throw new Error("settings.json is not a GonnaKeepThis settings file; refusing to overwrite it.");
  if (o.version > SETTINGS_VERSION) throw new Error(`settings.json was written by a newer version (${o.version}); update to sync settings.`);
  const doc = emptySettingsDoc();
  const entries = o.entries && typeof o.entries === "object" ? (o.entries as Record<string, unknown>) : {};
  for (const [id, raw] of Object.entries(entries)) {
    const entry = readEntry(raw);
    if (entry) doc.entries.set(id, entry);
    else doc.foreign.set(id, raw);
  }
  return doc;
}

export function serializeSettingsDoc(doc: SettingsDoc): string {
  const all: Record<string, unknown> = {};
  for (const [id, raw] of doc.foreign) all[id] = raw;
  for (const [id, entry] of doc.entries) all[id] = entry;
  const sorted = Object.fromEntries(Object.entries(all).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return JSON.stringify({ format: SETTINGS_FORMAT, version: SETTINGS_VERSION, entries: sorted });
}

const valueKey = (e: SettingEntry) => (e.gone ? "" : `v${canonical(e.v)}`);

/** The entry every browser agrees on. Commutative, associative, idempotent. */
export function mergeEntry(a: SettingEntry | undefined, b: SettingEntry | undefined): SettingEntry | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  const ka = valueKey(a);
  const kb = valueKey(b);
  if (ka !== kb) return ka > kb ? a : b;
  return (a.by ?? "") >= (b.by ?? "") ? a : b;
}

export const sameEntry = (a: SettingEntry | undefined, b: SettingEntry | undefined) =>
  a === b || (!!a && !!b && a.at === b.at && !!a.gone === !!b.gone && same(a.v, b.v));

/** The latest stamp anywhere in the entries, so a new stamp orders after everything seen. */
export function latestSettingStamp(...maps: SettingEntries[]): string {
  let latest = LEGACY_STAMP;
  for (const m of maps) for (const e of m.values()) if (e.at > latest) latest = e.at;
  return latest;
}

/**
 * Stamps what changed between two readings of this browser's settings
 * (`before` and `after`, by setting id; undefined means "at its default").
 * A value going back to its default is a change too: the others follow it.
 * Pure: returns the new entries; the caller keeps them.
 */
export function stampChanges(
  entries: SettingEntries,
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  options: { now?: number; by?: string } = {},
): SettingEntries {
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((id) => !same(before[id], after[id]));
  if (changed.length === 0) return entries;
  const at = nextStamp(latestSettingStamp(entries), options.now ?? Date.now());
  const next = new Map(entries);
  for (const id of changed) {
    const value = after[id];
    next.set(id, value === undefined ? { at, gone: true, ...(options.by ? { by: options.by } : {}) } : { v: value, at, ...(options.by ? { by: options.by } : {}) });
  }
  return next;
}

/** Values that were already customized here before settings sync, stamped so any real change beats them. */
export function legacyEntries(values: Readonly<Record<string, unknown>>, by?: string): SettingEntries {
  const out: SettingEntries = new Map();
  for (const [id, v] of Object.entries(values)) if (v !== undefined) out.set(id, { v, at: LEGACY_STAMP, ...(by ? { by } : {}) });
  return out;
}

export interface SettingsSyncInput {
  /** What this browser knows: its own changes and what it applied from elsewhere. */
  local: SettingEntries;
  remote: SettingsDoc;
  /**
   * Whether an id takes part on this browser. False for "only on this
   * browser" items, other scopes and anything this build does not know;
   * those are carried through on the remote and never applied here.
   */
  takesPart(id: string): boolean;
  /** Whether the library is end-to-end encrypted. Secrets are only ever written when it is. */
  encrypted: boolean;
}

export interface SettingsSyncPlan {
  /** The remote document to write; undefined when it does not change. */
  remote: SettingsDoc | undefined;
  /** The new local entries. */
  local: SettingEntries;
  /** Entries that arrived from elsewhere and must be applied to this browser's settings. */
  apply: Map<string, SettingEntry>;
  /**
   * Ids both sides had customized before settings sync, with different
   * values. Neither is applied nor pushed until the user picks one (which
   * stamps a real change).
   */
  legacyConflicts: Array<{ id: string; here: unknown; there: unknown }>;
}

/** Decides one settings sync. Pure. */
export function planSettingsSync(input: SettingsSyncInput): SettingsSyncPlan {
  const { local, remote, takesPart, encrypted } = input;
  const nextRemote = new Map(remote.entries);
  const nextLocal = new Map(local);
  const apply = new Map<string, SettingEntry>();
  const legacyConflicts: SettingsSyncPlan["legacyConflicts"] = [];
  let remoteChanged = false;

  // A library that is not end-to-end encrypted never holds secrets, whoever wrote them.
  const foreign = new Map(remote.foreign);
  if (!encrypted) {
    for (const map of [nextRemote, foreign] as Map<string, unknown>[]) {
      for (const id of [...map.keys()]) {
        if (!isSecretSetting(id)) continue;
        map.delete(id);
        remoteChanged = true;
      }
    }
  }

  const ids = new Set([...nextRemote.keys(), ...local.keys()]);
  for (const id of ids) {
    if (!takesPart(id)) continue;
    if (isSecretSetting(id) && !encrypted) continue;
    if (foreign.has(id)) continue; // a newer build's value for this id: leave both sides alone
    const mine = local.get(id);
    const theirs = nextRemote.get(id);
    if (mine && theirs && mine.at === LEGACY_STAMP && theirs.at === LEGACY_STAMP && valueKey(mine) !== valueKey(theirs)) {
      legacyConflicts.push({ id, here: mine.v, there: theirs.v });
      continue;
    }
    const merged = mergeEntry(mine, theirs)!;
    if (!sameEntry(merged, theirs)) {
      nextRemote.set(id, merged);
      remoteChanged = true;
    }
    if (!sameEntry(merged, mine)) {
      nextLocal.set(id, merged);
      // A newer stamp for the value this browser already has changes nothing here.
      if (!mine || valueKey(mine) !== valueKey(merged)) apply.set(id, merged);
    }
  }
  return {
    remote: remoteChanged ? { entries: nextRemote, foreign } : undefined,
    local: nextLocal,
    apply,
    legacyConflicts,
  };
}

export interface LoadedSettings {
  doc: SettingsDoc;
  etag: string | undefined;
  exists: boolean;
}

export async function readSettingsDoc(store: ObjectStore, prefix: string): Promise<LoadedSettings> {
  const object = await store.get(settingsKey(prefix));
  if (!object) return { doc: emptySettingsDoc(), etag: undefined, exists: false };
  return { doc: parseSettingsDoc(await object.body.text()), etag: object.etag, exists: true };
}

export async function writeSettingsDoc(store: ObjectStore, prefix: string, doc: SettingsDoc, loaded: Pick<LoadedSettings, "etag" | "exists">) {
  const options = loaded.exists ? (loaded.etag ? { ifMatch: loaded.etag } : {}) : { ifNoneMatch: "*" as const };
  return (await store.put(settingsKey(prefix), serializeSettingsDoc(doc), { contentType: "application/json", ...options })).etag;
}

export interface SyncSettingsOptions extends Omit<SettingsSyncInput, "remote" | "local"> {
  store: ObjectStore;
  prefix: string;
  /** Read fresh on every attempt, so a change made mid-sync is not lost. */
  loadLocal(): Promise<SettingEntries>;
  /** Applies arrived entries to this browser's settings and saves the new local entries. */
  commit(plan: SettingsSyncPlan): Promise<void>;
  maxAttempts?: number;
}

/** Read, plan, write with If-Match, then apply locally; retried when another browser wrote in between. */
export async function syncSettings(options: SyncSettingsOptions): Promise<SettingsSyncPlan> {
  const attempts = options.maxAttempts ?? 4;
  for (let i = 0; ; i++) {
    const loaded = await readSettingsDoc(options.store, options.prefix);
    const plan = planSettingsSync({ ...options, local: await options.loadLocal(), remote: loaded.doc });
    try {
      if (plan.remote) await writeSettingsDoc(options.store, options.prefix, plan.remote, loaded);
    } catch (error) {
      if (error instanceof PreconditionFailedError && i + 1 < attempts) continue;
      throw error;
    }
    await options.commit(plan);
    return plan;
  }
}
