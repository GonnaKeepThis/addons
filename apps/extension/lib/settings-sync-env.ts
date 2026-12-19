import { browserName } from "./browser-name";
import { platform } from "./platform";
import { type Place, type SettingsEnv, storedSettings, suggestedShortcuts } from "./settings-sync";

/** Where this browser is, for scoped settings: browser family and kind of computer. */
export async function place(): Promise<{ place: Place; os: string }> {
  const p = platform();
  const os = await p.system.os();
  return { place: { family: p.family, computer: os === "mac" ? "mac" : "other" }, os };
}

let env: Promise<SettingsEnv> | undefined;

/** The real browser's settings, shortcuts and storage. */
export function browserSettingsEnv(): Promise<SettingsEnv> {
  env ??= (async () => {
    const p = platform();
    const where = await place();
    // Android has no shortcuts; Chrome has no update(), so its shortcuts are only read.
    const shortcuts =
      where.os !== "android"
        ? {
            api: p.commands.update && p.commands.reset ? { getAll: () => p.commands.all(), update: p.commands.update, reset: p.commands.reset } : { getAll: () => p.commands.all() },
            suggested: suggestedShortcuts({ commands: p.system.suggestedKeys() }, where.place.computer, where.os),
            place: where.place,
          }
        : undefined;
    return {
      area: p.storage,
      settings: storedSettings({ builtinAi: p.family !== "firefox" }),
      ...(shortcuts ? { shortcuts } : {}),
      by: browserName(),
    };
  })();
  return env;
}

/** Stored keys whose changes are settings changes. */
export async function settingKeys(): Promise<Set<string>> {
  return new Set((await browserSettingsEnv()).settings.map((s) => s.key));
}
