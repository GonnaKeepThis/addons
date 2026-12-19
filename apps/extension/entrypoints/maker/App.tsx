import type { MadeRecipe } from "@gonnakeepthis/core";
import { defaultRecipe, fitRecipe, type FrameSource, openSource, stillRecipe } from "@gonnakeepthis/gifmaker";
import { useCallback, useEffect, useRef, useState } from "react";
import { Logo, LookToggle, useToasts } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { currentShelf, shelfHref } from "../library/shelf";
import { record } from "../../lib/diary";
import { hasOpenLayer, isTyping } from "../../ui/layers";
import { type AfterAi, type AiStep, Editor } from "./Editor";
import { fromFile, type Loaded, loadFromParams, loadUrl, type Opened } from "./load";
import { Result, type Made } from "./Result";

type Phase =
  | { step: "start"; error?: string; retry?: () => Promise<Loaded> }
  | { step: "loading"; what: string }
  | { step: "edit"; opened: Opened; source: FrameSource; recipe: MadeRecipe }
  | { step: "done"; opened: Opened; source: FrameSource; made: Made };

const OPENS = /^(video\/|image\/)/;

/**
 * The GIF maker page. Opens on a library item (?id=), a made GIF to rework
 * (?edit=), or a web address (?url=&page=), else on a drop zone.
 */
export function App() {
  const [phase, setPhase] = useState<Phase>({ step: "loading", what: "Opening…" });
  const [toast, toasts] = useToasts();
  const sourceRef = useRef<FrameSource | undefined>(undefined);
  /** The AI run behind the picture being edited, for "Try sharper". */
  const [after, setAfter] = useState<AfterAi>();
  const [redo, setRedo] = useState<AiStep>();

  /** `from`: how the editor was opened, for the usage diary; none when it reopens on an AI result. */
  const open = useCallback(async (loading: Promise<Loaded | undefined>, what = "Opening the video…", from?: "item" | "again" | "web" | "file") => {
    setPhase({ step: "loading", what });
    const loaded = await loading.catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    if (!loaded) return setPhase({ step: "start" });
    if (!loaded.ok) return setPhase({ step: "start", error: loaded.error, ...("retry" in loaded && loaded.retry ? { retry: loaded.retry } : {}) });
    try {
      sourceRef.current?.dispose();
      const source = await openSource(loaded.opened.file);
      sourceRef.current = source;
      const recipe = loaded.opened.recipe
        ? fitRecipe(loaded.opened.recipe, source)
        : source.kind === "still"
          ? stillRecipe(source)
          : loaded.opened.wholeClip
            ? { ...defaultRecipe(source, 0), startMs: 0, endMs: source.durationMs }
            : defaultRecipe(source, loaded.opened.atMs ?? Math.min(source.durationMs / 3, 2000));
      setPhase({ step: "edit", opened: loaded.opened, source, recipe });
      if (from) void record({ kind: "editor", action: "open", from, media: source.kind === "video" ? "video" : source.kind === "gif" ? "gif" : "still" });
      document.title = source.kind === "still" ? `${loaded.opened.title ?? "Picture"} · Make` : `${loaded.opened.title ?? "Make"} · Make`;
    } catch (e) {
      setPhase({ step: "start", error: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    void open(loadFromParams(params), undefined, params.has("edit") ? "again" : params.has("id") ? "item" : params.has("url") || params.has("clip") ? "web" : undefined);
    return () => sourceRef.current?.dispose();
  }, [open]);

  const openFile = (file: File) => {
    if (!OPENS.test(file.type) && !/\.(mp4|m4v|mov|webm|gif|png|jpe?g|webp|avif)$/i.test(file.name)) {
      setPhase({ step: "start", error: `${file.name} is not a video or a picture.` });
      return;
    }
    void open(Promise.resolve({ ok: true, opened: fromFile(file) }), "Reading the file…", "file");
  };

  const back = shelfHref(currentShelf()?.id);

  // Escape goes back to the library from the first and last steps, where
  // nothing can be lost (a made GIF is already kept). The editor has its own
  // Escape: it closes its tools first and asks before dropping changes.
  const leavesOnEscape = phase.step === "start" || phase.step === "done" || phase.step === "loading";
  useEffect(() => {
    if (!leavesOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || hasOpenLayer()) return;
      if (isTyping(e)) return void (e.target as HTMLElement).blur();
      e.preventDefault();
      location.href = back;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leavesOnEscape, back]);

  return (
    <div className="maker">
      {phase.step === "start" && (
        <Start
          error={phase.error}
          onRetry={phase.retry ? () => void open(phase.retry!()) : undefined}
          onFile={openFile}
          onUrl={(url) => void open(loadUrl(url), "Getting the video…", "web")}
          back={back}
        />
      )}
      {phase.step === "loading" && (
        <div className="loading" role="status">
          <span className="spinner" aria-hidden="true" />
          {phase.what}
        </div>
      )}
      {phase.step === "edit" && (
        <Editor
          key={`${phase.opened.title}-${phase.source.durationMs}-${phase.opened.from?.id ?? ""}`}
          opened={phase.opened}
          source={phase.source}
          initial={phase.recipe}
          back={back}
          toast={toast}
          onMade={(made, recipe) => setPhase({ step: "done", opened: phase.opened, source: phase.source, made: { ...made, recipe } })}
          after={after}
          redo={redo}
          onRebase={(opened, recipe, ran, forward) => {
            setAfter(ran);
            setRedo(forward);
            void open(Promise.resolve({ ok: true as const, opened: { ...opened, recipe } }), "Opening the clean picture…");
          }}
        />
      )}
      {phase.step === "done" && (
        <Result
          made={phase.made}
          opened={phase.opened}
          back={back}
          toast={toast}
          onEdit={() => setPhase({ step: "edit", opened: phase.opened, source: phase.source, recipe: phase.made.recipe })}
          onAnother={() => {
            const r = phase.made.recipe;
            const len = r.endMs - r.startMs;
            const startMs = Math.min(r.endMs, Math.max(0, phase.source.durationMs - len));
            setPhase({ step: "edit", opened: phase.opened, source: phase.source, recipe: { ...r, startMs, endMs: Math.min(phase.source.durationMs, startMs + len), captions: [], stickers: [] } });
          }}
        />
      )}
      {toasts}
    </div>
  );
}

/** No video yet: drop, choose or paste one. */
function Start({ error, onRetry, onFile, onUrl, back }: { error?: string | undefined; onRetry: (() => void) | undefined; onFile: (f: File) => void; onUrl: (u: string) => void; back: string }) {
  const [over, setOver] = useState(false);
  const [url, setUrl] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
      const file = e.clipboardData?.files[0];
      if (file) return onFile(file);
      const text = e.clipboardData?.getData("text/plain").trim();
      if (text && /^https?:\/\//.test(text)) onUrl(text);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [onFile, onUrl]);
  return (
    <div
      className="start"
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes("Files")) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const file = e.dataTransfer.files[0];
        if (file) onFile(file);
      }}
    >
      <header className="topbar">
        <a className="gk-btn ghost icon" href={back} aria-label="Back to the library" title="Back to the library (Esc)">
          <Icon name="left" />
        </a>
        <Logo />
        <span className="spacer" />
        <LookToggle />
      </header>
      <main className="start-main">
        <h1 className="gk-display">Make</h1>
        <p className="gk-muted">Cut a few seconds out of a video, or put words on a picture. Then keep it.</p>
        {error && (
          <p className="start-error" role="alert">
            {error}
            {onRetry && (
              <button type="button" className="gk-btn small primary" onClick={onRetry}>
                Allow and try again
              </button>
            )}
          </p>
        )}
        <div className={over ? "dropzone over" : "dropzone"}>
          <Icon name="film" />
          <b>Drop a video, a GIF or a picture here</b>
          <span className="gk-muted">MP4, WebM, MOV, GIF, PNG, JPEG or WebP from your computer, or paste a screenshot</span>
          <button type="button" className="gk-btn primary" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" /> Choose a file
          </button>
        </div>
        <form
          className="url-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) onUrl(url.trim());
          }}
        >
          <input
            className="gk-input"
            type="url"
            placeholder="or paste a link: a Reddit post, v.redd.it, or a video file"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            aria-label="Video address"
          />
          <button type="submit" className="gk-btn" disabled={!url.trim()}>
            Open
          </button>
        </form>
        <p className="gk-muted small tip">
          Tip: on Reddit, the <b>GIF</b> sticker on a video opens it here. Anywhere else, right-click a video and pick <b>Make from this video</b>.
        </p>
      </main>
      <input
        ref={fileRef}
        type="file"
        accept="video/*,image/*,.mov,.m4v"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
    </div>
  );
}
