/**
 * The ways out of sync. The library in this browser always stays; these
 * change only what syncs.
 */
import { thisDevice } from "./devices";
import { platform } from "./platform";
import { changeSettings, type RemoteSettings, STATUS_KEY } from "./remote-settings";
import { SETTINGS_SYNC_KEY } from "./settings-sync";

/**
 * Stops syncing this browser with its bucket. With `forget`, also drops the
 * bucket keys, the library key, this browser's device keys and settings
 * sync's copies of them, so nothing that opens the bucket is left here.
 * Over settings another build made for a target this one doesn't know, it
 * throws UnknownPresetError and changes nothing: those keys are that
 * target's, and the record keeps them.
 */
export async function stopBucketSync(forget: boolean): Promise<RemoteSettings> {
  // Changed on what is stored now, not on the page's copy: a sync may have written since the page read it.
  // Throws before anything else is removed when the record was kept.
  const next = await changeSettings((current) =>
    forget ? { ...current, enabled: false, accessKeyId: "", secretAccessKey: "", masterKey: "", bucket: "", endpoint: "" } : { ...current, enabled: false },
  );
  await platform().storage.remove(STATUS_KEY);
  if (forget) {
    await platform().storage.remove(SETTINGS_SYNC_KEY);
    await thisDevice().clear();
  }
  return next;
}
