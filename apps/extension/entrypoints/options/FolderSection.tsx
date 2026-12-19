import { useEffect, useState } from "react";
import {
  allowFolderAgain,
  canPickFolder,
  clearFolderHandle,
  pickFolder,
  saveFolderHandle,
} from "../../lib/folder-handle";
import {
  cleanFolder,
  FOLDER_ACCESS_KEY,
  FOLDER_KEY,
  FOLDER_MIRROR_MESSAGE,
  FOLDER_SHOW_MESSAGE,
  folderPermissions,
  type FolderSettings,
  type MirroredFiles,
  type MirrorResult,
  type ShowFolderResult,
} from "../../lib/folder-mirror";
import { Leaves } from "../../ui/components";
import { folderFeature, type FolderHere, watchedKeys } from "../../lib/features";
import { platform } from "../../lib/platform";
import { isParked } from "../../lib/parked";

const FIREFOX = platform().family === "firefox";

/** Every kept picture as a real file under Downloads, for use outside the browser (lib/folder-mirror.ts). */
export function FolderSection() {
  const [here, setHere] = useState<FolderHere>();
  const [settings, setSettings] = useState<FolderSettings>();
  const [files, setFiles] = useState<MirroredFiles>({});
  const [granted, setGranted] = useState(false);
  const [folderText, setFolderText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    kind: "ok" | "error" | "";
    text: string;
  }>();
  const [hasHandle, setHasHandle] = useState(false);
  const [needsAccess, setNeedsAccess] = useState(false);
  const pickable = canPickFolder();

  useEffect(() => {
    const p = platform();
    const read = async () => {
      const h = await folderFeature.here(p);
      setHere(h);
      setNeedsAccess(h.needsAccess);
      setHasHandle(h.picked);
      setSettings(h.settings);
      setFolderText((t) => t || h.settings.folder);
      setFiles(h.files);
      setGranted(h.downloads);
    };
    void read();
    return p.storage.watch(watchedKeys(folderFeature), () => void read());
  }, []);
  // "Copying…" has no end of its own: once files start arriving, the count
  // line below says how far it got, so the notice steps aside.
  const writtenNow = here?.written ?? 0;
  const [copyingFrom, setCopyingFrom] = useState<number>();
  useEffect(() => {
    if (copyingFrom === undefined || writtenNow <= copyingFrom) return;
    setCopyingFrom(undefined);
    setNotice((n) => (n?.text.startsWith("Copying") ? undefined : n));
  }, [writtenNow, copyingFrom]);
  if (!settings || !here) return null;

  const save = (next: FolderSettings) => {
    setSettings(next);
    return platform().storage.set({ [FOLDER_KEY]: next });
  };

  /** Opens the folder picker (inside the click) and switches to that folder. */
  const choose = () =>
    void pickFolder()
      .then(async (handle) => {
        if (!handle) return;
        await saveFolderHandle(handle);
        setHasHandle(true);
        setNotice({
          kind: "",
          text: `Copying your library into ${handle.name}…`,
        });
        setCopyingFrom(here.written);
        await platform().storage.set({ [FOLDER_ACCESS_KEY]: false });
        await save({
          ...settings,
          enabled: true,
          place: "directory",
          directoryName: handle.name,
        });
      })
      .catch((e: unknown) =>
        setNotice({
          kind: "error",
          text: e instanceof Error ? e.message : String(e),
        }),
      );

  const allowAgain = () =>
    void allowFolderAgain().then(async (ok) => {
      if (!ok)
        return setNotice({
          kind: "error",
          text: "Not allowed, so the folder stays paused.",
        });
      await platform().storage.set({ [FOLDER_ACCESS_KEY]: false });
      setNotice({ kind: "ok", text: "Thanks. Catching up on the folder now." });
      void platform().messages.send({ type: FOLDER_MIRROR_MESSAGE });
    });

  const usePlace = (place: FolderSettings["place"]) => {
    if (place === settings.place) return;
    if (place === "directory")
      return hasHandle ? void save({ ...settings, place }) : choose();
    if (!settings.enabled) return void save({ ...settings, place });
    // Downloads needs its own permission, asked inside this click.
    void platform()
      .permissions.request({ permissions: folderPermissions(FIREFOX) })
      .then((ok) => {
        setGranted(ok);
        if (ok) void save({ ...settings, place });
      });
  };

  const toggle = (enabled: boolean) => {
    if (!enabled) return void save({ ...settings, enabled });
    if (settings.place === "directory")
      return hasHandle ? void save({ ...settings, enabled: true }) : choose();
    // The prompt needs this click: no await before it.
    void platform()
      .permissions.request({ permissions: folderPermissions(FIREFOX) })
      .then(async (ok) => {
        setGranted(ok);
        if (!ok)
          return setNotice({
            kind: "error",
            text: "Without access to downloads the folder cannot be written.",
          });
        setNotice({ kind: "", text: "Copying your library into the folder…" });
        setCopyingFrom(here.written);
        await save({ ...settings, enabled: true });
      })
      .catch((e: unknown) =>
        setNotice({
          kind: "error",
          text: e instanceof Error ? e.message : String(e),
        }),
      );
  };

  const commitFolder = () => {
    const folder = cleanFolder(folderText);
    setFolderText(folder);
    if (folder !== settings.folder) void save({ ...settings, folder });
  };

  const mirrorNow = async () => {
    setBusy(true);
    setNotice({ kind: "", text: "Writing the folder again…" });
    try {
      const r = await platform().messages.send<MirrorResult>({
        type: FOLDER_MIRROR_MESSAGE,
        force: true,
      });
      if (!r.ran)
        setNotice({
          kind: "error",
          text: "The folder is off, or the browser has not given access to downloads.",
        });
      else
        setNotice({
          kind: r.failed ? "error" : "ok",
          text: [
            `Wrote ${r.written} file${r.written === 1 ? "" : "s"}.`,
            r.linkOnly
              ? `${r.linkOnly} kept as a link only, so there is no file to copy.`
              : "",
            r.failed ? `${r.failed} failed: ${r.errors.join("; ")}` : "",
          ]
            .filter(Boolean)
            .join(" "),
        });
    } catch (e) {
      setNotice({
        kind: "error",
        text: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const inFolder = pickable && settings.place === "directory";
  const written = Object.values(files).filter(
    (f) =>
      (f.place ?? "downloads") === (inFolder ? "directory" : "downloads") &&
      (f.downloadId !== undefined || f.place === "directory") &&
      !f.failedAt &&
      !f.goneAt,
  );
  // The worker finds a download that is really one of the files (or writes
  // one again) and shows it; when even that fails, it says so here.
  const showFolder = async () => {
    setNotice(undefined);
    const r = await platform()
      .messages.send<ShowFolderResult>({ type: FOLDER_SHOW_MESSAGE })
      .catch((e: unknown) => ({ ok: false, why: "failed", detail: String(e) }) as ShowFolderResult);
    if (r?.ok) return;
    const browserName = FIREFOX ? "Firefox" : "The browser";
    setNotice({
      kind: "error",
      text:
        r?.why === "no-permission"
          ? `${browserName} has not given access to downloads. Turn the folder off and on again to allow it.`
          : `${browserName} could not open it. The pictures are in ${where}: open your Downloads folder and look for ${settings.folder}.`,
    });
  };
  const on = settings.enabled && (inFolder ? hasHandle : granted);
  const where = inFolder
    ? settings.directoryName || "the folder you chose"
    : `Downloads/${settings.folder}`;

  return (
    <section className="card" id="folder">
      <h2>Folder</h2>
      <p className="lead">
        Keeps a copy of every picture you keep as a normal file in a folder, so
        you can use your library outside the browser: drag a GIF from Finder
        into WhatsApp, open it in Preview, back it up with your other files.
        Files keep their animation.
      </p>
      <Leaves>{folderFeature.leaves(here).text}</Leaves>
      <label className="check">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => toggle(e.target.checked)}
        />
        <span>
          <b>Copy kept pictures into a folder</b>
        </span>
      </label>
      {pickable && (
        <div className="kinds" role="radiogroup" aria-label="Which folder">
          <button
            type="button"
            role="radio"
            aria-checked={inFolder}
            className={inFolder ? "gk-chip on" : "gk-chip"}
            onClick={() => usePlace("directory")}
          >
            Any folder you choose
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={!inFolder}
            className={!inFolder ? "gk-chip on" : "gk-chip"}
            onClick={() => usePlace("downloads")}
          >
            A folder in Downloads
          </button>
        </div>
      )}
      {inFolder ? (
        <div className="field">
          <span>Folder</span>
          <span className="row">
            <b>{hasHandle ? settings.directoryName : "None chosen yet"}</b>
            <button type="button" onClick={choose}>
              {hasHandle ? "Choose another…" : "Choose a folder…"}
            </button>
          </span>
        </div>
      ) : (
        <label className="field">
          <span>Folder inside Downloads</span>
          <input
            type="text"
            value={folderText}
            spellCheck={false}
            onChange={(e) => setFolderText(e.target.value)}
            onBlur={commitFolder}
            onKeyDown={(e) => e.key === "Enter" && commitFolder()}
          />
        </label>
      )}
      {/* Off: only the switch and where it would write. The rest is for a folder in use. */}
      {on && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.deleteOnUnkeep}
              onChange={(e) =>
                void save({ ...settings, deleteOnUnkeep: e.target.checked })
              }
            />
            Delete the file when I unkeep a picture
          </label>
          {inFolder ? (
            <p className="lead small">
              Files go straight into that folder. After a restart Chrome may ask
              once more before writing there.
            </p>
          ) : (
            <p className="lead small">
              The browser writes the files, so the folder lives inside Downloads.{" "}
              {!isParked("keepLink") && "Pictures kept as a link have no file. "}
              Write everything again puts back anything you moved or deleted.
              {FIREFOX &&
                " Firefox opens its downloads panel for each new file. To stop that, set browser.download.alwaysOpenPanel to false in about:config."}
            </p>
          )}
        </>
      )}
      {on && inFolder && needsAccess && (
        <div className="status error" role="status">
          Chrome wants your OK again before writing into{" "}
          {settings.directoryName}.{" "}
          <button type="button" className="link" onClick={allowAgain}>
            Allow
          </button>
        </div>
      )}
      {on && (
        <p className="lead" data-testid="folder-count">
          <b>{written.length}</b> picture
          {written.length === 1 ? " is" : "s are"} in {where}.
        </p>
      )}
      {on && (
        <div className="actions">
          {!inFolder && (
            <button
              type="button"
              className="primary"
              disabled={written.length === 0}
              onClick={() => void showFolder()}
            >
              Show the folder
            </button>
          )}
          <button
            type="button"
            className={inFolder ? "primary" : undefined}
            disabled={busy}
            onClick={() => void mirrorNow()}
          >
            Write everything again
          </button>
          {inFolder && hasHandle && (
            <button
              type="button"
              className="link"
              onClick={() =>
                void clearFolderHandle().then(() => {
                  setHasHandle(false);
                  void save({
                    ...settings,
                    enabled: false,
                    place: "downloads",
                    directoryName: "",
                  });
                })
              }
            >
              Forget this folder
            </button>
          )}
        </div>
      )}
      {notice?.text && (
        <div className={`status ${notice.kind}`} role="status">
          {notice.text}
        </div>
      )}
    </section>
  );
}
