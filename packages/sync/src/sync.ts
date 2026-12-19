import { type Capture, type ObjectStore, PreconditionFailedError, type StorageProvider, UploadRefusedError, personTouchedAt, sha256Hex, updateCapture } from "@gonnakeepthis/core";
import type { SyncBase, SyncBaseStore } from "./base-store";
import { type LoadedManifest, type Manifest, fileKey, filesPrefix, manifestKey, readManifest, writeManifest } from "./manifest";
import { mergeCapture, same } from "./merge";

const DAY = 24 * 60 * 60 * 1000;

export interface SyncOptions {
  local: StorageProvider;
  remote: ObjectStore;
  base: SyncBaseStore;
  /** Key prefix in the bucket. Default "gonnakeepthis/". */
  prefix?: string;
  now?: () => Date;
  /** Tombstones older than this are dropped. A browser offline for longer may bring deleted items back. */
  tombstoneTtlDays?: number;
  /**
   * Remote files no record points at are deleted once they are this old.
   * The delay protects a file another browser uploaded just before writing
   * its manifest.
   */
  orphanGraceDays?: number;
  /** Retries when another browser writes the manifest mid-sync. */
  maxAttempts?: number;
  onProgress?: (step: string) => void;
  /**
   * What to do when one sync would delete many of this device's records
   * because another device deleted them (a wipe by a lost device, a bug, a
   * shared shelf's member): "hold" (the default) keeps them here and reports them in
   * heldDeletes; "apply" deletes them; "restore" puts them back everywhere.
   */
  /**
   * The remote library was put back from an older copy, and the person said
   * to carry on from it: instead of stopping (RollbackError), this device
   * forgets what it last saw there, so nothing counts as deleted and what
   * it has goes back up. Never set without a person asking.
   */
  afterRestore?: boolean;
  massDelete?: "hold" | "apply" | "restore";
  /** Where records deleted by sync go first, so they can be brought back. */
  trash?: SyncTrash;
  /** This device's id, written beside the deletes it makes so others can say "deleted on <device>". */
  deviceId?: string;
}

/** Keeps what sync deletes on this device (packages/storage-local TrashStore fits). */
export interface SyncTrash {
  put(row: { id: string; record: unknown; file?: Blob; deletedAt: string; reason: string; by?: string }): Promise<void>;
}

/** Deletes from elsewhere that count as a mass delete, given this device's library size. */
function mostCommon(values: Array<string | undefined>): string | undefined {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function isMassDelete(deletes: number, librarySize: number): boolean {
  return deletes >= 50 || (deletes >= 10 && deletes >= librarySize * 0.2);
}

export interface SyncReport {
  /** Records sent to the remote, new or changed. */
  pushed: number;
  /** Records written locally, new or changed. */
  pulled: number;
  /** Records both sides had changed since the last sync. */
  merged: number;
  deletedLocally: number;
  deletedRemotely: number;
  uploadedFiles: number;
  downloadedFiles: number;
  removedRemoteFiles: number;
  /** Remote records this version cannot read; left untouched. */
  unreadableRemote: string[];
  /** Local records this version cannot read; left out of the sync untouched. */
  unreadableLocal: number;
  /** Per-record problems; the rest of the sync still went through. */
  errors: string[];
  /** Pictures the remote would not take (full, or read-only). They stay on this device; everything else still synced. */
  refusedUploads: number;
  refusedBecause?: "full" | "read-only";
  /** The remote refused the library's own list: nothing was agreed this round, so the next one sees the same choices again. */
  manifestRefused?: boolean;
  attempts: number;
  /** True when the remote library was created by this sync. */
  createdRemote: boolean;
  /** True when nothing had changed on either side, so only the manifest's ETag was read. */
  unchanged: boolean;
  /** Records another device deleted that were held back here as a mass delete (see SyncOptions.massDelete). */
  heldDeletes: string[];
  /** The device that deleted most of heldDeletes, when the manifest says. */
  heldBy?: string;
  /** Records another device deleted that this sync put back everywhere (massDelete "restore"). */
  restored: number;
  /** True when the remote library had gone back in time and this sync carried on from it (SyncOptions.afterRestore). */
  carriedOn?: boolean;
  /** Records the last sync saw here that were missing because the local library was erased and made again; brought back instead of deleted everywhere. */
  refilled?: number;
}

/** The decisions for one sync, before anything is written. Pure, so it can be tested on its own. */
export interface SyncPlan {
  next: Manifest;
  /** Records to write locally (new from the remote, or merged). */
  localPuts: Capture[];
  /** Ids to delete locally (deleted elsewhere). */
  localDeletes: string[];
  merged: number;
  deletedRemotely: number;
}

/** The remote library is older than one this device already saw: someone served an old copy again. Nothing was changed. */
export class RollbackError extends Error {
  constructor(
    readonly seen: number,
    readonly served: number,
    /** Pictures on this device, in the remote library, and on this device only: what carrying on would put back. */
    readonly counts?: { here: number; there: number; onlyHere: number },
  ) {
    super(`The remote library went back in time (version ${served}, this device already saw ${seen}). Nothing was changed. That happens when the bucket was restored from an older backup, or when someone serves an old copy on purpose.`);
    this.name = "RollbackError";
  }
}

/**
 * True when a person changed the record between two versions: their tags,
 * favourite, notes, or an edit to the picture itself. A delete loses only
 * against these. AI output, use counts, sightings, context and file swaps
 * change without anyone deciding to keep the picture.
 */
export function personEdited(before: Capture, after: Capture): boolean {
  return !same(before.user, after.user) || !same(before.made, after.made) || !same(before.edited, after.edited);
}

export function planSync(
  local: ReadonlyMap<string, Capture>,
  remote: Manifest,
  base: ReadonlyMap<string, Capture> | undefined,
  now: Date,
  tombstoneTtlDays = 90,
  /** Ids the local store holds but cannot read. Present, so never deleted anywhere. */
  localUnreadable: ReadonlySet<string> = new Set(),
  /** Records deleted elsewhere that this device puts back everywhere instead. */
  restore: ReadonlySet<string> = new Set(),
  /** Deletes this device took in at its last sync (SyncBase.gone). */
  gone: ReadonlyMap<string, string> = new Map(),
): SyncPlan {
  const nowIso = now.toISOString();
  const next: Manifest = {
    libraryId: remote.libraryId,
    updatedAt: nowIso,
    seq: (remote.seq ?? 0) + 1,
    captures: new Map(),
    tombstones: new Map(remote.tombstones),
    deletedBy: new Map(remote.deletedBy ?? []),
    foreign: new Map(remote.foreign),
  };
  const plan: SyncPlan = { next, localPuts: [], localDeletes: [], merged: 0, deletedRemotely: 0 };

  const ids = new Set([...local.keys(), ...remote.captures.keys(), ...(base?.keys() ?? [])]);
  for (const id of ids) {
    // A record a newer version wrote: neither merge nor delete it.
    if (remote.foreign.has(id)) continue;
    const L = local.get(id);
    const R = remote.captures.get(id);
    const B = base?.get(id);
    const T = remote.tombstones.get(id);

    // Here but unreadable by this version (a newer browser wrote it into the
    // local store via sync, or the row is damaged). Absent from `local` is not
    // a delete: leave the remote copy exactly as it is and change nothing here.
    if (localUnreadable.has(id)) {
      if (R) next.captures.set(id, R);
      continue;
    }

    if (L && R) {
      const M = mergeCapture(B, L, R);
      next.captures.set(id, M);
      next.tombstones.delete(id);
      if (!same(M, L)) plan.localPuts.push(M);
      if (B && !same(L, B) && !same(R, B)) plan.merged += 1;
    } else if (L) {
      // Deleted in another browser, and not edited here since. With a base,
      // "edited" is a comparison, so clock skew between browsers cannot matter.
      // Without one, keeping it is the person's act that counts: this device already took
      // that delete in and the picture is here again, or the record was made or edited
      // by a person after the delete.
      const keptAgain = !B && !!T && (gone.get(id) === T || L.createdAt > T);
      const untouched = B ? !personEdited(B, L) : !keptAgain && (personTouchedAt(L) ?? "") <= (T ?? "");
      if (T && untouched && !restore.has(id)) {
        plan.localDeletes.push(id);
      } else {
        // New here, edited here after a delete elsewhere, or lost remotely: (re)upload.
        next.captures.set(id, L);
        next.tombstones.delete(id);
      }
    } else if (R) {
      if (B && !personEdited(B, R)) {
        // Deleted here since the last sync, and no person edited it elsewhere since.
        // What a machine changed meanwhile (AI tags, uses, a better original) is
        // not a reason to bring back something a person removed.
        next.tombstones.set(id, nowIso);
        plan.deletedRemotely += 1;
      } else {
        // New remotely, or a person edited it elsewhere after it was deleted here: the edit wins.
        next.captures.set(id, R);
        plan.localPuts.push(R);
      }
    }
    // Neither side has it any more: nothing to do, any tombstone stays until it expires.
  }

  const cutoff = new Date(now.getTime() - tombstoneTtlDays * DAY).toISOString();
  for (const [id, deletedAt] of next.tombstones) if (deletedAt < cutoff) next.tombstones.delete(id);
  for (const id of next.deletedBy!.keys()) if (!next.tombstones.has(id)) next.deletedBy!.delete(id);
  return plan;
}

/**
 * Two-way sync between the local library and a remote bucket.
 *
 * The local store stays the primary copy: everything works offline and sync
 * only reconciles. Files never conflict (they are named by content hash), so
 * only records are merged, three-way against what both sides had at the last
 * sync. See planSync for the rules.
 *
 * Order matters for crash safety: files are uploaded before the manifest
 * that points at them, and downloaded before the local record that points at
 * them. Interrupted at any point, the next sync picks up where this one died.
 */
/** File uploads in flight at once. Browsers allow six connections a host; the rest stay for the manifest and the page. */
const UPLOADS_AT_ONCE = 4;

/**
 * Runs `work` on every item, at most `limit` at once, in order of start.
 * The first failure stops new work, lets the running ones end, and is thrown.
 */
async function eachAtMost<T>(limit: number, items: readonly T[], work: (item: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  let failed: { error: unknown } | undefined;
  const lane = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]!;
      try {
        await work(item);
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  if (failed) throw failed.error;
}

export async function syncLibrary(options: SyncOptions): Promise<SyncReport> {
  const prefix = options.prefix ?? "gonnakeepthis/";
  const now = options.now ?? (() => new Date());
  const progress = options.onProgress ?? (() => undefined);
  const maxAttempts = options.maxAttempts ?? 4;
  const { local, remote } = options;

  // The common case, a periodic sync with nothing new anywhere, costs one
  // HEAD instead of downloading the manifest and listing every file. A full
  // pass still runs once a day, for tombstone expiry and orphan clean-up.
  const known = await options.base.load();
  if (known?.manifestEtag && known.remoteId === remote.id && now().getTime() - Date.parse(known.syncedAt) < DAY) {
    const head = await remote.head(manifestKey(prefix));
    if (head?.etag === known.manifestEtag && sameLibrary(await local.listCaptures(), known.captures)) {
      progress("Done");
      return { ...emptyReport(1), unchanged: true };
    }
  }

  for (let attempt = 1; ; attempt++) {
    const report = emptyReport(attempt);

    progress("Reading the remote library");
    const loaded = await readManifest(remote, prefix);
    report.unreadableRemote = loaded.invalid;
    report.createdRemote = !loaded.exists;
    const remoteFiles = new Map((await remote.list(filesPrefix(prefix))).map((o) => [o.key, o]));

    const storedBase = await options.base.load();
    const sameRemote = !!storedBase && loaded.exists && storedBase.libraryId === loaded.manifest.libraryId && storedBase.remoteId === remote.id;
    const wentBack = sameRemote && storedBase.seq !== undefined && loaded.manifest.seq !== undefined && loaded.manifest.seq < storedBase.seq;
    if (wentBack && !options.afterRestore) {
      const here = await local.listCaptures();
      const onlyHere = here.filter((c) => !loaded.manifest.captures.has(c.id)).length;
      throw new RollbackError(storedBase.seq!, loaded.manifest.seq!, { here: here.length, there: loaded.manifest.captures.size, onlyHere });
    }
    if (wentBack) report.carriedOn = true;
    // A base from another bucket, or from a remote library that was wiped and
    // recreated, says nothing about this one. Without a base nothing is
    // treated as deleted, which errs on the side of keeping things.
    let base =
      !wentBack && storedBase && loaded.exists && storedBase.libraryId === loaded.manifest.libraryId && storedBase.remoteId === remote.id
        ? storedBase.captures
        : undefined;

    const localCaptures = new Map((await local.listCaptures()).map((c) => [c.id, c]));
    const localUnreadable = new Set(((await local.listUnreadable?.()) ?? []).map((u) => u.id));
    report.unreadableLocal = localUnreadable.size;
    // A library that was erased and made again here is not a person deleting
    // everything: forget what was seen, so all of it comes back instead of
    // being deleted on every device.
    // Typed loosely: a library from an older core has no birth().
    const localBirth = await (local as { birth?: () => Promise<string> }).birth?.();
    if (base && storedBase?.localBirth && localBirth && storedBase.localBirth !== localBirth) {
      let missing = 0;
      for (const id of base.keys()) if (!localCaptures.has(id) && !localUnreadable.has(id)) missing += 1;
      if (missing) report.refilled = missing;
      base = undefined;
    }
    const gone = base ? storedBase?.gone : undefined;
    let plan = planSync(localCaptures, loaded.manifest, base, now(), options.tombstoneTtlDays, localUnreadable, undefined, gone);
    // Never below what this device saw, even when an older version wrote the manifest without a seq.
    plan.next.seq = Math.max(loaded.manifest.seq ?? 0, sameRemote ? (storedBase.seq ?? 0) : 0) + 1;
    const massDelete = options.massDelete ?? "hold";
    if (massDelete !== "apply" && isMassDelete(plan.localDeletes.length, localCaptures.size)) {
      if (massDelete === "restore") {
        const seq = plan.next.seq;
        report.restored = plan.localDeletes.length;
        plan = planSync(localCaptures, loaded.manifest, base, now(), options.tombstoneTtlDays, localUnreadable, new Set(plan.localDeletes), gone);
        plan.next.seq = seq;
      } else {
        // Kept here: the next sync sees the same deletes and holds them again.
        report.heldDeletes = plan.localDeletes;
        const by = mostCommon(plan.localDeletes.map((id) => loaded.manifest.deletedBy?.get(id)));
        if (by) report.heldBy = by;
        plan.localDeletes = [];
      }
    }
    // Deletes this device makes say who made them.
    if (options.deviceId) {
      for (const id of plan.next.tombstones.keys()) {
        if (!loaded.manifest.tombstones.has(id)) plan.next.deletedBy!.set(id, options.deviceId);
      }
    }
    report.merged = plan.merged;
    report.deletedRemotely = plan.deletedRemotely;

    // 1. Files the remote will need, before the manifest that points at them.
    // A few at a time: a first sync of thousands, one request after another, takes minutes on latency alone.
    const uploading = new Map<string, Promise<unknown>>();
    // A picture the remote will not take stays out of this round: the remote keeps what it had of it
    // (nothing, or the earlier version), and so does the base, so the next sync offers it again.
    // Everything else goes on: changes, deletes and what other devices sent.
    const leaveOut = (capture: Capture) => {
      const there = loaded.manifest.captures.get(capture.id);
      if (there) plan.next.captures.set(capture.id, there);
      else plan.next.captures.delete(capture.id);
      report.refusedUploads += 1;
    };
    const upload = async (capture: Capture) => {
      const key = fileKey(prefix, capture.contentHash);
      // Two records with one file (a copy kept twice): the second waits for the first's upload.
      while (uploading.has(key)) await uploading.get(key)!.catch(() => undefined);
      if (remoteFiles.has(key)) return;
      // The remote said no to one file already: the rest are not tried, they would hear the same.
      if (report.refusedBecause) return leaveOut(capture);
      let done!: () => void;
      uploading.set(key, new Promise<void>((ok) => (done = ok)));
      try {
        const file = await local.getFile(capture.contentHash);
        // Link-only items travel as records; each browser fetches from the source.
        if (!file && capture.media.stored === "link") return;
        if (!file) {
          // Only an error when we were the ones supposed to provide it.
          if (localCaptures.has(capture.id)) report.errors.push(`${capture.id}: file missing locally, not uploaded`);
          if (!loaded.manifest.captures.has(capture.id)) plan.next.captures.delete(capture.id);
          return;
        }
        progress(`Uploading files (${report.uploadedFiles + 1})`);
        await remote.put(key, file, { contentType: capture.media.mimeType || "application/octet-stream" });
        remoteFiles.set(key, { key, size: file.size });
        report.uploadedFiles += 1;
      } catch (error) {
        if (!(error instanceof UploadRefusedError)) throw error;
        report.refusedBecause = error.reason;
        leaveOut(capture);
      } finally {
        uploading.delete(key);
        done();
      }
    };
    await eachAtMost(UPLOADS_AT_ONCE, [...plan.next.captures.values()], upload);
    report.pushed = countChanged(plan.next, loaded.manifest);

    // 2. The manifest, only if nobody wrote it since we read it.
    const changed = report.pushed > 0 || report.deletedRemotely > 0 || !loaded.exists || tombstonesChanged(plan.next, loaded);
    let manifestEtag = changed ? undefined : loaded.etag;
    // A store that takes no writes at all (a read-only key, a storage cap) refuses the library's own list too.
    // Then nothing goes out this round, but what other devices sent still comes in.
    let manifestRefused = false;
    if (changed) {
      progress("Writing the remote library");
      try {
        manifestEtag = await writeManifest(remote, prefix, plan.next, loaded);
      } catch (error) {
        if (error instanceof PreconditionFailedError && attempt < maxAttempts) continue;
        if (!(error instanceof UploadRefusedError)) throw error;
        manifestRefused = true;
        report.manifestRefused = true;
        report.refusedBecause = error.reason;
        report.refusedUploads = Math.max(report.refusedUploads, report.pushed);
        report.pushed = 0;
        report.deletedRemotely = 0;
      }
    }

    // 3. Local changes. Files first, then records.
    const appliedIds = new Set(plan.next.captures.keys());
    // The library page may have edited a record while this sync ran. Such a
    // record is left alone and out of the base; the next sync merges it.
    const untouchedSinceRead = async (id: string) => same(await local.getCapture(id), localCaptures.get(id));
    for (const capture of plan.localPuts) {
      try {
        // Link-only items have no file anywhere in the library; only their record moves.
        if (capture.media.stored === "file" && !(await local.getFile(capture.contentHash))) {
          progress(`Downloading files (${report.downloadedFiles + 1})`);
          const object = await remote.get(fileKey(prefix, capture.contentHash));
          if (!object) throw new Error("file missing remotely");
          const buffer = await object.body.arrayBuffer();
          if ((await sha256Hex(buffer)) !== capture.contentHash) throw new Error("remote file does not match its hash");
          await local.putFile(capture.contentHash, new Blob([buffer], { type: capture.media.mimeType }));
          report.downloadedFiles += 1;
        }
        // Written only if nobody edited the record here since it was read,
        // checked in the same transaction as the write (after the slow download).
        const before = localCaptures.get(capture.id);
        let applied = false;
        if (before) {
          await updateCapture(
            local,
            capture.id,
            (current) => {
              if (!same(current, before)) return undefined;
              applied = true;
              return capture;
            },
            { stamp: false },
          );
        } else if (!(await local.getCapture(capture.id))) {
          await local.putCapture(capture);
          applied = true;
        }
        if (!applied) {
          appliedIds.delete(capture.id);
          continue;
        }
        // The other side found a better original: this side's first file is no longer used.
        if (before && before.contentHash !== capture.contentHash) {
          const others = (await local.listCaptures()).some((c) => c.contentHash === before.contentHash);
          if (!others && localUnreadable.size === 0) await local.deleteFile(before.contentHash);
        }
        report.pulled += 1;
      } catch (error) {
        report.errors.push(`${capture.id}: ${error instanceof Error ? error.message : String(error)}`);
        // Left out of the base, so the next sync sees it as new again rather than as deleted here.
        appliedIds.delete(capture.id);
      }
    }
    // Deletes from elsewhere that were not applied here (changed while this sync
    // ran, or held as a wipe). They keep their place in the base, so the next
    // sync still compares against it: a copy since then is not a person's edit.
    const notDeleted = new Set<string>(report.heldDeletes);
    for (const id of plan.localDeletes) {
      if (!(await untouchedSinceRead(id))) {
        notDeleted.add(id);
        continue;
      }
      const capture = localCaptures.get(id);
      if (options.trash && capture) {
        const file = await local.getFile(capture.contentHash).catch(() => undefined);
        const by = loaded.manifest.deletedBy?.get(id);
        const row = { id, record: capture, deletedAt: now().toISOString(), reason: "sync", ...(by ? { by } : {}) };
        // The trash is a safety net, not a gate: a disk too full for a second copy of the file keeps the
        // record alone, and one too full for even that lets the delete go on. Refusing it would stop every sync.
        await options.trash
          .put({ ...row, ...(file ? { file } : {}) })
          .catch(() => (file ? options.trash!.put(row) : Promise.reject(new Error("no room"))))
          .catch((error: unknown) => console.warn(`GonnaKeepThis sync: no trash copy of ${id}`, error));
      }
      // One step where the store can: its own check also sees records this version cannot read and ones kept
      // while this sync ran, which the list taken at its start does not.
      if (local.removeCapture) await local.removeCapture(id);
      else {
        await local.deleteCapture(id);
        if (capture && !localUnreadable.size && ![...localCaptures.values()].some((c) => c.id !== id && c.contentHash === capture.contentHash)) {
          await local.deleteFile(capture.contentHash);
        }
      }
      report.deletedLocally += 1;
    }

    // Nothing was agreed with the remote: the base stays as it was, so the next sync that can write
    // still sees this device's changes as changes, and no remote file is touched.
    if (manifestRefused) {
      progress("Done");
      return report;
    }

    // 4. What both sides now agree on.
    const agreed = new Map<string, Capture>();
    for (const [id, capture] of plan.next.captures) {
      if (appliedIds.has(id)) agreed.set(id, capture);
      else {
        // Not applied here: keep the previous agreement so the next sync still merges three-way.
        const previous = base?.get(id);
        // Removed here while this sync ran: agree on what the remote now holds, so
        // the next sync reads the removal as a delete and not as a remote edit.
        if (localCaptures.has(id) && !(await local.getCapture(id))) agreed.set(id, capture);
        else if (previous && localCaptures.has(id)) agreed.set(id, previous);
      }
    }
    // The same for records a newer version wrote, which this one leaves alone:
    // once this browser is updated, its next sync still merges them three-way.
    for (const id of [...notDeleted, ...plan.next.foreign.keys()]) {
      const previous = base?.get(id);
      if (previous && !agreed.has(id)) agreed.set(id, previous);
    }
    const seen = Math.max(changed ? (plan.next.seq ?? 0) : (loaded.manifest.seq ?? 0), sameRemote ? (storedBase.seq ?? 0) : 0);
    const newBase: SyncBase = {
      libraryId: plan.next.libraryId,
      remoteId: remote.id,
      syncedAt: now().toISOString(),
      captures: agreed,
      ...(seen ? { seq: seen } : {}),
      ...(localBirth ? { localBirth } : {}),
    };
    const localNow = await local.listCaptures();
    // Deletes taken in: under these tombstones nothing is here. A held delete is not one.
    const here = new Set(localNow.map((c) => c.id));
    const taken = new Map([...plan.next.tombstones].filter(([id]) => !here.has(id) && !localUnreadable.has(id)));
    if (taken.size) newBase.gone = taken;
    // Only a sync that left both sides identical may be skipped next time.
    const clean =
      report.errors.length === 0 &&
      report.unreadableRemote.length === 0 &&
      plan.next.foreign.size === 0 &&
      agreed.size === plan.next.captures.size &&
      sameLibrary(localNow, agreed);
    if (clean && manifestEtag) newBase.manifestEtag = manifestEtag;
    await options.base.save(newBase);

    // 5. Remote files nothing points at any more, once they are old enough. Not while the remote holds
    // records only a newer build reads: those may point at files this build doesn't know to look for.
    if (plan.next.foreign.size > 0) {
      progress("Done");
      return report;
    }
    const graceCutoff = now().getTime() - (options.orphanGraceDays ?? 7) * DAY;
    const referenced = new Set([...plan.next.captures.values()].map((c) => fileKey(prefix, c.contentHash)));
    // Records only a newer build can read keep their files too: by id (a capture's first hash) and by the
    // hash they carry now, which differs once a better original replaced the first file.
    for (const [id, raw] of plan.next.foreign) {
      referenced.add(fileKey(prefix, id));
      const hash = (raw as { contentHash?: unknown } | null)?.contentHash;
      if (typeof hash === "string" && /^[0-9a-f]{64}$/.test(hash)) referenced.add(fileKey(prefix, hash));
    }
    for (const [key, info] of remoteFiles) {
      if (referenced.has(key) || !info.lastModified) continue;
      if (Date.parse(info.lastModified) > graceCutoff) continue;
      await remote.delete(key);
      report.removedRemoteFiles += 1;
    }

    progress("Done");
    return report;
  }
}

function emptyReport(attempts: number): SyncReport {
  return {
    pushed: 0,
    pulled: 0,
    merged: 0,
    deletedLocally: 0,
    deletedRemotely: 0,
    uploadedFiles: 0,
    downloadedFiles: 0,
    removedRemoteFiles: 0,
    unreadableRemote: [],
    unreadableLocal: 0,
    errors: [],
    refusedUploads: 0,
    attempts,
    createdRemote: false,
    unchanged: false,
    heldDeletes: [],
    restored: 0,
  };
}

function sameLibrary(local: readonly Capture[], agreed: ReadonlyMap<string, Capture>): boolean {
  return local.length === agreed.size && local.every((c) => same(c, agreed.get(c.id)));
}

function countChanged(next: Manifest, before: Manifest): number {
  let n = 0;
  for (const [id, capture] of next.captures) {
    const old = before.captures.get(id);
    if (!old || !same(old, capture)) n += 1;
  }
  return n;
}

function tombstonesChanged(next: Manifest, loaded: LoadedManifest): boolean {
  const a = next.tombstones;
  const b = loaded.manifest.tombstones;
  if (a.size !== b.size) return true;
  for (const [id, at] of a) if (b.get(id) !== at) return true;
  return false;
}
