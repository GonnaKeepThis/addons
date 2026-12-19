import type { CommandBinding, Platform, StorageChange } from "./types";

/**
 * A platform held in memory: for tests, and the shape a new shell starts
 * from. Permissions are granted or refused by what `granted` holds; pages
 * and messages are recorded so a test can read what happened.
 */
export interface MemoryPlatform extends Platform {
  readonly data: Map<string, unknown>;
  readonly granted: Set<string>;
  readonly opened: string[];
  readonly sent: unknown[];
  /** Answers messages; default: undefined. */
  reply: (message: unknown) => unknown;
  bindings: CommandBinding[];
  /** What system.installType() answers. */
  install: string | undefined;
}

export function memoryPlatform(init: { data?: Record<string, unknown>; granted?: string[]; family?: Platform["family"] } = {}): MemoryPlatform {
  const data = new Map(Object.entries(structuredClone(init.data ?? {})));
  const granted = new Set(init.granted ?? []);
  const watchers = new Set<(changes: Record<string, StorageChange>) => void>();
  const added = new Set<() => void>();
  const removed = new Set<() => void>();
  const emit = (changes: Record<string, StorageChange>) => {
    if (Object.keys(changes).length) for (const w of watchers) w(changes);
  };
  const read = (keys: string | string[] | null) => {
    const list = keys === null ? [...data.keys()] : typeof keys === "string" ? [keys] : keys;
    const out: Record<string, unknown> = {};
    for (const k of list) if (data.has(k)) out[k] = structuredClone(data.get(k));
    return out;
  };
  const write = (items: Record<string, unknown>) => {
    const changes: Record<string, StorageChange> = {};
    for (const [k, v] of Object.entries(items)) {
      changes[k] = { oldValue: data.get(k), newValue: structuredClone(v) };
      data.set(k, structuredClone(v));
    }
    emit(changes);
  };
  const p: MemoryPlatform = {
    shell: "memory",
    family: init.family ?? "chromium",
    data,
    granted,
    opened: [],
    sent: [],
    reply: () => undefined,
    bindings: [],
    install: undefined,
    storage: {
      async get(keys) {
        return read(keys);
      },
      async set(items) {
        write(items);
      },
      // Read and write with nothing in between: memory has no other writer to wait for.
      async update(keys, change) {
        const got = read(typeof keys === "string" ? keys : [...keys]);
        const writes = change(got);
        if (!writes) return got;
        write(writes);
        return { ...got, ...structuredClone(writes) };
      },
      async remove(keys) {
        const changes: Record<string, StorageChange> = {};
        for (const k of typeof keys === "string" ? [keys] : keys) {
          if (!data.has(k)) continue;
          changes[k] = { oldValue: data.get(k) };
          data.delete(k);
        }
        emit(changes);
      },
      watch(keys, listener) {
        const w = (changes: Record<string, StorageChange>) => {
          if (!keys || keys.some((k) => k in changes)) listener(changes);
        };
        watchers.add(w);
        return () => watchers.delete(w);
      },
    },
    messages: {
      send: async <T>(message: unknown) => {
        p.sent.push(message);
        return p.reply(message) as T;
      },
    },
    permissions: {
      has: async (q) => [...(q.origins ?? []), ...(q.permissions ?? [])].every((x) => granted.has(x)),
      async request(q) {
        for (const x of [...(q.origins ?? []), ...(q.permissions ?? [])]) granted.add(x);
        for (const l of added) l();
        return true;
      },
      hasDataConsent: async () => true,
      onAdded(listener) {
        added.add(listener);
        return () => added.delete(listener);
      },
      async remove(q) {
        for (const x of [...(q.origins ?? []), ...(q.permissions ?? [])]) granted.delete(x);
        for (const l of removed) l();
        return true;
      },
      onRemoved(listener) {
        removed.add(listener);
        return () => removed.delete(listener);
      },
    },
    pages: {
      url: (path) => `memory://app${path}`,
      async open(pathOrUrl) {
        p.opened.push(pathOrUrl);
      },
      async openSettings() {
        p.opened.push("/options.html");
      },
      current: async () => undefined,
    },
    commands: {
      all: async () => p.bindings,
      canOpenSettings: () => true,
      async openSettings() {
        p.opened.push("shortcuts");
      },
    },
    files: { downloads: () => undefined, show: async () => undefined, showDownloads: () => undefined },
    system: { os: async () => "", version: () => "0.0.0", suggestedKeys: () => ({}), toolbarButton: () => undefined, installType: async () => p.install },
  };
  return p;
}
