import { describeError } from "@gonnakeepthis/storage-s3";
import { aiFeature } from "../../lib/features";
import { platform } from "../../lib/platform";
import { manifestKey } from "@gonnakeepthis/sync";
import { useEffect, useState } from "react";
import { allowFolderAgain, folderForPass } from "../../lib/folder-handle";
import { FOLDER_FILES_KEY, FOLDER_KEY, folderPermissions, parseFolderSettings, parseMirroredFiles } from "../../lib/folder-mirror";
import { prettyShortcut } from "../../lib/hints";
import { loadOverlay } from "../../lib/overlay-settings";
import { hasAccess } from "../../lib/permissions";
import { PICKER_COMMAND } from "../../lib/picker/open";
import { KEEP_FOCUSED_COMMAND } from "../../lib/overlay-settings";
import { isBucket, loadSettings as loadSyncSettings, originPattern, prefixOf } from "../../lib/remote-settings";
import { leavesTo } from "../../lib/sync-line";
import { openRemote } from "../../lib/devices";
import { getStorage } from "../../lib/storage";
import { openShortcutSettings } from "../../ui/PickerShortcut";

interface Result {
  id: string;
  state: "ok" | "warn" | "off";
  text: string;
  /** Fixes it here, inside the click (permission prompts need one). */
  fix?: { label: string; run: () => Promise<unknown> | void };
  /** Or the Settings section that does. */
  href?: string;
}

const mac = /Mac/.test(navigator.platform);

/**
 * One button that looks at everything the user set up and says, place by
 * place, whether it still works. It only reads: it never syncs, never calls a
 * paid model and never writes to a bucket.
 */
export function CheckEverything({ auto = false, onResults }: { auto?: boolean; onResults?: (r: { at: Date; lines: Array<Pick<Result, "state" | "text">> }) => void } = {}) {
  const [results, setResults] = useState<Result[]>();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    const checks = [checkLibrary, checkFolder, checkSync, checkAi, checkShortcuts, checkButtons];
    const out = await Promise.all(checks.map((c) => c().catch((e: unknown): Result => ({ id: c.name, state: "warn", text: `Could not check: ${String(e)}` }))));
    setResults(out);
    setBusy(false);
    onResults?.({ at: new Date(), lines: out.map(({ state, text }) => ({ state, text })) });
  };
  // It only reads, so in Help it runs as the sheet opens.
  useEffect(() => {
    if (auto) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const warnings = results?.filter((r) => r.state === "warn").length ?? 0;
  return (
    <section className="self-check" aria-live="polite">
      <div className="self-check-head">
        <button type="button" className={auto ? "gk-btn" : "gk-btn primary"} disabled={busy} onClick={() => void run()}>
          {busy ? "Checking…" : results ? "Check again" : "Run the check"}
        </button>
        <span className="gk-muted">
          {results
            ? warnings
              ? `${warnings} thing${warnings === 1 ? "" : "s"} to look at.`
              : "All good."
            : "Takes a few seconds. Only reads: nothing is synced, sent or spent."}
        </span>
      </div>
      {results && (
        <ul>
          {results.map((r) => (
            <li key={r.id} className={r.state}>
              <span className="mark" aria-hidden="true">
                {r.state === "ok" ? "✓" : r.state === "warn" ? "!" : "–"}
              </span>
              <span className="text">{r.text}</span>
              {r.fix && (
                <button
                  type="button"
                  className="gk-btn small"
                  onClick={() => {
                    const fix = r.fix!;
                    void Promise.resolve(fix.run()).then(run);
                  }}
                >
                  {r.fix.label}
                </button>
              )}
              {!r.fix && r.href && (
                <a className="gk-btn small" href={r.href}>
                  {r.state === "off" ? "Set up" : "Fix"}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function checkLibrary(): Promise<Result> {
  // The extension has unlimitedStorage, so the browser does not evict it; reading it back is the check.
  const count = (await getStorage().listCaptures()).length;
  return { id: "library", state: "ok", text: `Your library opens: ${count} picture${count === 1 ? "" : "s"} on this device.` };
}

async function checkFolder(): Promise<Result> {
  const got = await platform().storage.get([FOLDER_KEY, FOLDER_FILES_KEY]);
  const settings = parseFolderSettings(got[FOLDER_KEY]);
  if (!settings.enabled) return { id: "folder", state: "off", text: "Folder is off.", href: "#folder" };
  if (settings.place === "directory") {
    const pass = await folderForPass();
    if (pass === "no-access")
      return { id: "folder", state: "warn", text: `${settings.directoryName || "The folder"} needs your OK again.`, fix: { label: "Allow", run: allowFolderAgain } };
    if (!pass) return { id: "folder", state: "warn", text: "The folder you picked is gone. Pick it again.", href: "#folder" };
  } else if (!(await platform().permissions.has({ permissions: folderPermissions(platform().family === "firefox") }))) {
    return { id: "folder", state: "warn", text: "Folder has lost its permission to write files.", href: "#folder" };
  }
  const failed = Object.values(parseMirroredFiles(got[FOLDER_FILES_KEY])).filter((f) => f.failedAt && !f.goneAt).length;
  const where = settings.place === "directory" ? settings.directoryName || "the folder" : `Downloads/${settings.folder}`;
  if (failed) return { id: "folder", state: "warn", text: `${failed} file${failed === 1 ? "" : "s"} could not be written to ${where}.`, href: "#folder" };
  return { id: "folder", state: "ok", text: `Files go to ${where}.` };
}

async function checkSync(): Promise<Result> {
  const s = await loadSyncSettings();
  if (!s.enabled) return { id: "sync", state: "off", text: "Sync is off.", href: "#connect-sync" };
  const where = isBucket(s) ? "Your bucket" : leavesTo(s).replace(/^./, (c) => c.toUpperCase());
  if (!(await hasAccess([originPattern(s)]))) return { id: "sync", state: "warn", text: `${where} can't be reached: the browser's permission is missing.`, href: "#sync" };
  try {
    await (await openRemote(s)).store.get(manifestKey(prefixOf(s)));
  } catch (error) {
    return { id: "sync", state: "warn", text: `${where} didn't answer as expected: ${describeError(error)}`, href: "#sync" };
  }
  return { id: "sync", state: "ok", text: s.encrypt ? `${where} answers, and your passphrase opens it.` : `${where} answers.` };
}

async function checkAi(): Promise<Result> {
  // The same judgement as the map, the AI sheet and the queue (lib/features/ai.ts).
  const { tagging } = await aiFeature.here(platform());
  if (tagging.state === "off") return { id: "ai", state: "off", text: "Tagging is off.", href: "#connect-ai" };
  if (tagging.state === "needs-key") return { id: "ai", state: "warn", text: `Tagging (${tagging.label}) is chosen, but its ${tagging.keyName} isn't on this device.`, href: "#connect-ai" };
  if (tagging.state === "needs-setup") return { id: "ai", state: "warn", text: `Tagging (${tagging.label}) can't run here: ${tagging.why}.`, href: "#ai" };
  return { id: "ai", state: "ok", text: `Tagging (${tagging.label}) has its key and may reach its provider. Not called, so nothing was spent.` };
}

async function checkShortcuts(): Promise<Result> {
  const commands = await platform().commands.all();
  const key = (name: string) => commands.find((c) => c.name === name)?.shortcut ?? "";
  const picker = key(PICKER_COMMAND);
  const keep = key(KEEP_FOCUSED_COMMAND);
  if (!picker)
    return { id: "keys", state: "warn", text: "The picker has no shortcut. Another extension may have taken the keys.", fix: { label: "Set one", run: openShortcutSettings } };
  return { id: "keys", state: "ok", text: `Shortcuts: picker ${prettyShortcut(picker, mac)}${keep ? `, keep ${prettyShortcut(keep, mac)}` : ""}.` };
}

async function checkButtons(): Promise<Result> {
  const overlay = await loadOverlay(platform().storage);
  if (!overlay.enabled) return { id: "buttons", state: "off", text: "Keep buttons are off everywhere. Right-click still keeps.", href: "#buttons" };
  return { id: "buttons", state: "ok", text: "Keep buttons are on." };
}
