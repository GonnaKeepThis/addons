import { Capture, mergeRecords, readCapture, type StorageProvider, sha256Hex } from "@gonnakeepthis/core";
import { normalizeTag } from "./edit";
import { openZipEntry, type ZipEntry, zipEntries } from "./zip-read";
import { type ZipInput, zipBlob } from "./zip-write";
import { z } from "zod";

/**
 * The portable library: a zip holding `library.json` and `files/<hash>.<ext>`.
 * Unzipped, it is a plain folder anyone can browse.
 */
export const EXPORT_FORMAT = "gonnakeepthis-library";
export const EXPORT_VERSION = 1;
/** The records file, at the root of an export zip and of a Folder copy. */
export const LIBRARY_JSON = "library.json";
const MANIFEST = LIBRARY_JSON;

/**
 * A pack is an export of a chosen set, made to be shared: the same zip, plus
 * this block, with everything personal taken out of each record (notes,
 * favourites, use history, other sightings). Older versions ignore the block
 * and import a pack as a plain export.
 */
export const PackInfo = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  author: z.string().max(80).optional(),
  /** What others may do with it, in the author's words or an SPDX id. */
  license: z.string().max(80).optional(),
});
export type PackInfo = z.infer<typeof PackInfo>;

const Manifest = z.object({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: z.string(),
  pack: PackInfo.optional(),
  // Validated one by one so a single bad record does not sink the import.
  captures: z.array(z.unknown()),
});

const EXTENSIONS: Record<string, string> = {
  "image/gif": "gif",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export function fileName(capture: Capture): string {
  return `files/${capture.contentHash}.${EXTENSIONS[capture.media.mimeType] ?? "bin"}`;
}

/** A readable download name: subreddit, post title (or the picture's own title), short hash. */
export function downloadName(capture: Capture): string {
  const ext = fileName(capture).split(".").at(-1) ?? "bin";
  // Something you made goes out under its own words only: no community, post title or file path of where it was cut from.
  if (capture.made) {
    const said = capture.made.recipe.captions
      .map((c) => c.text)
      .join(" ")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60);
    return `${said || (ext === "gif" ? "gif" : "clip")}-${capture.contentHash.slice(0, 8)}.${ext}`;
  }
  const { postTitle, mediaText, caption } = capture.context;
  const words = [capture.source.community, postTitle || mediaText || caption]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return `${words || "reaction"}-${capture.contentHash.slice(0, 8)}.${ext}`;
}

export interface ExportResult {
  /** The zip, made of references to the stored files: nothing is read into memory together. */
  zip: Blob;
  captures: number;
  /** Records whose file was missing from storage; exported without it. */
  missingFiles: string[];
}

export interface ExportOptions {
  now?: Date;
  /** Only these records (a selection); the whole library when left out. */
  ids?: readonly string[];
  /** After each file is read, with how many of `total` are done. */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** Who added it to a pack (schema 18) means something only inside that pack: never in a file or another library. */
export const withoutAdded = ({ added: _added, ...capture }: Capture): Capture => capture;

/**
 * The library, or a chosen part of it, as a zip Import takes back. Files go
 * in as they are stored, one read at a time (zip-write.ts), so a library of
 * videos exports without holding them in memory.
 */
export async function exportLibrary(storage: StorageProvider, options: ExportOptions | Date = {}): Promise<ExportResult> {
  const opts: ExportOptions = options instanceof Date ? { now: options } : options;
  let all = await storage.listCaptures();
  if (opts.ids) {
    const wanted = new Set(opts.ids);
    all = all.filter((c) => wanted.has(c.id));
  }
  const captures = all.map(withoutAdded);
  const missingFiles: string[] = [];
  const files: ZipInput[] = [];
  const named = new Set<string>();
  for (const capture of captures) {
    const name = fileName(capture);
    if (named.has(name)) continue;
    const file = await storage.getFile(capture.contentHash);
    if (!file) {
      // A link-only item is exported as its record; its file lives at the source.
      if (capture.media.stored !== "link") missingFiles.push(capture.id);
      continue;
    }
    named.add(name);
    files.push({ name, data: file });
  }
  const manifest = new Blob([libraryJson(captures, opts.now)], { type: "application/json" });
  const byName = new Map<string, string[]>();
  for (const c of captures) byName.set(fileName(c), [...(byName.get(fileName(c)) ?? []), c.id]);
  const zip = await zipBlob([...files, { name: MANIFEST, data: manifest }], {
    // A stored file the browser can no longer read: the record still goes in, the file is named as missing.
    onUnreadable: (name) => missingFiles.push(...(byName.get(name) ?? [])),
    ...(opts.now ? { date: opts.now } : {}),
    ...(opts.signal ? { signal: opts.signal } : {}),
    onFile: (done) => opts.onProgress?.(Math.min(done, files.length), files.length),
  });
  return { zip, captures: captures.length, missingFiles };
}

/** What a shared copy keeps: the picture, where it came from, its tags and AI labels. */
export function packRecord(capture: Capture): Capture {
  const { clock, ...rest } = capture;
  // The edit times of personal fields stay personal too.
  const { favourite: _f, notes: _n, notForAi: _a, ...shared } = clock ?? {};
  return {
    ...rest,
    sightings: [],
    user: { tags: capture.user.tags, favourite: false },
    usage: { count: 0, recent: [] },
    ...(Object.keys(shared).length ? { clock: shared } : {}),
  };
}

/** The tag every item from a pack gets on import, so the set can be found or removed together. */
export const packTag = (pack: Pick<PackInfo, "name">) => normalizeTag(`pack: ${pack.name}`);

export async function exportPack(storage: StorageProvider, ids: readonly string[], pack: PackInfo, now = new Date()): Promise<ExportResult> {
  const info = PackInfo.parse(pack);
  const files: ZipInput[] = [];
  const captures: Capture[] = [];
  const missingFiles: string[] = [];
  for (const id of ids) {
    const capture = await storage.getCapture(id);
    if (!capture) continue;
    const file = await storage.getFile(capture.contentHash);
    if (!file) {
      // A link-only item goes in as a link: the pack points at the source instead of carrying the file.
      if (capture.media.stored === "link") captures.push(withoutAdded(packRecord(capture)));
      else missingFiles.push(id);
      continue;
    }
    captures.push(withoutAdded(packRecord(capture)));
    files.push({ name: fileName(capture), data: file });
  }
  const manifest = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), pack: info, captures };
  files.push({ name: MANIFEST, data: new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" }) });
  return { zip: await zipBlob(files, { date: now }), captures: captures.length, missingFiles };
}

export interface ImportResult {
  /** Set when the zip was a pack. */
  pack?: PackInfo;
  added: number;
  merged: number;
  /** One line per record that could not be imported, with the reason. */
  errors: string[];
}

/**
 * library.json as an export holds it: every record, nothing else. Folder
 * writes the same file next to its pictures, so a Folder copy is an unzipped
 * export and brings the whole library back (importLibraryFolder).
 */
export function libraryJson(captures: readonly Capture[], now = new Date()): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), captures }, null, 2);
}

/** Whether a library.json is a GonnaKeepThis export (and not some other tool's file of that name). */
export function isLibraryJson(text: string): boolean {
  try {
    return Manifest.safeParse(JSON.parse(text)).success;
  } catch {
    return false;
  }
}

/**
 * Brings a library back from a folder: its library.json and the pictures
 * beside it, under any names (a Folder copy names them for people). Each
 * file is matched to its record by content, so renamed or re-sorted files
 * still find their tags. Only files whose size some record has are read,
 * one at a time, and none is held: a folder of videos imports in the
 * memory of one.
 */
export async function importLibraryFolder(storage: StorageProvider, manifestText: string, files: readonly Blob[]): Promise<ImportResult> {
  const manifest = parseManifest(manifestText);
  const sizes = new Set<number>();
  for (const entry of manifest.captures) {
    const size = (entry as { media?: { byteSize?: unknown } } | null)?.media?.byteSize;
    if (typeof size === "number") sizes.add(size);
  }
  // A record from an old version without a size: every file has to be looked at.
  const anySize = manifest.captures.some((e) => typeof (e as { media?: { byteSize?: unknown } } | null)?.media?.byteSize !== "number");
  const byHash = new Map<string, Blob>();
  for (const file of files) {
    if (!anySize && !sizes.has(file.size)) continue;
    byHash.set(await sha256Hex(await file.arrayBuffer()), file);
  }
  return importRecords(storage, manifest, async (c) => byHash.get(c.contentHash), "folder");
}

/**
 * Imports an export into storage. Records already present are merged rather
 * than replaced, so importing the same file twice is harmless and importing
 * from another browser adds its tags. The zip is read a file at a time
 * (zip-read.ts), so an export of any size imports in little memory.
 */
export async function importLibrary(storage: StorageProvider, zip: Blob | Uint8Array): Promise<ImportResult> {
  const blob = zip instanceof Blob ? zip : new Blob([new Uint8Array(zip) as Uint8Array<ArrayBuffer>]);
  let entries: Map<string, ZipEntry>;
  try {
    entries = new Map((await zipEntries(blob)).map((e) => [e.name, e]));
  } catch {
    throw new Error("Not a zip file.");
  }
  const raw = entries.get(MANIFEST);
  if (!raw) throw new Error(`The zip has no ${MANIFEST}.`);
  const text = await (await openZipEntry(blob, raw)).text();
  return importRecords(storage, parseManifest(text), async (c) => {
    const entry = entries.get(fileName(c));
    return entry ? openZipEntry(blob, entry) : undefined;
  }, "export");
}

function parseManifest(text: string): z.infer<typeof Manifest> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${MANIFEST} is not valid JSON.`);
  }
  const manifest = Manifest.safeParse(json);
  if (!manifest.success) throw new Error(`${MANIFEST} is not a GonnaKeepThis library export.`);
  return manifest.data;
}

async function importRecords(
  storage: StorageProvider,
  manifest: z.infer<typeof Manifest>,
  fileFor: (capture: Capture) => Promise<Blob | undefined>,
  from: "export" | "folder",
): Promise<ImportResult> {
  const pack = manifest.pack;
  const result: ImportResult = { added: 0, merged: 0, errors: [], ...(pack ? { pack } : {}) };
  // A pack's records come from someone else: they are matched by file, not
  // by id, and only add tags to what is already here.
  const byHash = pack ? new Map((await storage.listCaptures()).map((c) => [c.contentHash, c])) : undefined;
  for (const [i, entry] of manifest.captures.entries()) {
    // Exports from older versions are migrated on the way in.
    const parsed = readCapture(entry);
    if (!parsed.ok) {
      const detail = parsed.reason === "newer" ? `made by a newer version (schema ${parsed.version})` : parsed.error;
      result.errors.push(`${parsed.id ?? `record ${i}`}: ${detail}`);
      continue;
    }
    let incoming = withoutAdded(parsed.capture);
    if (pack) {
      const clean = packRecord(incoming);
      incoming = { ...clean, user: { ...clean.user, tags: [...new Set([...clean.user.tags.map(normalizeTag), packTag(pack)])] } };
      const same = byHash!.get(incoming.contentHash);
      if (same) {
        const tags = [...new Set([...same.user.tags, ...incoming.user.tags])];
        if (tags.length !== same.user.tags.length) await storage.putCapture({ ...same, user: { ...same.user, tags }, updatedAt: new Date().toISOString() });
        result.merged += 1;
        continue;
      }
      // A fresh id: someone else's ids mean nothing here.
      incoming = { ...incoming, id: crypto.randomUUID() };
    }
    const existing = await storage.getCapture(incoming.id);
    // Only read when it is needed: a file already here is not read again.
    const needed = !(await storage.getFile(incoming.contentHash));
    const bytes = needed ? await fileFor(incoming).catch(() => undefined) : undefined;

    if (needed && (bytes || incoming.media.stored === "file")) {
      if (!bytes) {
        result.errors.push(`${incoming.id}: file missing from the ${from}`);
        // A folder lost a file (deleted or moved by hand): the record still
        // comes back, kept as a link to where it was found, when there is one.
        if (from === "folder" && /^https?:/.test(incoming.source.originalMediaUrl) && !incoming.made && !incoming.edited) {
          incoming = { ...incoming, media: { ...incoming.media, stored: "link" } };
          if (existing) await storage.putCapture(mergeCaptures(existing, incoming));
          else await storage.putCapture(incoming);
          result[existing ? "merged" : "added"] += 1;
        }
        continue;
      }
      const buffer = await bytes.arrayBuffer();
      if ((await sha256Hex(buffer)) !== incoming.contentHash) {
        result.errors.push(`${incoming.id}: file does not match its hash`);
        continue;
      }
      await storage.putFile(incoming.contentHash, new Blob([buffer], { type: incoming.media.mimeType }));
      incoming = { ...incoming, media: { ...incoming.media, stored: "file" } };
    }

    if (existing) {
      await storage.putCapture(mergeCaptures(existing, incoming));
      result.merged += 1;
    } else {
      await storage.putCapture(incoming);
      result.added += 1;
    }
  }
  return result;
}

/**
 * Merges two copies of the same capture: the sync rules without a base
 * (core mergeRecords). Tags union, other fields by their later edit, notes
 * keep both texts, usage keeps the higher count.
 */
export function mergeCaptures(a: Capture, b: Capture): Capture {
  return mergeRecords(undefined, a, b);
}
