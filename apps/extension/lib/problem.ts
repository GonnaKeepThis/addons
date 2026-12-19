import { extras } from "#gk-extras";
import { PreconditionFailedError } from "@gonnakeepthis/core";
import { S3Error, S3UploadRefusedError } from "@gonnakeepthis/storage-s3";
import {
  NeedsPassphraseError,
  RollbackError,
  RosterError,
  RosterRollbackError,
  StaleEpochError,
  UnknownEpochError,
  WrongPassphraseError,
} from "@gonnakeepthis/sync";
import { UnknownPresetError } from "./remote-settings";

/** What went wrong, for people: what happened and what to do, with the technical line kept for a Details toggle. */
export interface Problem {
  message: string;
  /** The raw error, shown only behind "Details". */
  detail?: string;
}

const raw = (error: unknown) => (error instanceof Error ? `${error.name !== "Error" ? `${error.name}: ` : ""}${error.message}` : String(error));

/** A network failure from fetch, in Chrome ("Failed to fetch"), Firefox ("NetworkError when…") or Safari ("Load failed"). */
export function isUnreachable(error: unknown): boolean {
  const extra = extras.errors?.isUnreachable?.(error);
  if (extra !== undefined) return extra;
  return error instanceof TypeError && /fetch|network|load failed/i.test(error.message);
}

/**
 * A failure that passes by itself: no connection (a laptop waking up, a train
 * tunnel), the far side busy or briefly down, another device syncing at the
 * same moment. Sync tries again soon and says nothing alarming unless it lasts.
 */
export function passesByItself(error: unknown): boolean {
  const extra = extras.errors?.passesByItself?.(error);
  if (extra !== undefined) return extra;
  if (isUnreachable(error) || error instanceof PreconditionFailedError) return true;
  if (error instanceof S3Error) return error.status === 429 || error.status >= 500;
  return false;
}

/** The far side's reference code for this failure, if it gave one: it leads a report to the exact log lines. */
export function refOf(error: unknown): string | undefined {
  return extras.errors?.refOf?.(error);
}

/**
 * Logs a background failure that never stops anything. A failure that passes
 * by itself goes in as information: Chrome lists console warnings and errors
 * on the extension's Errors page, and a laptop waking up is not an error.
 */
export function logFailure(what: string, error: unknown): void {
  (passesByItself(error) ? console.info : console.warn)(`GonnaKeepThis: ${what}`, error);
}

/** Turns any error from sync, the bucket or a target the extras add into plain words. Never returns an empty message. */
export function explain(error: unknown): Problem {
  const extra = extras.errors?.explain?.(error);
  if (extra) return extra.message ? extra : { ...extra, message: "Something went wrong. Nothing was lost; the next sync tries again." };
  const detail = raw(error);
  const say = (message: string): Problem => ({ message, detail });

  if (error instanceof PreconditionFailedError) {
    return say("Another device was syncing at the same moment, several times in a row. Nothing was lost; the next sync tries again.");
  }
  if (error instanceof RosterRollbackError) {
    return say(
      "The device list in your bucket is older than one this device already saw, so it stopped to be safe. That happens when the bucket was restored from a backup. Nothing was changed.",
    );
  }
  if (error instanceof NeedsPassphraseError) return say("This device needs the library's passphrase once. Enter it in the Control Center, Sync, under Change storage.");
  if (error instanceof RosterError) {
    return say("The list of your devices in the bucket doesn't check out, so this device didn't change it. Your library is untouched.");
  }
  if (error instanceof RollbackError) return say("The library that came back is older than the one on this device, so sync stopped here. Nothing was changed. Open the Control Center, Sync, to carry on.");
  if (error instanceof WrongPassphraseError) return say("That passphrase doesn't open this library. Check it and try again.");
  if (error instanceof UnknownEpochError) {
    return say("Another device changed the library's key, and this device doesn't have the new one yet. Sync again in a minute; if it stays, this device may have been removed.");
  }
  if (error instanceof StaleEpochError) {
    return say("A file in the bucket was written under an old library key, so it was ignored. The next sync from a current device fixes it.");
  }
  // These already speak plainly.
  if (error instanceof UnknownPresetError) return { message: error.message };
  if (error instanceof S3UploadRefusedError) {
    return error.reason === "full"
      ? say("Your storage is full, so nothing new went in. Everything stays on this device; free space or raise the cap, and the next sync sends it.")
      : say("Your storage lets this key read but not write, so nothing new went in. Everything stays on this device; give the access key write access in your storage's settings.");
  }
  if (error instanceof S3Error) {
    const code = error.code ?? "";
    if (/RequestTimeTooSkewed/.test(code)) return say("This computer's clock is too far off for your storage to accept it. Set the clock to the right time (automatic time in your system settings), then sync again.");
    if (/SignatureDoesNotMatch/.test(code)) return say("Your storage refused the secret key. Check the secret key and the region in the Control Center, Sync, under Change storage.");
    if (/InvalidAccessKeyId/.test(code)) return say("Your storage doesn't know that access key. Check the access key ID in the Control Center, Sync, under Change storage.");
    if (/NoSuchBucket/.test(code)) return say("That bucket doesn't exist at this address. Check the bucket name and the path-style setting.");
    if (/AuthorizationHeaderMalformed/.test(code)) return say("Your storage expects another region. Check the region in the Control Center, Sync, under Change storage.");
    if (error.status === 403) return say("The bucket refused access. Check that the access key may read and write this bucket.");
    if (error.status >= 500) return say("The storage service had a problem on its side. Nothing was lost; the next sync tries again.");
    return say("The bucket answered with an error. Nothing was lost; the next sync tries again.");
  }
  if (isUnreachable(error)) {
    return say("Couldn't reach the bucket. Check your connection, the endpoint URL, and that the extension has access to it.");
  }
  return say("Something went wrong. Nothing was lost; the next sync tries again.");
}
