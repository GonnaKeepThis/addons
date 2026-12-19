import { KeepACopyButton, useLibrarySafe } from "../../ui/KeepACopy";
import { record } from "../../lib/diary";
import { type BulkProgress, type BulkResult, type ImportSource, importFiles } from "@gonnakeepthis/library";
import { useEffect, useRef, useState } from "react";
import { judge } from "../../lib/ai-core/reads";
import { notReadThese } from "../../lib/ai-core/reads-words";
import { readingAiHere } from "../../lib/ai-features";
import { loadAiSettings } from "../../lib/ai-settings";
import type { EnrichRequest, EnrichResponse, EnrichStatusRequest, EnrichStatusResponse, HashMissingRequest } from "../../lib/messages";
import { shelfStorage } from "./shelf";
import { importSeen } from "../../lib/import-seen";
import { removedPictures } from "../../lib/removed-pictures";
import { Icon } from "../../ui/icons";
import { useHoldUpdate } from "../../ui/components";
import { backdropProps, useLayer } from "../../ui/layers";
import { dragHasFiles, sourcesFromDrop, sourcesFromInput } from "./import-sources";
import { platform } from "../../lib/platform";
import { redditExportLinks } from "../../lib/reddit-export";
import { PickerShortcut } from "../../ui/PickerShortcut";
import type { RedditProgress, RedditSavedResult } from "../../lib/reddit-saved";
import {
  REDDIT_CHECK_MESSAGE,
  REDDIT_IMPORT_KEY,
  REDDIT_START_MESSAGE,
  REDDIT_STOP_MESSAGE,
  changeFollow,
  readFollow,
  type RedditCheck,
  type RedditImportState,
  shownState,
} from "../../lib/reddit-import";

interface Props {
  /** Files dropped on the page before the panel opened. */
  initial?: ImportSource[] | undefined;
  onClose: () => void;
  onReload: () => Promise<void>;
}

type State =
  | { step: "pick" }
  | { step: "reading" }
  | { step: "running"; progress: BulkProgress }
  /** Reddit saved posts, read by the worker; this page only watches. */
  | { step: "reddit"; progress: RedditProgress }
  | { step: "done"; result: BulkResult; ai: AiPlan; reddit?: RedditDone };

type RedditDone = Pick<Extract<RedditSavedResult, { ok: true }>, "user" | "read" | "textOnly" | "gone" | "capped">;

/** What the Reddit card says before anything runs. */
type RedditView = { kind: "checking" } | RedditCheck | { kind: "cut-short"; done: number; total: number };

const REDDIT_LOGIN = "https://www.reddit.com/login/";

/** What happens with AI tags for the new items. */
type AiPlan =
  | { kind: "none" }
  | { kind: "queued"; count: number }
  | { kind: "offer"; ids: string[] }
  | { kind: "failed"; error: string }
  /** The connected AI reads none of them, because their source is off: said in a line, with the way to the switch. */
  | { kind: "off"; line: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

async function planAi(ids: string[]): Promise<AiPlan> {
  if (!ids.length) return { kind: "none" };
  const status = (await browser.runtime
    .sendMessage({ type: "gonnakeepthis/enrich-status" } satisfies EnrichStatusRequest)
    .catch(() => undefined)) as EnrichStatusResponse | undefined;
  if (!status?.configured) return { kind: "none" };
  const settings = await loadAiSettings();
  // An AI somewhere else reads only the sources switched on: nothing is offered or queued for the rest.
  const ai = await readingAiHere(settings);
  if (ai) {
    const storage = shelfStorage();
    const keeps = (await Promise.all(ids.map((id) => storage.getCapture(id)))).filter((c) => !!c);
    const verdicts = keeps.map((c) => ({ id: c.id, verdict: judge(c, ai.reads) }));
    const readable = verdicts.filter((v) => v.verdict.read).map((v) => v.id);
    if (!readable.length) {
      const off = verdicts.map((v) => v.verdict).find((v) => !v.read && v.why === "off");
      return off && !off.read ? { kind: "off", line: notReadThese(ai.name, off.source) } : { kind: "none" };
    }
    ids = readable;
  }
  if (!settings.autoEnrich) return { kind: "offer", ids };
  return queue(ids);
}

async function queue(ids: string[]): Promise<AiPlan> {
  const response = (await browser.runtime.sendMessage({ type: "gonnakeepthis/enrich", ids } satisfies EnrichRequest)) as EnrichResponse;
  return response.ok ? { kind: "queued", count: response.queued } : { kind: "failed", error: response.error };
}

/**
 * Bring an existing meme pile in: files, folders or zips, picked or dropped.
 * Runs in this page (the files are here, and IndexedDB is shared with the
 * worker), then asks the worker for thumbnails, variant hashes and, if set
 * up, AI tags.
 */
export function ImportPanel({ initial, onClose, onReload }: Props) {
  const [state, setState] = useState<State>({ step: "pick" });
  useHoldUpdate(state.step === "running", "import");
  const [dragging, setDragging] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController>(undefined);
  const doneRef = useRef<HTMLButtonElement>(null);
  const started = useRef(false);
  const rootRef = useRef<HTMLElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const keepGoingRef = useRef<HTMLButtonElement>(null);
  // Leaving while an import runs asks first; what is already in stays either way.
  const [askStop, setAskStop] = useState(false);

  // What the last run was given, so pictures it left out because the person unkept them can be brought back by asking.
  const lastRun = useRef<{ reddit: true } | { picked: ImportSource[] }>(undefined);
  const run = async (picked: ImportSource[], again = false) => {
    lastRun.current = { picked };
    // Reddit's data request: its links go to the Reddit import in the worker.
    const { links, rest: sources } = await redditExportLinks(picked).catch(() => ({ links: [] as string[], rest: picked }));
    if (links.length) {
      followingReddit.current = true;
      void platform().messages.send({ type: REDDIT_START_MESSAGE, links, ...(again ? { again } : {}) });
      if (!sources.length) {
        setState({ step: "reddit", progress: { total: links.length, done: 0, added: 0, duplicates: 0, skipped: 0, failed: 0, read: 0, more: true } });
        return;
      }
    }
    if (!sources.length) {
      setState({ step: "pick" });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ step: "running", progress: { total: sources.length, done: 0, added: 0, duplicates: 0, skipped: 0, failed: 0 } });
    let last = 0;
    const result = await importFiles(shelfStorage(), sources, {
      signal: controller.signal,
      seen: importSeen(),
      removed: removedPictures(),
      again,
      onProgress: (progress) => {
        // A few repaints a second is plenty, and keeps big imports fast.
        const now = performance.now();
        if (now - last < 120 && progress.done < progress.total) return;
        last = now;
        setState({ step: "running", progress });
      },
    });
    abortRef.current = undefined;
    setAskStop(false);
    const added = result.added + result.libraries.reduce((n, l) => n + l.added, 0);
    const ai = await planAi(result.addedIds).catch((e: unknown) => ({ kind: "failed", error: String(e) }) as AiPlan);
    setState({ step: "done", result, ai });
    void record({ kind: "library", action: "import", count: added, value: result.libraries.length ? "backup" : "files" });
    await onReload();
    if (result.notes.length) console.info("GonnaKeepThis import notes:\n" + result.notes.join("\n"));
    // Thumbnails and variant groups, a batch at a time.
    for (let round = 0; round < 500; round++) {
      const changed = (await browser.runtime
        .sendMessage({ type: "gonnakeepthis/hash-missing" } satisfies HashMissingRequest)
        .catch(() => 0)) as number;
      if (!changed) break;
      await onReload();
    }
  };

  // Reddit: who is signed in, and a run the worker may already have going.
  const [reddit, setReddit] = useState<RedditView>({ kind: "checking" });
  const followingReddit = useRef(false);
  const checkReddit = () => {
    setReddit({ kind: "checking" });
    void platform()
      .messages.send<RedditCheck>({ type: REDDIT_CHECK_MESSAGE })
      .then((r) => setReddit(r ?? { ok: false, reason: "unreachable" }))
      .catch(() => setReddit({ ok: false, reason: "unreachable" }));
  };
  useEffect(() => {
    const show = async (raw: unknown) => {
      const state = shownState(raw as RedditImportState | undefined);
      if (!state) return;
      if (state.status === "running") {
        followingReddit.current = true;
        setState({ step: "reddit", progress: state.progress });
      } else if (state.status === "cut-short") {
        setReddit({ kind: "cut-short", done: state.progress.done, total: state.progress.total });
      } else if (followingReddit.current) {
        followingReddit.current = false;
        if (state.status === "failed") {
          setReddit({ ok: false, reason: state.reason, ...(state.detail ? { detail: state.detail } : {}) });
          setState({ step: "pick" });
          return;
        }
        const { user, read, textOnly, gone, capped } = state.result;
        const ai = await planAi(state.result.addedIds).catch((e: unknown) => ({ kind: "failed", error: String(e) }) as AiPlan);
        setState({ step: "done", result: state.result, ai, reddit: { user, read, textOnly, gone, capped } });
        void record({ kind: "library", action: "import", count: state.result.added, value: "reddit" });
        await onReload();
      }
    };
    void platform()
      .storage.get(REDDIT_IMPORT_KEY)
      .then((got) => {
        const state = shownState(got[REDDIT_IMPORT_KEY] as RedditImportState | undefined);
        if (state?.status === "running" || state?.status === "cut-short") void show(got[REDDIT_IMPORT_KEY]);
        // Started from the welcome page a moment ago and Reddit said no: say why here.
        else if (state?.status === "failed" && Date.now() - state.finishedAt < 60_000) {
          setReddit({ ok: false, reason: state.reason, ...(state.detail ? { detail: state.detail } : {}) });
          return;
        }
        if (state?.status !== "running") checkReddit();
      });
    let last = 0;
    return platform().storage.watch([REDDIT_IMPORT_KEY], (changes) => {
      const next = changes[REDDIT_IMPORT_KEY]?.newValue;
      // The library grows while it runs: a reload every few seconds, not per picture.
      const now = performance.now();
      if (now - last > 4000) {
        last = now;
        void onReload();
      }
      void show(next);
    });
  }, []);
  const startReddit = (again = false) => {
    lastRun.current = { reddit: true };
    followingReddit.current = true;
    void platform().messages.send({ type: REDDIT_START_MESSAGE, ...(again ? { again } : {}) });
  };
  const bringBack = () => {
    const last = lastRun.current;
    if (!last) return;
    if ("reddit" in last) startReddit(true);
    else void run(last.picked, true);
  };

  useEffect(() => {
    if (initial?.length && !started.current) {
      started.current = true;
      void run(initial);
    }
  }, [initial]);

  useEffect(() => {
    if (state.step === "done") doneRef.current?.focus();
  }, [state.step]);

  const busy = state.step === "running" || state.step === "reading";
  const stop = () => {
    setAskStop(false);
    abortRef.current?.abort();
  };
  /** Escape, the close button and the backdrop: close, or ask first while busy. */
  const requestClose = () => {
    if (!busy) return onClose();
    // A second Escape while asking means "never mind".
    if (askStop) return setAskStop(false);
    setAskStop(true);
  };
  useLayer(rootRef, { onEscape: requestClose, initialFocus: initial?.length ? rootRef : chooseRef });
  useEffect(() => {
    if (askStop) keepGoingRef.current?.focus();
    else if (busy) rootRef.current?.focus();
  }, [askStop]);

  const onDrop = (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    if (busy) return;
    setState({ step: "reading" });
    void sourcesFromDrop(e.dataTransfer).then(run);
  };

  return (
    <div className="overlay center" {...backdropProps(requestClose)}>
      <section ref={rootRef} className="import-panel" role="dialog" aria-modal="true" aria-labelledby="import-title" tabIndex={-1}>
        <header className="import-head">
          <span className="sticker-icon" aria-hidden="true">
            <Icon name="folder" />
          </span>
          <h2 id="import-title">Bring in your memes</h2>
          <button type="button" className="gk-btn ghost icon close" onClick={requestClose} aria-label="Close" title="Close (Esc)">
            <Icon name="close" />
          </button>
        </header>

        {state.step === "pick" && (
          <>
            <RedditSource view={reddit} onStart={() => startReddit()} onCheck={checkReddit} />
            <div
              className={dragging ? "dropzone over" : "dropzone"}
              onDragOver={(e) => {
                if (!dragHasFiles(e.dataTransfer)) return;
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <p className="drop-title">Drop pictures, GIFs, videos, folders or zips here</p>
              <p className="gk-muted">
                A camera-roll export, a Discord favourites download, a Telegram Desktop export (JSON), the zip from Reddit’s data request, or a GonnaKeepThis backup.
                Folder names become tags; copies are kept once.
              </p>
              <div className="drop-actions">
                <button
                  ref={chooseRef}
                  type="button"
                  // One primary at a time: Reddit's button when it can run.
                  className={"ok" in reddit && reddit.ok ? "gk-btn" : "gk-btn primary"}
                  onClick={() => filesRef.current?.click()}
                >
                  <Icon name="upload" /> Choose files
                </button>
                <button type="button" className="gk-btn" onClick={() => folderRef.current?.click()}>
                  <Icon name="folder" /> Choose a folder
                </button>
              </div>
            </div>
            <p className="gk-muted small">Everything stays on this device. HEIC photos need converting to JPEG first.</p>
          </>
        )}

        {state.step === "reading" && <p className="import-status">Reading the folders…</p>}

        {state.step === "running" && <Progress progress={state.progress} onCancel={stop} />}

        {state.step === "reddit" && <RedditProgressView progress={state.progress} onStop={() => void platform().messages.send({ type: REDDIT_STOP_MESSAGE })} />}

        {busy && askStop && (
          <div className="import-confirm" role="alertdialog" aria-labelledby="import-stop-q">
            <p id="import-stop-q">Stop the import? Everything added so far stays in your library.</p>
            <div className="drop-actions">
              <button ref={keepGoingRef} type="button" className="gk-btn primary" onClick={() => setAskStop(false)}>
                Keep importing
              </button>
              <button type="button" className="gk-btn" onClick={stop}>
                Stop
              </button>
            </div>
          </div>
        )}

        {state.step === "done" && (
          <Summary
            result={state.result}
            ai={state.ai}
            {...(state.reddit ? { reddit: state.reddit } : {})}
            onTag={async (ids) => setState({ ...state, ai: await queue(ids).catch((e: unknown) => ({ kind: "failed", error: String(e) }) as AiPlan) })}
            onBringBack={lastRun.current ? bringBack : undefined}
            onAgain={() => {
              started.current = false;
              setState({ step: "pick" });
            }}
            doneRef={doneRef}
            onClose={onClose}
          />
        )}

        <input
          ref={filesRef}
          type="file"
          multiple
          accept="image/*,video/*,.zip,application/zip,.json,.csv"
          hidden
          onChange={(e) => {
            const files = e.target.files ? sourcesFromInput(e.target.files) : [];
            e.target.value = "";
            void run(files);
          }}
        />
        <input
          ref={folderRef}
          type="file"
          hidden
          // Folder picking: not in React's input typings.
          {...{ webkitdirectory: "", directory: "" }}
          onChange={(e) => {
            const files = e.target.files ? sourcesFromInput(e.target.files) : [];
            e.target.value = "";
            void run(files);
          }}
        />
      </section>
    </div>
  );
}

function Progress({ progress, onCancel }: { progress: BulkProgress; onCancel: () => void }) {
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="import-progress">
      <div
        className="bar-track"
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="import-count">
        <b>{progress.done.toLocaleString()}</b> of {plural(progress.total, "file")}
      </p>
      <Tally progress={progress} />
      <p className="gk-muted small current" title={progress.current}>
        {progress.current ?? " "}
      </p>
      <button type="button" className="gk-btn small" onClick={onCancel}>
        Stop
      </button>
    </div>
  );
}

function Tally({ progress }: { progress: BulkProgress }) {
  return (
    <ul className="tally">
      <li className="new">
        <b>{progress.added.toLocaleString()}</b> new
      </li>
      <li>
        <b>{progress.duplicates.toLocaleString()}</b> already kept
      </li>
      {progress.skipped > 0 && (
        <li>
          <b>{progress.skipped.toLocaleString()}</b> skipped
        </li>
      )}
      {progress.failed > 0 && (
        <li className="bad">
          <b>{progress.failed.toLocaleString()}</b> failed
        </li>
      )}
    </ul>
  );
}

function Summary({
  result,
  ai,
  onTag,
  onAgain,
  onBringBack,
  onClose,
  doneRef,
  reddit,
}: {
  result: BulkResult;
  ai: AiPlan;
  reddit?: RedditDone;
  /** Runs the same import again, with what the person unkept. */
  onBringBack: (() => void) | undefined;
  onTag: (ids: string[]) => Promise<void>;
  onAgain: () => void;
  onClose: () => void;
  doneRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const safe = useLibrarySafe();
  const fromBackups = result.libraries.reduce((n, l) => n + l.added, 0);
  const merged = result.libraries.reduce((n, l) => n + l.merged, 0);
  const total = { ...result, added: result.added + fromBackups, duplicates: result.duplicates + merged };
  return (
    <div className="import-done">
      <p className="import-count">
        {result.cancelled ? "Stopped. " : ""}
        {total.added ? (
          <>
            <b>{plural(total.added, "new reaction")}</b> in your library.
          </>
        ) : (
          "Nothing new this time."
        )}
      </p>
      <Tally progress={total} />
      {reddit && <RedditLine reddit={reddit} />}
      {(result.removed ?? 0) > 0 && (
        <p className="import-next" data-testid="import-removed">
          {plural(result.removed, "picture")} you unkept earlier stayed out.
          {onBringBack && (
            <>
              {" "}
              <button type="button" className="linkish" onClick={onBringBack}>
                Bring {result.removed === 1 ? "it" : "them"} back
              </button>
            </>
          )}
        </p>
      )}
      {reddit && <FollowLine />}
      {total.added > 0 && (
        <p className="import-next">
          Try it: click into any reply box, press <PickerShortcut /> and type a word from {reddit ? "a post title" : "a file or folder name"}.
        </p>
      )}
      {total.added > 0 && safe === false && (
        <p className="import-next" data-testid="import-copy">
          They live only on this device so far. <KeepACopyButton label="Keep a copy in a folder" />
        </p>
      )}
      {total.added > 0 && <p className="gk-muted small">Look-alikes are grouped as variants while thumbnails are made.</p>}
      {ai.kind === "queued" && (
        <p className="ai-note">
          <Icon name="sparkle" /> {plural(ai.count, "item")} queued for tagging.
        </p>
      )}
      {ai.kind === "offer" && (
        <p className="ai-note">
          <button type="button" className="gk-btn small grape" onClick={() => void onTag(ai.ids)}>
            <Icon name="sparkle" /> Tag the {plural(ai.ids.length, "new one")} with AI
          </button>
        </p>
      )}
      {ai.kind === "failed" && <p className="ai-note bad">Tagging was not queued: {ai.error}</p>}
      {ai.kind === "off" && (
        <p className="gk-muted small" data-testid="import-not-read">
          {ai.line} <a href={browser.runtime.getURL("/options.html") + "#connect-ai"} target="_blank" rel="noreferrer">Change</a>
        </p>
      )}
      {result.notes.length > 0 && (
        <details className="notes">
          <summary>
            {plural(result.notes.length, reddit ? "item" : "file")} left out (why)
          </summary>
          <ul>
            {result.notes.slice(0, 200).map((n) => (
              <li key={n}>{n}</li>
            ))}
            {result.notes.length > 200 && <li>…and {result.notes.length - 200} more (in the console)</li>}
          </ul>
        </details>
      )}
      <div className="drop-actions">
        <button ref={doneRef} type="button" className="gk-btn primary" onClick={onClose}>
          <Icon name="check" /> Done
        </button>
        <button type="button" className="gk-btn" onClick={onAgain}>
          Import more
        </button>
      </div>
    </div>
  );
}

/** The Reddit card: who is signed in, and one button. */
function RedditSource({ view, onStart, onCheck }: { view: RedditView; onStart: () => void; onCheck: () => void }) {
  const ready = "ok" in view && view.ok;
  return (
    <div className="source-card">
      <div className="source-text">
        <b>Your Reddit saved posts</b>
        <span className="gk-muted">Pictures, GIFs and videos, with their titles, so you can find them by what the post said.</span>
        <RedditStatus view={view} />
      </div>
      <div className="source-actions">
        {ready && (
          <button type="button" className="gk-btn primary" onClick={onStart}>
            Bring them in
          </button>
        )}
        {"kind" in view && view.kind === "cut-short" && (
          <button type="button" className="gk-btn primary" onClick={onStart}>
            Carry on
          </button>
        )}
        {"ok" in view && !view.ok && view.reason === "signed-out" && (
          <>
            <a className="gk-btn" href={REDDIT_LOGIN} target="_blank" rel="noreferrer">
              Sign in to Reddit <Icon name="external" />
            </a>
            <button type="button" className="gk-btn ghost small" onClick={onCheck}>
              Check again
            </button>
          </>
        )}
        {"ok" in view && !view.ok && view.reason === "unreachable" && (
          <button type="button" className="gk-btn ghost small" onClick={onCheck}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

function RedditStatus({ view }: { view: RedditView }) {
  if ("kind" in view) {
    if (view.kind === "checking") return <span className="source-fact">checking Reddit…</span>;
    return (
      <span className="source-fact">
        stopped at {view.done.toLocaleString()} of {view.total.toLocaleString()} · what came in stays
      </span>
    );
  }
  if (view.ok) return <span className="source-fact">u/{view.user} · signed in</span>;
  if (view.reason === "signed-out") return <span className="source-note">Sign in to Reddit here first, then check again.</span>;
  return <span className="source-note">Reddit did not answer. Try again in a minute.</span>;
}

function RedditProgressView({ progress, onStop }: { progress: RedditProgress; onStop: () => void }) {
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="import-progress">
      <p className="import-count">Reading your Reddit saved posts</p>
      <div className="bar-track" role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
        <span style={{ width: `${progress.more ? Math.min(pct, 95) : pct}%` }} />
      </div>
      <p className="gk-muted small">
        {progress.read.toLocaleString()} read{progress.more ? ", more to come" : ""}
      </p>
      <Tally progress={progress} />
      <p className="gk-muted small current" title={progress.current}>
        {progress.current ?? "\u00a0"}
      </p>
      <p className="gk-muted small">Going slowly so Reddit stays friendly. You can close this: it carries on, and the toolbar button shows how far it got.</p>
      <button type="button" className="gk-btn small" onClick={onStop}>
        Stop
      </button>
    </div>
  );
}

function RedditLine({ reddit }: { reddit: RedditDone }) {
  const parts = [`${plural(reddit.read, "post or comment", "posts and comments")} read from u/${reddit.user}`];
  if (reddit.textOnly) parts.push(`${reddit.textOnly.toLocaleString()} had no picture`);
  if (reddit.gone) parts.push(`${reddit.gone.toLocaleString()} were deleted`);
  return (
    <p className="gk-muted small">
      {parts.join(", ")}.{reddit.capped ? " Reddit lists only your newest 1,000: for older ones, ask Reddit for your data (reddit.com/settings/data-request) and drop the zip it sends here." : ""}
    </p>
  );
}

/** After a Reddit import: what you save on Reddit from now on comes in too, with a way out. */
function FollowLine() {
  const [on, setOn] = useState<boolean>();
  useEffect(() => {
    void readFollow(platform().storage).then((f) => setOn(f.on));
  }, []);
  if (on === undefined) return null;
  const turn = async (next: boolean) => {
    await changeFollow(platform().storage, (current) => ({ ...current, on: next }));
    setOn(next);
  };
  return on ? (
    <p className="import-next">
      From now on, what you save on Reddit comes in by itself, every few hours.{" "}
      <button type="button" className="linkish" onClick={() => void turn(false)}>
        Turn off
      </button>
    </p>
  ) : (
    <p className="import-next">
      What you save on Reddit later can come in by itself.{" "}
      <button type="button" className="linkish" onClick={() => void turn(true)}>
        Turn on
      </button>
    </p>
  );
}
