import { extras } from "#gk-extras";
import { platform } from "./platform";
import { S3ObjectStore } from "@gonnakeepthis/storage-s3";
import type { ObjectStore } from "@gonnakeepthis/core";
import { EncryptedObjectStore, normalizePrefix } from "@gonnakeepthis/sync";
import { z } from "zod";
import type { SyncTarget } from "./extras/types";

/**
 * Remote storage settings. Kept in storage.local, never storage.sync: the
 * keys must not leave this browser through the browser vendor's sync.
 */
const BUCKET_PRESETS = ["aws", "r2", "b2", "minio", "custom"] as const;
/** A bucket of one's own, at any S3-compatible service. */
export type BucketPreset = (typeof BUCKET_PRESETS)[number];
/** Where sync goes: a bucket preset, or the id of a target the extras add (lib/extras/types.ts SyncTarget). */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type Preset = BucketPreset | (string & {});

/** Whether these settings sync with a bucket of one's own (and not with a target the extras add). */
export const isBucket = (s: Pick<RemoteSettings, "preset">): boolean => (BUCKET_PRESETS as readonly string[]).includes(s.preset);

/*
 * Extras (lib/extras) are read inside functions only, never while this
 * module loads: an extras module imports this one, so at load time its
 * export may not exist yet.
 */

/** The presets this build knows: the built-in ones and those the extras add. */
export function knownPresets(): string[] {
  return [...BUCKET_PRESETS, ...(extras.sync?.presets ?? []).map((t) => t.id)];
}

/** Whether this build can sync a stored record with this preset. A record with no preset gets the default, which it knows. */
export const isKnownPreset = (preset: unknown): boolean => preset === undefined || (typeof preset === "string" && knownPresets().includes(preset));

/** The stored record's preset, when this build doesn't know it: such a record is read with sync off and never written back. */
const unknownPresetOf = (raw: unknown): string | undefined => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const preset = (raw as Record<string, unknown>).preset;
  return isKnownPreset(preset) ? undefined : String(preset);
};

/** Settings stored by a build that syncs somewhere this one can't. Writing over them would lose where they point. */
export class UnknownPresetError extends Error {
  constructor(readonly preset: string) {
    super("The sync settings on this device were made by a version of GonnaKeepThis that syncs somewhere this one can't, so they were left as they are.");
    this.name = "UnknownPresetError";
  }
}

/**
 * Read tolerantly, because the stored record may come from another version
 * of the extension (a newer one, then an older build loaded again): a value
 * that cannot be read falls back on its own, so it never costs the keys and
 * tokens beside it, and fields this build does not know are kept and written
 * back as they were. A kind of storage this build does not know turns sync
 * off here rather than syncing somewhere else.
 * packages/compat holds stored shapes of every version; its tests read them.
 */
export const RemoteSettings = z.preprocess(
  (raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    let o = raw as Record<string, unknown>;
    if (!isKnownPreset(o.preset)) return { ...o, enabled: false, preset: "custom" };
    // Fields the extras' targets keep in this record, each read tolerantly like the ones below.
    for (const [key, field] of Object.entries(extras.sync?.fields ?? {})) {
      const parsed = field.safeParse(o[key]);
      o = parsed.success ? { ...o, [key]: parsed.data } : o;
    }
    return o;
  },
  z.looseObject({
    enabled: z.boolean().catch(false).default(false),
    /** A bucket preset, or the id of a target the extras add (knownPresets). */
    preset: z
      .custom<Preset>((v) => isKnownPreset(v) && v !== undefined)
      .catch("custom")
      .default("r2"),
    endpoint: z.string().catch("").default(""),
    region: z.string().catch("auto").default("auto"),
    bucket: z.string().catch("").default(""),
    prefix: z.string().catch("gonnakeepthis/").default("gonnakeepthis/"),
    pathStyle: z.boolean().catch(true).default(true),
    accessKeyId: z.string().catch("").default(""),
    secretAccessKey: z.string().catch("").default(""),
    /** 0 turns periodic sync off; "Sync now" still works. */
    autoSyncMinutes: z.number().int().min(0).max(24 * 60).catch(15).default(15),
    /** Bring my settings along: the settings this browser changed follow to the others (lib/settings-sync.ts). */
    settingsSync: z.boolean().catch(true).default(true),
    /** End-to-end encryption (packages/sync/src/vault.ts). The passphrase is never stored. */
    encrypt: z.boolean().catch(false).default(false),
    /** The library's master key once unlocked here, base64. Same trust as the secret key above. */
    masterKey: z.string().catch("").default(""),
  }),
);
export type RemoteSettings = z.infer<typeof RemoteSettings>;

export const SETTINGS_KEY = "gonnakeepthis:remote-storage";
export const STATUS_KEY = "gonnakeepthis:sync-status";

export interface SyncStatus {
  state: "running" | "ok" | "error";
  at: string;
  /** Plain words for people. */
  message: string;
  /** The technical line, shown only behind "Details". */
  detail?: string;
  /** How many changes this sync brought in from elsewhere (0: it found nothing new). */
  received?: number;
  /** What the extras noted about this sync (SyncExtras.afterSync), theirs to read; nothing else looks inside. */
  extra?: unknown;
  /**
   * Failures in a row that pass by themselves (no connection, the far side busy).
   * Below RETRY_QUIET it's not the person's problem yet: sync tries again soon.
   */
  tries?: number;
  /**
   * The remote library came back older than the one this device saw (a restored
   * backup): sync stopped, and these are the pictures here, there, and here only.
   * It carries on only when the person says so (lib/older-library.ts).
   */
  older?: { here: number; there: number; onlyHere: number };
}

/** Minutes before trying again after a failure that passes by itself, by tries in a row; the last one repeats. */
const BACKOFF = [1, 2, 5, 10, 15];
export const retryDelay = (tries: number): number => BACKOFF[Math.min(Math.max(tries, 1), BACKOFF.length) - 1]!;

/** From this many quiet failures in a row, the sync line asks for a look. */
export const RETRY_QUIET = 3;

/** Whether a status needs the person: an error that isn't still being retried quietly. */
export const needsLook = (s: SyncStatus | undefined): boolean => s?.state === "error" && !((s.tries ?? 0) > 0 && (s.tries ?? 0) < RETRY_QUIET);

/** The tone of a status line: a quiet retry is information, not an error. */
export const statusTone = (s: SyncStatus): SyncStatus["state"] | "info" => (s.state === "error" && !needsLook(s) ? "info" : s.state);

const parseSettings = (value: unknown): RemoteSettings => {
  const parsed = RemoteSettings.safeParse(value ?? {});
  return parsed.success ? parsed.data : RemoteSettings.parse({});
};

export async function loadSettings(): Promise<RemoteSettings> {
  return parseSettings((await platform().storage.get(SETTINGS_KEY))[SETTINGS_KEY]);
}

/**
 * Changes the sync settings as they are stored at that moment, with no other
 * write in between. For every change made after something was awaited: the
 * worker's sync and an open page both change these (a sign-in, a sign-out,
 * a switch), and a copy read before a network call may be out of date by
 * the time it is written back. `change` returns undefined to leave them.
 *
 * Throws UnknownPresetError, writing nothing, over a record for a target this
 * build doesn't know: the caller must stop there too, since whatever it
 * meant to do after the change (forget keys, say sync stopped) didn't happen.
 */
export async function changeSettings(change: (current: RemoteSettings) => RemoteSettings | undefined): Promise<RemoteSettings> {
  let out!: RemoteSettings;
  let refused: string | undefined;
  await platform().storage.update(SETTINGS_KEY, (got) => {
    const current = parseSettings(got[SETTINGS_KEY]);
    // A record for a target this build doesn't know stays as it is (read here with sync off).
    refused = unknownPresetOf(got[SETTINGS_KEY]);
    if (refused !== undefined) return undefined;
    const next = change(current);
    out = next ? RemoteSettings.parse(next) : current;
    return next ? { [SETTINGS_KEY]: out } : undefined;
  });
  if (refused !== undefined) throw new UnknownPresetError(refused);
  return out;
}

/** Stores these sync settings. Throws UnknownPresetError, writing nothing, over a record for a target this build doesn't know. */
export async function saveSettings(settings: RemoteSettings): Promise<void> {
  let refused: string | undefined;
  await platform().storage.update(SETTINGS_KEY, (got) => {
    refused = unknownPresetOf(got[SETTINGS_KEY]);
    return refused === undefined ? { [SETTINGS_KEY]: RemoteSettings.parse(settings) } : undefined;
  });
  if (refused !== undefined) throw new UnknownPresetError(refused);
}

export async function loadStatus(): Promise<SyncStatus | undefined> {
  return (await platform().storage.get(STATUS_KEY))[STATUS_KEY] as SyncStatus | undefined;
}

export async function saveStatus(status: SyncStatus): Promise<void> {
  await platform().storage.set({ [STATUS_KEY]: status });
}

/** A bucket of one's own, at any S3-compatible service. */
const bucketTarget = (id: BucketPreset, name: string): SyncTarget => ({
  id,
  store: bucketStore,
  origin: bucketOrigin,
  missing: bucketMissing,
  providerName: () => name,
  leavesTo: () => "your own storage",
});

const BUCKET_TARGETS: readonly SyncTarget[] = [
  bucketTarget("r2", "R2"),
  bucketTarget("aws", "S3"),
  bucketTarget("b2", "B2"),
  bucketTarget("minio", "MinIO"),
  bucketTarget("custom", "your own storage"),
];

/** Where these settings sync to: a built-in bucket or a target the extras add. */
export function presetTarget(s: Pick<RemoteSettings, "preset">): SyncTarget | undefined {
  const preset: string = s.preset;
  return BUCKET_TARGETS.find((t) => t.id === preset) ?? extras.sync?.presets?.find((t) => t.id === preset);
}

/** Parsed settings always hold a preset this build knows; "custom" stands in for safety. */
export const targetOf = (s: Pick<RemoteSettings, "preset">): SyncTarget => presetTarget(s) ?? BUCKET_TARGETS.find((t) => t.id === "custom")!;

/** Empty when complete, otherwise what is missing, for the UI. */
export function missingFields(s: RemoteSettings): string[] {
  return targetOf(s).missing(s);
}

function bucketMissing(s: RemoteSettings): string[] {
  const missing: string[] = [];
  if (!/^https?:\/\/[^/]+/.test(s.endpoint)) missing.push("endpoint");
  if (!s.bucket.trim()) missing.push("bucket");
  if (!s.region.trim()) missing.push("region");
  if (!s.accessKeyId.trim()) missing.push("access key ID");
  if (!s.secretAccessKey) missing.push("secret access key");
  return missing;
}

/**
 * The host permission the endpoint needs. Match patterns ignore ports, and
 * virtual-hosted buckets live on a subdomain of the endpoint.
 */
export function originPattern(s: RemoteSettings): string {
  return targetOf(s).origin(s);
}

function bucketOrigin(s: RemoteSettings): string {
  const url = new URL(s.endpoint);
  return s.pathStyle ? `${url.protocol}//${url.hostname}/*` : `${url.protocol}//*.${url.hostname}/*`;
}

/** The bucket as sync sees it: encrypted when the library is. */
export function buildStore(s: RemoteSettings): ObjectStore {
  const plain = buildPlainStore(s);
  if (!s.encrypt) return plain;
  if (!s.masterKey) throw new Error("This library is encrypted. Enter its passphrase in the Control Center, Sync, under Change storage.");
  return new EncryptedObjectStore(plain, s.masterKey);
}

/** The bucket itself, for the connection test and for unlocking. */
export function buildPlainStore(s: RemoteSettings): ObjectStore {
  return targetOf(s).store(s);
}

function bucketStore(s: RemoteSettings): ObjectStore {
  return new S3ObjectStore({
    endpoint: s.endpoint.trim(),
    region: s.region.trim(),
    bucket: s.bucket.trim(),
    pathStyle: s.pathStyle,
    credentials: { accessKeyId: s.accessKeyId.trim(), secretAccessKey: s.secretAccessKey },
  });
}

export const prefixOf = (s: RemoteSettings) => normalizePrefix(s.prefix);

export function isSyncNowRequest(message: unknown): message is { type: "gonnakeepthis/sync-now" } {
  return typeof message === "object" && message !== null && (message as { type?: unknown }).type === "gonnakeepthis/sync-now";
}
