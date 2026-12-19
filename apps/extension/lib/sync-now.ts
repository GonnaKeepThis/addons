import { originPattern, type RemoteSettings, targetOf } from "./remote-settings";
import { requestAccess } from "./permissions";

/**
 * Sync now, from a click. Asks for access to the sync address first, inside
 * the click (an await before it would drop the user gesture): access can go
 * missing, for instance when a build with another add-on id is loaded, and
 * this is where the person can give it back. Already granted: no prompt.
 * Refused: the sync runs anyway and says what is missing.
 */
export function syncNow(settings: RemoteSettings | undefined): void {
  const asked = settings?.enabled
    ? requestAccess([originPattern(settings)], targetOf(settings).consent ?? []).catch(() => false)
    : Promise.resolve(true);
  void asked.then(() => browser.runtime.sendMessage({ type: "gonnakeepthis/sync-now" }));
}
