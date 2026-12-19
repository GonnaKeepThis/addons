/**
 * The remote library came back older than the one this device saw: the
 * service, or the person's own storage, was put back from a backup. Sync
 * stops and changes nothing (the status carries `older`). Carrying on is the
 * person's choice, for the next sync only: this device then puts back what
 * it has, and nothing is deleted anywhere.
 */
import { platform } from "./platform";
export const CARRY_ON_KEY = "gonnakeepthis:carry-on-after-restore";

export async function carryOnAfterRestore(): Promise<void> {
  await platform().storage.set({ [CARRY_ON_KEY]: true });
  await browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" });
}

/** Reads the choice and forgets it, so it can never apply to a later sync by itself. */
export async function takeCarryOn(): Promise<boolean> {
  const v = (await browser.storage.local.get(CARRY_ON_KEY))[CARRY_ON_KEY];
  if (v !== undefined) await platform().storage.remove(CARRY_ON_KEY);
  return v === true;
}
