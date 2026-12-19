import { extras } from "#gk-extras";
import { type BucketPreset, isBucket, needsLook, targetOf, type RemoteSettings, type SyncStatus } from "./remote-settings";

/**
 * Where this library syncs and how it went, in one line: the sync line in the
 * popup, the sidebar and the library (ui/SyncLine.tsx), and the Sync tile.
 * Pure, so the registry can use it without React.
 */

/** The provider, never the bucket name; "Your own storage" when it can't be told. */
const OWN = "Your own storage";
const SHORT: Record<BucketPreset, string> = {
  r2: "R2",
  aws: "S3",
  b2: "B2",
  minio: "MinIO",
  custom: OWN,
};

/** Who sync talks to, by name, for "Couldn't reach R2 just now". */
export function providerName(settings: RemoteSettings): string {
  return targetOf(settings).providerName(settings);
}

/** Where the library goes, for "what leaves this device" lines. */
export const leavesTo = (settings: RemoteSettings): string => targetOf(settings).leavesTo?.(settings) ?? "your own storage";

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export interface SyncLineView {
  dot: "on" | "warn" | "off";
  where: string;
  what: string;
  title: string;
}

/** Stored keys the line reads besides the settings and the status (the extras' own). */
export const lineKeys = (): readonly string[] => extras.sync?.lineKeys ?? [];

/** What the line says. Pure, for tests. `stored` holds what lineKeys() held. */
export function syncLineView(settings: RemoteSettings, status: SyncStatus | undefined, now = new Date(), stored: Readonly<Record<string, unknown>> = {}): SyncLineView {
  const base = bucketLine(settings, status);
  return extras.sync?.line?.({ settings, status, stored, now }, base) ?? base;
}

function bucketLine(settings: RemoteSettings, status: SyncStatus | undefined): SyncLineView {
  if (!settings.enabled) return { dot: "off", where: "Only on this device", what: "sync", title: "Your library is only on this device. Turn on sync" };
  const where = isBucket(settings) ? SHORT[settings.preset as BucketPreset] : providerName(settings);
  if (status?.state === "running") return { dot: "on", where, what: "syncing…", title: "Syncing now" };
  if (status?.state === "error" && status.older) return { dot: "warn", where, what: "stopped, needs you", title: status.message };
  if (needsLook(status)) return { dot: "warn", where, what: "needs a look", title: status!.message };
  // A blip (no connection, the far side busy) is not the person's problem until it lasts.
  if (status?.state === "error") return { dot: "off", where, what: "trying again soon", title: status.message };
  return { dot: "on", where, what: status ? `synced ${ago(status.at)}` : "sync on", title: where === OWN ? "Synced with your own storage" : `Synced with your own storage on ${where}` };
}
