import { type Capture, type LocalLibrary, PreconditionFailedError, saveDraft, updateCapture } from "@gonnakeepthis/core";
import { addTags, removeTag, withFavourite, withNotes, withUse } from "@gonnakeepthis/library";
import { describe, expect, it } from "vitest";
import { MemoryObjectStore, type SyncBaseStore, readManifest, syncLibrary } from "./index";

/**
 * Property tests: many browsers editing the same records and syncing in
 * random orders (some at the same moment, racing on the manifest), with
 * clocks that disagree by minutes. Whatever the order, once everyone has
 * synced they must hold the same library, and no edit may be lost.
 */

const PREFIX = "gonnakeepthis/";
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const TAGS = ["smug", "nod", "agree", "cringe", "wow", "nope"];

/** mulberry32: small, seedable, good enough to shuffle a test. */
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

interface Write<T> {
  value: T;
  stamp: string;
}

/** The i-th device's library and sync base, empty: which store a device keeps them in is the caller's to say. */
export type ConvergenceDevice = (i: number) => { local: LocalLibrary; base: SyncBaseStore };

async function simulate(device: ConvergenceDevice, seed: number, devices: number, steps: number) {
  const r = rng(seed);
  const remote = new MemoryObjectStore();
  let world = T0;
  const ds = Array.from({ length: devices }, (_, i) => {
    // Clocks up to 10 minutes apart, either way.
    const skew = (r.next() - 0.5) * 20 * 60_000;
    const now = () => new Date(world + skew);
    const { local, base } = device(i);
    const sync = async () => {
      try {
        await syncLibrary({ local, remote, base, prefix: PREFIX, now, maxAttempts: 8 });
      } catch (error) {
        // Lost every race this time: a later sync catches up, like the 15-minute alarm would.
        if (!(error instanceof PreconditionFailedError)) throw error;
      }
    };
    return { i, local, now, sync };
  });
  remote.now = () => new Date(world);

  let made = 0;
  const deleted = new Set<string>();
  const uses = new Map<string, number>();
  const notes = new Map<string, Write<string>[]>();
  const favs = new Map<string, Write<boolean>[]>();
  const added = new Set<string>();
  const removed = new Set<string>();

  const create = async (d: (typeof ds)[number]) => {
    const n = made++;
    const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n & 255, n >> 8, seed & 255])]);
    await saveDraft(
      { file, source: { site: "reddit", permalink: `https://reddit.com/r/x/${n}`, originalMediaUrl: `https://i.redd.it/${n}.png`, nsfw: false }, context: { replies: [] } },
      d.local,
      { now: d.now },
    );
  };
  const edit = async (d: (typeof ds)[number], id: string, change: (c: Capture, now: Date) => Capture) =>
    updateCapture(d.local, id, (c) => change(c, d.now()));

  for (const d of ds.slice(0, 2)) await create(d);
  for (const d of ds) await d.sync();

  for (let step = 0; step < steps; step++) {
    world += 1_000 + r.int(60_000);
    const d = r.pick(ds);
    const mine = (await d.local.listCaptures()).map((c) => c.id);
    const roll = r.next();
    const id = mine.length ? r.pick(mine) : undefined;
    if (roll < 0.05 || !id) {
      await create(d);
    } else if (roll < 0.2) {
      const tag = r.pick(TAGS);
      added.add(`${id}|${tag}`);
      await edit(d, id, (c, now) => addTags(c, [tag], now));
    } else if (roll < 0.28) {
      const before = await d.local.getCapture(id);
      const tag = before?.user.tags.length ? r.pick(before.user.tags) : undefined;
      if (tag) {
        removed.add(`${id}|${tag}`);
        await edit(d, id, (c, now) => removeTag(c, tag, now));
      }
    } else if (roll < 0.38) {
      const before = await d.local.getCapture(id);
      // Usually a new note, sometimes a line added to the current one.
      const text = r.next() < 0.3 && before?.user.notes ? `${before.user.notes}\n+${step}` : `note ${step} by d${d.i}`;
      const after = await edit(d, id, (c, now) => withNotes(c, text, now));
      if (after?.clock?.notes && after.clock.notes !== before?.clock?.notes) notes.set(id, [...(notes.get(id) ?? []), { value: text, stamp: after.clock.notes }]);
    } else if (roll < 0.48) {
      const before = await d.local.getCapture(id);
      const value = r.next() < 0.5;
      const after = await edit(d, id, (c, now) => withFavourite(c, value, now));
      if (after?.clock?.favourite && after.clock.favourite !== before?.clock?.favourite) favs.set(id, [...(favs.get(id) ?? []), { value, stamp: after.clock.favourite }]);
    } else if (roll < 0.63) {
      uses.set(id, (uses.get(id) ?? 0) + 1);
      await edit(d, id, (c, now) => withUse(c, now));
    } else if (roll < 0.66) {
      deleted.add(id);
      await d.local.deleteCapture(id);
    } else if (roll < 0.8) {
      await d.sync();
    } else {
      // Two browsers syncing at the same moment, racing on the manifest.
      const other = r.pick(ds.filter((x) => x !== d));
      await Promise.all([d.sync(), other.sync()]);
    }
  }

  // Everyone online again: a few rounds of syncs settle every difference.
  world += 60_000;
  for (let round = 0; round < 3; round++) for (const d of ds) await d.sync();

  const libraries = await Promise.all(ds.map(async (d) => (await d.local.listCaptures()).sort((a, b) => (a.id < b.id ? -1 : 1))));
  const manifest = [...(await readManifest(remote, PREFIX)).manifest.captures.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  return { libraries, manifest, deleted, uses, notes, favs, added, removed };
}

const latest = <T>(writes: Write<T>[] | undefined) => writes?.reduce((a, b) => (b.stamp > a.stamp ? b : a));

/**
 * The property test, on the devices `device` makes: all in one kind of store,
 * or a fleet that mixes stores, which must converge all the same.
 */
export function convergenceSuite(title: string, device: ConvergenceDevice): void {
  describe(title, () => {
    const seeds = Array.from({ length: 24 }, (_, i) => i + 1);
    it.each(seeds)("seed %i: same library everywhere, no edit lost", async (seed) => {
      const { libraries, manifest, deleted, uses, notes, favs, added, removed } = await simulate(device, seed, 3 + (seed % 4), 200);

      // Convergence: every browser holds exactly what the bucket holds.
      for (const library of libraries) expect(library).toEqual(manifest);

      for (const c of manifest) {
        // Tags only ever come from an edit.
        for (const t of c.user.tags) expect(added.has(`${c.id}|${t}`)).toBe(true);
        if (deleted.has(c.id)) continue;
        // A tag added and never removed anywhere is there.
        for (const t of TAGS) if (added.has(`${c.id}|${t}`) && !removed.has(`${c.id}|${t}`)) expect(c.user.tags).toContain(t);
        // Every use in every browser counts once.
        expect(c.usage.count).toBe(uses.get(c.id) ?? 0);
        // The last favourite set wins, by its clock.
        const fav = latest(favs.get(c.id));
        if (fav) expect(c.user.favourite).toBe(fav.value);
        // The last note written is in the note (others may be kept below it).
        const note = latest(notes.get(c.id));
        if (note) expect(c.user.notes ?? "").toContain(note.value);
      }
    }, 60_000);
  });
}
