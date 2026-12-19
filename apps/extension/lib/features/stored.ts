import { same } from "@gonnakeepthis/core";

/**
 * How one stored key maps to setting ids for settings sync, and back. The
 * stored keys stay the source of truth; these only translate. Features
 * declare theirs in lib/features; lib/settings-sync.ts lists them all.
 */

export type Values = Record<string, unknown>;

/** One stored key and the setting ids it holds. */
export interface StoredSetting {
  key: string;
  /** The ids this key holds, at non-default values. `skip`: ids that exist but must not travel from here right now. */
  project(raw: unknown): { values: Values; skip?: string[] };
  owns(id: string): boolean;
  /** The stored value with these ids changed (undefined = back to default), or undefined when they cannot be applied here. */
  apply(raw: unknown, changes: Values): unknown;
  /** Brings an older stored shape up to date. Runs before `project` or `apply` reads the key. */
  prepare?(area: { get(keys: string[]): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> }): Promise<unknown>;
  /** Other stored keys written together with a new value of this one. */
  alongside?(next: unknown): Record<string, unknown>;
}

export const obj = (raw: unknown): Record<string, unknown> => (raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, unknown>) } : {});
export const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : []);

/** A flat set of "<prefix><name>" = true ids over a stored list of names. */
export function listSetting(key: string, prefix: string): StoredSetting {
  return {
    key,
    project: (raw) => ({ values: Object.fromEntries(strings(raw).map((n) => [prefix + n, true])) }),
    owns: (id) => id.startsWith(prefix),
    apply(raw, changes) {
      const set = new Set(strings(raw));
      for (const [id, v] of Object.entries(changes)) {
        if (v === true) set.add(id.slice(prefix.length));
        else set.delete(id.slice(prefix.length));
      }
      return [...set];
    },
  };
}

/** Named fields of one stored object, each with its default. */
export function fieldsSetting(key: string, fields: Record<string, { path: string[]; fallback: unknown; ok?: (v: unknown) => boolean }>): StoredSetting {
  const read = (o: Record<string, unknown>, path: string[]) => path.reduce<unknown>((at, p) => (at && typeof at === "object" ? (at as Record<string, unknown>)[p] : undefined), o);
  return {
    key,
    project(raw) {
      const o = obj(raw);
      const values: Values = {};
      for (const [id, f] of Object.entries(fields)) {
        const v = read(o, f.path);
        if (v !== undefined && !same(v, f.fallback)) values[id] = v;
      }
      return { values };
    },
    owns: (id) => id in fields,
    apply(raw, changes) {
      const o = obj(raw);
      for (const [id, v] of Object.entries(changes)) {
        const f = fields[id];
        if (!f) continue;
        const value = v === undefined ? f.fallback : v;
        if (f.ok && !f.ok(value)) return undefined;
        let at = o;
        for (const p of f.path.slice(0, -1)) at = (at[p] = obj(at[p]));
        at[f.path.at(-1)!] = value;
      }
      return o;
    },
  };
}

/** Local and private-network addresses mean "this computer": never sent to another. */
export function isLocalAddress(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return (
      host === "localhost" ||
      host.endsWith(".local") ||
      host === "::1" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^f[cd][0-9a-f]{2}:/i.test(host)
    );
  } catch {
    return false;
  }
}

