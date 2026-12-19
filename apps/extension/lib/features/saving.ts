import { TERMS } from "../../ui/copy";
import type { Platform } from "../platform";
import { SAVING_KEY, SavingSettings } from "../saving-settings";
import { defineFeature } from "./define";
import { readFollow, REDDIT_FOLLOW_KEY } from "../reddit-import";
import { isParked } from "../parked";
import { SEEN_KEY, SEEN_OUTCOMES_KEY, SEEN_POOL_KEY } from "../seen/store";
import { fieldsSetting } from "./stored";

/** What this device has for keeping: whether a keep stores the file or a link (lib/saving-settings.ts). */
export interface SavingHere {
  settings: SavingSettings;
  /** New Reddit saves come in by themselves (lib/reddit-import.ts). */
  redditFollow?: boolean;
}

const parse = (raw: unknown): SavingSettings => {
  const parsed = SavingSettings.safeParse(raw ?? {});
  return parsed.success ? parsed.data : SavingSettings.parse({});
};

export const savingFeature = defineFeature<SavingHere>({
  id: "saving",
  title: TERMS.keeping,
  icon: "box",
  section: "saving",
  stores: [
    // Bringing in new Reddit saves follows this browser's Reddit sign-in.
    { key: REDDIT_FOLLOW_KEY, sync: "this-device" },
    // Seen lately: what was scrolled past stays on the device it was seen on.
    { key: SEEN_KEY, sync: "this-device" },
    { key: SEEN_POOL_KEY, sync: "this-device" },
    { key: SEEN_OUTCOMES_KEY, sync: "this-device" },
    {
      key: SAVING_KEY,
      settings: [
        { id: "saving.store", sync: "all-devices" },
        { id: "saving.keepWhenUsed", sync: "all-devices" },
      ],
      stored: () => {
        const d = SavingSettings.parse({});
        return fieldsSetting(SAVING_KEY, {
          "saving.store": { path: ["store"], fallback: d.store },
          "saving.keepWhenUsed": {
            path: ["keepWhenUsed"],
            fallback: d.keepWhenUsed,
          },
        });
      },
    },
  ],
  async here(p: Platform) {
    return {
      settings: parse((await p.storage.get(SAVING_KEY))[SAVING_KEY]),
      redditFollow: (await readFollow(p.storage)).on,
    };
  },
  // Keeping works with nothing allowed or connected.
  requires: () => [],
  readiness: (h) => {
    const what =
      isParked("keepLink") || h.settings.store === "file"
        ? "Keeps the file"
        : "Keeps the link";
    return {
      state: "ready",
      line: h.redditFollow ? `${what}, and new Reddit saved posts` : what,
    };
  },
  leaves: () => ({
    text: "what you keep. A link fetches the original from its post only when you use it.",
  }),
  syncRows: () => [
    { ids: ["saving.store"], label: "Keep files or links" },
    { ids: ["saving.keepWhenUsed"], label: "Keep the file of anything I use" },
  ],
  commands: [
    {
      id: "saving",
      group: "Settings",
      icon: "download",
      label: "Keeping",
      keywords: "save link only file quality",
      run: (p) => p.pages.open("/options.html#saving"),
    },
  ],
  e2e: ["save", "keep", "link"],
});
