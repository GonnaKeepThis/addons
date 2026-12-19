import { z } from "zod";
import { isParked } from "./parked";
import { platform } from "./platform";

/**
 * What Keep stores. Files by default: posts get deleted and links rot, and
 * a file pastes instantly. Link-only keeps the record, the conversation and
 * a thumbnail, and fetches the original from the post when it is used.
 */
export const SavingSettings = z.object({
  store: z.enum(["file", "link"]).default("file"),
  /** Link-only: keep the file of anything you actually use, so favourites survive the post. */
  keepWhenUsed: z.boolean().default(true),
});
export type SavingSettings = z.infer<typeof SavingSettings>;

export const SAVING_KEY = "gonnakeepthis:saving";

/**
 * The settings a keep follows. While keep-a-link is parked (lib/parked.ts)
 * every keep keeps the file, and an item kept as a link earlier gets its file
 * the first time it is used; the stored choice is left as it was.
 */
export async function loadSavingSettings(): Promise<SavingSettings> {
  const raw = (await platform().storage.get(SAVING_KEY))[SAVING_KEY];
  const parsed = SavingSettings.safeParse(raw ?? {});
  const settings = parsed.success ? parsed.data : SavingSettings.parse({});
  return isParked("keepLink") ? { store: "file", keepWhenUsed: true } : settings;
}

export async function saveSavingSettings(settings: SavingSettings): Promise<void> {
  await platform().storage.set({ [SAVING_KEY]: SavingSettings.parse(settings) });
}
