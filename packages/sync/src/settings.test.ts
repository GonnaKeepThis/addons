import { describe, expect, it } from "vitest";
import {
  emptySettingsDoc,
  LEGACY_STAMP,
  legacyEntries,
  MemoryObjectStore,
  mergeEntry,
  parseSettingsDoc,
  planSettingsSync,
  readSettingsDoc,
  serializeSettingsDoc,
  type SettingEntries,
  type SettingEntry,
  settingsKey,
  stampChanges,
  syncSettings,
} from "./index";

const PREFIX = "gonnakeepthis/";
const T0 = Date.parse("2026-12-01T10:00:00.000Z");

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]! };
}

/** One browser: its settings (id -> value, absent = default), the entries it knows, what it does not take part in. */
function browser(name: string, skewMs = 0) {
  const state = {
    name,
    values: {} as Record<string, unknown>,
    entries: new Map() as SettingEntries,
    onlyHere: new Set<string>(),
    scopes: new Set<string>(["all"]),
    skewMs,
  };
  return state;
}
type Browser = ReturnType<typeof browser>;

const scopeOf = (id: string) => (id.includes("@") ? id.split("@")[1]! : "all");

function change(b: Browser, id: string, value: unknown, now: number) {
  const before = { ...b.values };
  if (value === undefined) delete b.values[id];
  else b.values[id] = value;
  // Only-here items are not stamped for sharing; they just change locally.
  if (b.onlyHere.has(id)) return;
  b.entries = stampChanges(b.entries, { [id]: before[id] }, { [id]: b.values[id] }, { now: now + b.skewMs, by: b.name });
}

async function sync(b: Browser, store: MemoryObjectStore, encrypted = true) {
  return syncSettings({
    store,
    prefix: PREFIX,
    encrypted,
    takesPart: (id) => !b.onlyHere.has(id) && b.scopes.has(scopeOf(id)),
    loadLocal: async () => b.entries,
    commit: async (plan) => {
      b.entries = plan.local;
      for (const [id, e] of plan.apply) {
        if (e.gone) delete b.values[id];
        else b.values[id] = e.v;
      }
    },
    maxAttempts: 8,
  });
}

describe("settings entries", () => {
  it("merge is commutative, associative and idempotent", () => {
    const r = rng(7);
    const stamps = ["2026-12-01T10:00:00.000Z", "2026-12-01T10:00:00.001Z", "2026-12-01T10:00:00.000Z"];
    const make = (): SettingEntry =>
      r.next() < 0.2 ? { at: r.pick(stamps), gone: true } : { v: r.pick([true, false, "file", { a: 1 }]), at: r.pick(stamps), by: r.pick(["a", "b"]) };
    for (let i = 0; i < 500; i++) {
      const [a, b, c] = [make(), make(), make()];
      expect(mergeEntry(a, b)).toEqual(mergeEntry(b, a));
      expect(mergeEntry(mergeEntry(a, b), c)).toEqual(mergeEntry(a, mergeEntry(b, c)));
      expect(mergeEntry(a, a)).toEqual(a);
    }
  });

  it("stamps only what changed, after everything seen, and marks a return to default as gone", () => {
    const seen: SettingEntries = new Map([["x", { v: 1, at: "2030-01-01T00:00:00.000Z" }]]);
    const next = stampChanges(seen, { a: true, b: "file" }, { a: true, b: undefined, c: 3 }, { now: T0 });
    expect(next.get("a")).toBeUndefined();
    expect(next.get("b")).toEqual({ at: "2030-01-01T00:00:00.001Z", gone: true });
    expect(next.get("c")).toEqual({ v: 3, at: "2030-01-01T00:00:00.001Z" });
  });

  it("round-trips and carries entries it cannot read", () => {
    const text = JSON.stringify({
      format: "gonnakeepthis-settings",
      version: 1,
      entries: { "a.b": { v: 1, at: "2026-12-01T10:00:00.000Z" }, "new.thing": { v2: "x", at: 5 } },
    });
    const doc = parseSettingsDoc(text);
    expect(doc.entries.get("a.b")).toEqual({ v: 1, at: "2026-12-01T10:00:00.000Z" });
    expect(doc.foreign.get("new.thing")).toEqual({ v2: "x", at: 5 });
    expect(JSON.parse(serializeSettingsDoc(doc))).toEqual(JSON.parse(text));
  });

  it("refuses to overwrite something that is not a settings file", () => {
    expect(() => parseSettingsDoc("{}")).toThrow(/not a GonnaKeepThis settings file/);
    expect(() => parseSettingsDoc("nope")).toThrow(/not valid JSON/);
  });
});

describe("planning a settings sync", () => {
  it("a fresh install with nothing changed writes nothing and overwrites nothing", () => {
    const remote = { entries: new Map([["saving.store", { v: "link", at: "2026-12-01T10:00:00.000Z" }]]), foreign: new Map() };
    const plan = planSettingsSync({ local: new Map(), remote, takesPart: () => true, encrypted: true });
    expect(plan.remote).toBeUndefined();
    expect(plan.apply.get("saving.store")?.v).toBe("link");
  });

  it("never writes secrets to a library that is not end-to-end encrypted, and removes any that are there", () => {
    const local: SettingEntries = new Map([["secret.ai.gemini", { v: "AQ.k", at: "2026-12-01T10:00:00.000Z" }]]);
    const remote = { entries: new Map([["secret.ai.fal", { v: "f", at: "2026-12-01T09:00:00.000Z" }]]), foreign: new Map([["secret.x", {}]]) };
    const plan = planSettingsSync({ local, remote, takesPart: () => true, encrypted: false });
    expect([...plan.remote!.entries.keys()]).toEqual([]);
    expect([...plan.remote!.foreign.keys()]).toEqual([]);
    expect(plan.apply.size).toBe(0);
  });

  it("carries other scopes and only-here items through without applying them", () => {
    const remote = {
      entries: new Map<string, SettingEntry>([
        ["shortcut.open-picker@chromium/mac", { v: "Command+Shift+Y", at: "2026-12-01T10:00:00.000Z" }],
        ["saving.store", { v: "link", at: "2026-12-01T10:00:00.000Z" }],
      ]),
      foreign: new Map(),
    };
    const local: SettingEntries = new Map([["saving.store", { v: "file", at: "2026-12-01T11:00:00.000Z" }]]);
    const plan = planSettingsSync({ local, remote, takesPart: (id) => !id.includes("@") && id !== "saving.store", encrypted: true });
    expect(plan.remote).toBeUndefined();
    expect(plan.apply.size).toBe(0);
  });

  it("asks instead of guessing when both browsers had their own value before settings sync", () => {
    const local = legacyEntries({ "overlay.enabled": false, "saving.store": "link" }, "Firefox on Mac");
    const remote = { entries: legacyEntries({ "overlay.enabled": true, "saving.store": "link", theme: "dark" }), foreign: new Map() };
    const plan = planSettingsSync({ local, remote, takesPart: () => true, encrypted: true });
    expect(plan.legacyConflicts).toEqual([{ id: "overlay.enabled", here: false, there: true }]);
    expect(plan.apply.has("overlay.enabled")).toBe(false);
    // Neither side is overwritten while it waits for the pick.
    expect(plan.remote).toBeUndefined();
    expect(plan.apply.get("theme")?.v).toBe("dark");
    // Any real change beats a value from before settings sync.
    const picked = stampChanges(plan.local, { "overlay.enabled": false }, { "overlay.enabled": true }, { now: T0 });
    expect(picked.get("overlay.enabled")!.at > LEGACY_STAMP).toBe(true);
  });
});

describe("settings sync between browsers", () => {
  it("a key removed while another browser was offline for months stays removed", async () => {
    const store = new MemoryObjectStore();
    const a = browser("A");
    const b = browser("B");
    change(a, "secret.ai.gemini", "AQ.1", T0);
    await sync(a, store);
    await sync(b, store);
    expect(b.values["secret.ai.gemini"]).toBe("AQ.1");
    change(a, "secret.ai.gemini", undefined, T0 + 1000);
    await sync(a, store);
    // B comes back 6 months later.
    await sync(b, store);
    expect(b.values["secret.ai.gemini"]).toBeUndefined();
  });

  it("an only-here key survives the shared one being removed elsewhere", async () => {
    const store = new MemoryObjectStore();
    const a = browser("A");
    const b = browser("B");
    change(a, "secret.ai.gemini", "AQ.shared", T0);
    await sync(a, store);
    await sync(b, store);
    b.onlyHere.add("secret.ai.gemini");
    change(b, "secret.ai.gemini", "AQ.mine", T0 + 10);
    change(a, "secret.ai.gemini", undefined, T0 + 20);
    await sync(a, store);
    await sync(b, store);
    expect(b.values["secret.ai.gemini"]).toBe("AQ.mine");
    const doc = (await readSettingsDoc(store, PREFIX)).doc;
    expect(doc.entries.get("secret.ai.gemini")?.gone).toBe(true);
  });

  it("writes only under the personal prefix", async () => {
    const store = new MemoryObjectStore();
    const a = browser("A");
    change(a, "saving.store", "link", T0);
    await sync(a, store);
    expect((await store.list("")).map((o) => o.key)).toEqual([settingsKey(PREFIX)]);
  });

  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    it(`converges with many browsers, skewed clocks, scopes and racing syncs (seed ${seed})`, async () => {
      const r = rng(seed);
      const store = new MemoryObjectStore();
      const scopes = ["firefox/mac", "firefox/other", "chromium/mac", "chromium/other"];
      const bs = Array.from({ length: 3 + r.int(8) }, (_, i) => {
        const b = browser(`b${i}`, (r.next() - 0.5) * 20 * 60_000);
        b.scopes.add(r.pick(scopes));
        return b;
      });
      const ids = ["saving.store", "overlay.enabled", "overlay.hidden.bluesky", "theme", "secret.ai.gemini", ...scopes.map((s) => `shortcut.open-picker@${s}`)];
      const values = [true, false, "file", "link", "dark", "Ctrl+Shift+K", undefined];
      let world = T0;
      // Last write per id, by real-world order of edits seen causally, is not knowable here;
      // what must hold: everyone ends equal, and every surviving value was written by someone.
      const written = new Map<string, Set<unknown>>();
      for (let step = 0; step < 60; step++) {
        world += r.int(90_000);
        const b = r.pick(bs);
        if (r.next() < 0.55) {
          const id = r.pick(ids.filter((x) => b.scopes.has(scopeOf(x))));
          const v = r.pick(values);
          change(b, id, v, world);
          written.set(id, (written.get(id) ?? new Set()).add(v));
        } else if (r.next() < 0.5) {
          // Two at once: the second write loses the If-Match race and retries.
          const c = r.pick(bs);
          await Promise.all([sync(b, store), sync(c, store)]);
        } else {
          await sync(b, store);
        }
      }
      for (let round = 0; round < 2; round++) for (const b of bs) await sync(b, store);
      const doc = (await readSettingsDoc(store, PREFIX)).doc;
      for (const b of bs) {
        for (const id of ids) {
          if (!b.scopes.has(scopeOf(id))) continue;
          const e = doc.entries.get(id);
          const expected = e && !e.gone ? e.v : undefined;
          expect(b.values[id], `${b.name} ${id}`).toEqual(expected);
          if (e && !e.gone) expect(written.get(id)?.has(e.v)).toBe(true);
        }
      }
      expect(serializeSettingsDoc(doc)).toBe(serializeSettingsDoc({ ...emptySettingsDoc(), entries: doc.entries }));
    });
  }
});
