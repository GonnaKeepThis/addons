import type { Capture } from "@gonnakeepthis/core";
import { platform, updateValue } from "../platform";

/**
 * What the picker searches: everything, only the personal library, or one
 * shelf (lib/extras/types.ts Shelf). The last choice is remembered per site,
 * so a Discord server can open on its own shelf. Kept in storage.local (the
 * page never sees it). Without shelves the picker has no scopes at all.
 */
export interface PickerScopes {
  /** The shelves the picker can search; none means it shows no scope chips. */
  shelves(): Promise<Array<{ id: string; name: string }>>;
  /**
   * `shelvesOf`: content hash to the names of the shelves that hold it.
   * `addedBy`: content hash to the short name of who added it there ("ana", "you"), where known.
   */
  captures(scope: string): Promise<{ captures: Capture[]; shelvesOf: Map<string, string[]>; addedBy?: Map<string, string> }>;
  remembered(host: string): Promise<string | undefined>;
  remember(host: string, scope: string): Promise<void>;
  /** The shelf every picker starts in ("Picker starts in"), unless a site remembers another scope. */
  start(): Promise<string | undefined>;
}

/** Scopes besides a shelf's id. */
export const SCOPE_ALL = "all";
export const SCOPE_MINE = "mine";

export const SCOPE_KEY = "gonnakeepthis:picker-scopes";
/**
 * The start shelf sits in the same record under a name no site has, so it
 * travels with settings sync like the per-site choices (picker.scope.*).
 */
export const START_SCOPE = "*";

const readScopes = async () => ((await platform().storage.get(SCOPE_KEY))[SCOPE_KEY] as Record<string, string> | undefined) ?? {};

/** The shelf the pickers start in, if one is chosen. */
export const startScope = async (): Promise<string | undefined> => (await readScopes())[START_SCOPE];

/** How many sites remember a scope of their own other than `shelfId` (they win over the start shelf). */
export async function sitesWithOwnScope(shelfId: string): Promise<number> {
  return Object.entries(await readScopes()).filter(([host, scope]) => host !== START_SCOPE && scope !== shelfId).length;
}

/** Forgets every site's own choice, so every picker opens on the start shelf. */
export async function forgetSiteScopes(): Promise<void> {
  await updateValue(SCOPE_KEY, (stored) => {
    const start = (stored as Record<string, string> | undefined)?.[START_SCOPE];
    return start ? { [START_SCOPE]: start } : {};
  });
}

/** Chooses (or with undefined, clears) the shelf every picker starts in. One at a time: choosing another moves it. */
export async function setStartScope(shelfId: string | undefined): Promise<void> {
  await updateValue(SCOPE_KEY, (stored) => {
    const all = { ...((stored as Record<string, string> | undefined) ?? {}) };
    if (shelfId) all[START_SCOPE] = shelfId;
    else delete all[START_SCOPE];
    return all;
  });
}

/** What the picker remembers per site, and where it starts: the stored half of PickerScopes. */
export const scopeMemory = (): Pick<PickerScopes, "remembered" | "remember" | "start"> => ({
  remembered: async (host) => (host === START_SCOPE ? undefined : (await readScopes())[host]),
  start: startScope,
  async remember(host, scope) {
    if (host === START_SCOPE) return;
    await updateValue(SCOPE_KEY, (stored) => {
      const all = { ...((stored as Record<string, string> | undefined) ?? {}) };
      if (all[host] === scope) return stored;
      // "All" is the default, so it is not written down; with a start shelf it is a choice of its own and is kept.
      if (scope === SCOPE_ALL && !all[START_SCOPE]) delete all[host];
      else all[host] = scope;
      return all;
    });
  },
});
