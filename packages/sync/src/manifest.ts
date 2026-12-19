import { type Capture, type ObjectStore, PreconditionFailedError, readCapture } from "@gonnakeepthis/core";
import { z } from "zod";

/**
 * The remote library layout. Everything lives under one prefix so a bucket
 * can be shared with other data:
 *
 *   <prefix>manifest.json      every capture record plus deletion tombstones
 *   <prefix>files/<sha256>     media files, named by content hash
 *
 * One manifest instead of one object per record: a sync is one GET and one
 * PUT however large the library is, and the PUT is conditional on the ETag
 * that was read, so two browsers syncing at once cannot overwrite each other.
 * When nothing changed, a sync is a single HEAD (see syncLibrary).
 * Documented for other tools in docs/formats.md.
 */
export const SYNC_FORMAT = "gonnakeepthis-sync";
export const SYNC_VERSION = 1;

export function normalizePrefix(prefix: string): string {
  const trimmed = prefix.trim().replace(/^\/+/, "");
  return trimmed === "" || trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export const manifestKey = (prefix: string) => `${normalizePrefix(prefix)}manifest.json`;
export const filesPrefix = (prefix: string) => `${normalizePrefix(prefix)}files/`;
export const fileKey = (prefix: string, contentHash: string) => `${filesPrefix(prefix)}${contentHash}`;

const ManifestJson = z.object({
  format: z.literal(SYNC_FORMAT),
  version: z.literal(SYNC_VERSION),
  /** Random id fixed when the remote library is created; tells one remote library from another. */
  libraryId: z.string().min(1),
  updatedAt: z.string(),
  /**
   * Goes up by one on every write. Each device remembers the highest it saw
   * and refuses a lower one: whoever holds the bucket (or a server in front of it)
   * cannot serve an older manifest again unnoticed. Older versions do not
   * write it; a manifest without it is accepted but never lowers what was seen.
   */
  seq: z.number().int().nonnegative().optional(),
  // Validated one by one so one bad record cannot block sync.
  captures: z.array(z.unknown()),
  /** Capture id -> ISO time it was deleted. */
  tombstones: z.record(z.string(), z.string()),
  /** Capture id -> the device that deleted it (its roster id), for "deleted on <device>". Informational. */
  deletedBy: z.record(z.string(), z.string()).optional(),
});

export interface Manifest {
  libraryId: string;
  updatedAt: string;
  seq?: number;
  captures: Map<string, Capture>;
  tombstones: Map<string, string>;
  /** Which device deleted each tombstoned record, when it said (older versions don't). */
  deletedBy?: Map<string, string>;
  /**
   * Records this version cannot read (a newer schema written by an updated
   * browser, or damage). Written back verbatim and never merged, so an older
   * install cannot downgrade or drop them.
   */
  foreign: Map<string, unknown>;
}

export interface LoadedManifest {
  manifest: Manifest;
  /** Undefined when the manifest does not exist yet. */
  etag: string | undefined;
  exists: boolean;
  /** Records that failed validation; kept out of the merge, reported to the user. */
  invalid: string[];
}

export function emptyManifest(now = new Date()): Manifest {
  return { libraryId: crypto.randomUUID(), updatedAt: now.toISOString(), captures: new Map(), tombstones: new Map(), foreign: new Map() };
}

export async function readManifest(store: ObjectStore, prefix: string): Promise<LoadedManifest> {
  const key = manifestKey(prefix);
  const object = await store.get(key);
  if (!object) return { manifest: emptyManifest(), etag: undefined, exists: false, invalid: [] };

  let json: unknown;
  try {
    json = JSON.parse(await object.body.text());
  } catch {
    throw new Error(`${key} is not valid JSON; refusing to overwrite it.`);
  }
  const parsed = ManifestJson.safeParse(json);
  if (!parsed.success) throw new Error(`${key} is not a GonnaKeepThis sync manifest; refusing to overwrite it.`);

  const captures = new Map<string, Capture>();
  const foreign = new Map<string, unknown>();
  const invalid: string[] = [];
  for (const [i, raw] of parsed.data.captures.entries()) {
    // Older records are migrated; the upgraded shape goes back on the next write.
    const outcome = readCapture(raw);
    if (outcome.ok) {
      captures.set(outcome.capture.id, outcome.capture);
      continue;
    }
    const label = outcome.id ?? `record ${i}`;
    invalid.push(`${label}: ${outcome.reason === "newer" ? `written by a newer version (schema ${outcome.version})` : outcome.error}`);
    foreign.set(outcome.id ?? `#${i}`, raw);
  }
  return {
    manifest: {
      libraryId: parsed.data.libraryId,
      updatedAt: parsed.data.updatedAt,
      ...(parsed.data.seq !== undefined ? { seq: parsed.data.seq } : {}),
      captures,
      tombstones: new Map(Object.entries(parsed.data.tombstones)),
      ...(parsed.data.deletedBy ? { deletedBy: new Map(Object.entries(parsed.data.deletedBy)) } : {}),
      foreign,
    },
    etag: object.etag,
    exists: true,
    invalid,
  };
}

export function serializeManifest(manifest: Manifest): string {
  const captures: unknown[] = [...manifest.captures.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const [id, raw] of manifest.foreign) if (!manifest.captures.has(id)) captures.push(raw);
  return JSON.stringify({
    format: SYNC_FORMAT,
    version: SYNC_VERSION,
    libraryId: manifest.libraryId,
    updatedAt: manifest.updatedAt,
    ...(manifest.seq !== undefined ? { seq: manifest.seq } : {}),
    captures,
    tombstones: Object.fromEntries([...manifest.tombstones].sort()),
    ...(manifest.deletedBy?.size
      ? { deletedBy: Object.fromEntries([...manifest.deletedBy].filter(([id]) => manifest.tombstones.has(id)).sort()) }
      : {}),
  });
}

/**
 * Writes the manifest only if nobody else wrote it since `loaded` was read.
 * Throws PreconditionFailedError when someone did.
 */
export async function writeManifest(
  store: ObjectStore,
  prefix: string,
  manifest: Manifest,
  loaded: Pick<LoadedManifest, "etag" | "exists">,
): Promise<string | undefined> {
  const key = manifestKey(prefix);
  const options = loaded.exists
    ? loaded.etag
      ? { ifMatch: loaded.etag }
      : {}
    : { ifNoneMatch: "*" as const };
  return (await store.put(key, serializeManifest(manifest), { contentType: "application/json", ...options })).etag;
}

/** Read, change, write; retried when another writer got in between. */
export async function updateManifest(
  store: ObjectStore,
  prefix: string,
  change: (manifest: Manifest) => void,
  attempts = 4,
): Promise<void> {
  for (let i = 0; ; i++) {
    const loaded = await readManifest(store, prefix);
    change(loaded.manifest);
    loaded.manifest.updatedAt = new Date().toISOString();
    loaded.manifest.seq = (loaded.manifest.seq ?? 0) + 1;
    try {
      await writeManifest(store, prefix, loaded.manifest, loaded);
      return;
    } catch (error) {
      if (!(error instanceof PreconditionFailedError) || i + 1 >= attempts) throw error;
    }
  }
}
