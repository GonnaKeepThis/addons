import { TERMS } from "../../ui/copy";
import { DEFAULT_LOOK, LOOK_KEY, LOOK_NAMES, type Look, nextLook, parseLook } from "../../ui/look/look";
import type { Platform } from "../platform";
import { defineFeature } from "./define";

/** What this device shows: Day (The Archive), Night (Xerox) or System. */
export interface LookHere {
  look: Look;
}

export const lookLine = (look: Look) => (look === "system" ? "Follows the system: Day when it's light, Night when it's dark" : LOOK_NAMES[look]);

export const lookFeature = defineFeature<LookHere>({
  id: "look",
  title: TERMS.look,
  icon: "moon",
  section: "overview",
  // A screen's look is this computer's business (a dark office, a bright laptop): it never travels.
  stores: [{ key: LOOK_KEY, sync: "this-device" }],
  async here(p: Platform) {
    const got = await p.storage.get(LOOK_KEY);
    return { look: parseLook(got[LOOK_KEY] ?? DEFAULT_LOOK) };
  },
  requires: () => [],
  readiness: (h) => ({ state: "ready", line: lookLine(h.look) }),
  leaves: () => ({ text: "nothing leaves this device." }),
  syncRows: () => [],
  commands: [
    {
      id: "look",
      group: "Settings",
      icon: "moon",
      label: TERMS.look,
      keywords: "theme day night dark light mode system archive xerox",
      async run(p) {
        await p.storage.update(LOOK_KEY, (got) => ({ [LOOK_KEY]: nextLook(parseLook(got[LOOK_KEY])) }));
      },
    },
  ],
  e2e: ["look"],
});
