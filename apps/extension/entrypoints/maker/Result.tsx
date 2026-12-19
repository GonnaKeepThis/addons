import type { MadeRecipe } from "@gonnakeepthis/core";
import { deleteCaptureAndFile, downloadName } from "@gonnakeepthis/library";
import { useEffect, useMemo, useState } from "react";
import { Stamp, type PushToast } from "../../ui/components";
import { moment } from "../../ui/copy";
import { currentTheme } from "../../ui/look/look";
import { Icon } from "../../ui/icons";
import { downloadBlob } from "../library/files";
import { useFolderFile } from "../library/folder-file";
import { shelfStorage } from "../library/shelf";
import { Cuts, useCuts } from "./Cuts";
import { formatBytes, LIMITS } from "./estimate";
import type { Opened } from "./load";

export interface Made {
  id: string;
  file: Blob;
  width: number;
  height: number;
  frames: number;
  durationMs: number;
  recipe: MadeRecipe;
  /** The exact same file was already kept. */
  duplicate: boolean;
}

/** After Keep: the result playing, what it fits, and where to go next. */
export function Result({ made, opened, back, toast, onEdit, onAnother }: { made: Made; opened: Opened; back: string; toast: PushToast; onEdit: () => void; onAnother: () => void }) {
  const url = useMemo(() => URL.createObjectURL(made.file), [made.file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [undone, setUndone] = useState(false);
  const isVideo = made.file.type.startsWith("video/");
  const isImage = made.recipe.format === "image";
  const tags = opened.from?.user.tags ?? [];
  const cuts = useCuts(opened);
  // The way to what was just made: its page in the library, and its file in the folder when there is a copy.
  const inLibrary = `${back}${back.includes("?") ? "&" : "?"}item=${encodeURIComponent(made.id)}`;
  const [hash, setHash] = useState("");
  useEffect(() => {
    void shelfStorage()
      .getCapture(made.id)
      .then((c) => c && setHash(c.contentHash))
      .catch(() => undefined);
  }, [made.id]);
  const folderFile = useFolderFile(hash);

  // The stamp speaks in the look showing, also when the look changes while this page is open.
  const [theme, setTheme] = useState(currentTheme);
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(currentTheme()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watch.disconnect();
  }, []);

  const download = async () => {
    const capture = await shelfStorage().getCapture(made.id).catch(() => undefined);
    const ext = isVideo ? (made.file.type === "video/mp4" ? "mp4" : "webm") : isImage ? (made.file.type === "image/jpeg" ? "jpg" : "png") : "gif";
    downloadBlob(made.file, capture ? downloadName(capture) : `gonnakeepthis-${made.id.slice(0, 8)}.${ext}`);
  };

  const undo = async () => {
    try {
      await deleteCaptureAndFile(shelfStorage(), made.id);
      setUndone(true);
    } catch (e) {
      toast(`Could not remove it: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
  };

  return (
    <div className="result">
      <header className="topbar">
        <a className="gk-btn ghost icon" href={back} aria-label="Back to the library" title="Back to the library (Esc)">
          <Icon name="left" />
        </a>
        <div className="title">
          <b>{opened.title ?? (isImage ? "Your picture" : "Your GIF")}</b>
        </div>
        <a className="gk-btn" href={back}>
          Open the library
        </a>
      </header>
      <div className="result-body">
        <div className="result-pic">
          {isVideo ? <video src={url} autoPlay loop muted playsInline aria-label="Your video" /> : <img src={url} alt={isImage ? "Your picture" : "Your GIF"} />}
        </div>
        <div className="result-side">
          <div className={undone ? "kept-banner undone" : "kept-banner"} role="status">
            {undone ? (
              <>Removed from your library.</>
            ) : made.duplicate ? (
              <>
                <Icon name="check" /> You had already kept this exact one.
                <span className="banner-links">
                  <a className="link" href={inLibrary}>
                    Show in library
                  </a>
                </span>
              </>
            ) : (
              <>
                <Stamp>{moment("kept", theme)}</Stamp>
                <span>In your library{tags.length ? `, tagged ${tags.slice(0, 3).map((t) => `“${t}”`).join(", ")}` : ""}.</span>
                <span className="banner-links">
                  <a className="link" href={inLibrary}>
                    Show in library
                  </a>
                  <button type="button" className="link" onClick={() => void undo()}>
                    Undo
                  </button>
                </span>
              </>
            )}
          </div>
          <div className="stats">
            <div>
              <b>{formatBytes(made.file.size)}</b>
              <span>{isVideo ? (made.file.type === "video/mp4" ? "MP4 video" : "WebM video") : isImage ? (made.file.type === "image/jpeg" ? "JPEG" : "PNG") : "GIF"}</span>
            </div>
            <div>
              <b>
                {made.width}×{made.height}
              </b>
              <span>pixels</span>
            </div>
            {!isImage && (
              <div>
                <b>{made.frames}</b>
                <span>frames · {(made.durationMs / 1000).toFixed(1)} s</span>
              </div>
            )}
          </div>
          <div className="fits">
            {LIMITS.map((l) => (
              <span key={l.name} className={made.file.size <= l.bytes ? "gk-chip fit" : "gk-chip nofit"}>
                {made.file.size <= l.bytes ? "Fits" : "Too big for"} {l.name}
              </span>
            ))}
          </div>
          <div className="result-actions">
            <button type="button" className="gk-btn primary" onClick={() => void download()}>
              <Icon name="download" /> Download
            </button>
            <button type="button" className="gk-btn" onClick={onEdit}>
              <Icon name={isImage ? "text" : "scissors"} /> Edit again
            </button>
            {folderFile && !undone && (
              <button type="button" className="gk-btn" onClick={folderFile.show} title="Show the file in its folder, to drag it into another app">
                <Icon name="folder" /> Show file
              </button>
            )}
            {opened.source && !isImage && (
              <button type="button" className="gk-btn" onClick={onAnother}>
                <Icon name="film" /> Another from this video
              </button>
            )}
          </div>
          {cuts.length > 1 && <Cuts cuts={cuts} current={made.id} />}
          <p className="gk-muted small">
            It keeps {opened.source?.site === "import" ? "the file name" : "the post it came from"} and the words you wrote, so search finds it by any of them. “Edit again” reopens the {isImage ? "picture" : "video"} with every setting as you left it.
          </p>
        </div>
      </div>
    </div>
  );
}
