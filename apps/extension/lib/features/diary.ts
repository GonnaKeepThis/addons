import { TERMS } from "../../ui/copy";
import { DIARY_KEY, type DiarySettings, isOn, loadDiarySettings } from "../diary";
import type { Platform } from "../platform";
import { defineFeature } from "./define";

/** What this device has for the usage diary (lib/diary.ts). */
export interface DiaryHere {
  settings: DiarySettings;
  /** Recording now: the switch, or a developer install's default. */
  on: boolean;
}

export const diaryFeature = defineFeature<DiaryHere>({
  id: "diary",
  title: TERMS.diary,
  icon: "chat",
  section: "diary",
  // Never synced, never sent.
  stores: [{ key: DIARY_KEY, sync: "this-device" }],
  async here(p: Platform) {
    const [settings, install] = await Promise.all([loadDiarySettings(p.storage), p.system.installType()]);
    return { settings, on: isOn(settings, install) };
  },
  requires: () => [],
  readiness: (h) => (h.on ? { state: "ready", line: h.settings.searchWords ? "On, with your search words" : "On" } : { state: "off", line: "Off" }),
  leaves: () => ({ text: "nothing. The diary stays on this device; only a file you export leaves it, and only when you send it." }),
  syncRows: () => [],
  commands: [{ id: "diary", group: "Settings", icon: "text", label: "Usage diary", keywords: "habits export", run: (p) => p.pages.open("/options.html#diary") }],
  e2e: ["diary"],
});
