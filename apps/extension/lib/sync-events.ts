/**
 * What each sync did, newest first, kept on this device (storage.local, last
 * 200). For the "What happened" history in Settings: when, from which
 * browser, how many items arrived or were sent, removed, files moved.
 */
import type { SyncReport } from "@gonnakeepthis/sync";
import { updateValue } from "./platform";

export const SYNC_EVENTS_KEY = "gonnakeepthis:sync-events";
const KEEP = 200;

export interface SyncEvent {
  at: string;
  /** This browser, as the devices list names it ("Firefox on Mac"). */
  browser: string;
  /** The bucket provider preset, or the id of a target the extras bring (lib/extras/types.ts). */
  target: string;
  state: "ok" | "error";
  /** Items that arrived from other browsers. */
  arrived: number;
  /** Items this browser sent. */
  sent: number;
  /** Deletes applied here (removed by another browser) and there (removed here). */
  removedHere: number;
  removedThere: number;
  files: number;
  message: string;
}

export function eventFrom(report: SyncReport | undefined, base: Pick<SyncEvent, "at" | "browser" | "target" | "state" | "message">): SyncEvent {
  return {
    ...base,
    arrived: report?.pulled ?? 0,
    sent: report?.pushed ?? 0,
    removedHere: report?.deletedLocally ?? 0,
    removedThere: report?.deletedRemotely ?? 0,
    files: (report?.uploadedFiles ?? 0) + (report?.downloadedFiles ?? 0),
  };
}

/** Quiet "up to date" runs aren't worth a line unless something went wrong. */
export const worthKeeping = (e: SyncEvent) => e.state === "error" || e.arrived + e.sent + e.removedHere + e.removedThere + e.files > 0;

export async function loadSyncEvents(): Promise<SyncEvent[]> {
  const raw = (await browser.storage.local.get(SYNC_EVENTS_KEY))[SYNC_EVENTS_KEY];
  return Array.isArray(raw) ? (raw as SyncEvent[]) : [];
}

export async function addSyncEvent(event: SyncEvent): Promise<void> {
  if (!worthKeeping(event)) return;
  await updateValue(SYNC_EVENTS_KEY, (stored) => [event, ...(Array.isArray(stored) ? (stored as SyncEvent[]) : [])].slice(0, KEEP));
}

/** How long an "up to date" line still points back at the sync that did the work. */
export const RECENT_WORK_MS = 15 * 60_000;

/**
 * The line for a sync that found nothing to do. Changes go out by themselves
 * about a minute after they are made, so a sync pressed right after often
 * finds the work done: then the line says when, and what that sync did.
 */
export function idleLine(events: readonly SyncEvent[], now = new Date()): string {
  const last = events.find((e) => e.state === "ok" && e.message.startsWith("Synced: "));
  if (!last || now.getTime() - Date.parse(last.at) > RECENT_WORK_MS) return "Up to date.";
  const at = new Date(last.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `Up to date. The sync at ${at} did it: ${last.message.slice("Synced: ".length)}`;
}
