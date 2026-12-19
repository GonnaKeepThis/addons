import { siteName } from "../../lib/site-labels";
import type { MadeCaption, MadeRecipe } from "@gonnakeepthis/core";
import { cropRect, drawCaptions, ErasedSource, pasteAreas, followCrop, type FrameSource, frameSchedule, outputSize, renderGif, renderStill, renderVideo, sizeForCapHeight, smoothTrack, type TrackPoint, trackToKeys } from "@gonnakeepthis/gifmaker";
import { useEffect, useMemo, useRef, useState } from "react";
import { ASK, describeBox, type EditModel, ERASE_TEXT, estimateEditUsd, FIX_AREA, formatUsd, type ImageAction, sharperModel } from "@gonnakeepthis/ai";
import { letteringProblem, wantedPhrases } from "../../lib/lettering";
import { keepEdited, keepMade } from "../../lib/maker-keep";
import { keepEntry, record } from "../../lib/diary";
import { cleanProblem, editorFeatures } from "@gonnakeepthis/library";
import { askForTranslate, translateCaption, translateWay } from "../../lib/translate";
import { pictureAiName } from "../../lib/ai-features";
import { extraAi } from "../../lib/extra-ai";
import { type AiTool, aiTool, askForProvider, loadPictureAi, MARK_STAYS, onPicture, type PictureAi, runOnPicture } from "../../lib/picture-ai";
import { findText, type FoundText } from "../../lib/ocr";
import { MADE_SAVED_MESSAGE, type MadeSavedRequest } from "../../lib/maker-messages";
import { Leaves, type PushToast, useHoldUpdate } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { shelfStorage } from "../library/shelf";
import { estimateSize, formatBytes } from "./estimate";
import { useHistory } from "./history";
import { type Box, boxAt, dragCrop, followSpan, keyNear, mergeTrack, removeKey, reshape, setEase } from "./crop-motion";
import { Cuts, useCuts } from "./Cuts";
import { Inspector } from "./Inspector";
import type { Opened } from "./load";
import { filmstrip, Preview } from "./preview";
import type { Made } from "./Result";
import { type AreaAi, type FoundBox, type Selected, Stage, type TextAi, type TextTranslate } from "./Stage";

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
import { formatTime, Timeline, viewFor } from "./Timeline";

interface Props {
  opened: Opened;
  source: FrameSource;
  initial: MadeRecipe;
  back: string;
  toast: PushToast;
  onMade: (made: Omit<Made, "recipe">, recipe: MadeRecipe) => void;
  /** Reopens the editor on another picture (an AI-cleaned copy), with this recipe. */
  onRebase?: (opened: Opened, recipe: MadeRecipe, after?: AfterAi, redo?: AiStep) => void;
  /** The AI run that made this picture, for a second try. */
  after?: AfterAi | undefined;
  /** Where Redo goes after an Undo stepped back past an AI run. */
  redo?: AiStep | undefined;
}

/** A picture the editor can step to across an AI run: the file, its recipe, and the run that made it. */
export interface AiStep {
  opened: Opened;
  recipe: MadeRecipe;
  after?: AfterAi;
}

type Area = { x: number; y: number; w: number; h: number };

/** One AI run, kept so it can be tried again on the picture it started from. */
export interface AfterAi {
  /** The library id of the picture the run made. */
  forId: string;
  action: ImageAction;
  fields: Record<string, string>;
  areas: Area[] | "all";
  next: (r: MadeRecipe) => MadeRecipe;
  said: string;
  /** The picture and recipe the run started from. */
  base: { opened: Opened; recipe: MadeRecipe };
  /** What a second try runs on, and whether it is the stronger model. */
  retry: EditModel;
  sharper: boolean;
  /** What the on-device reading found wrong with the result. */
  problem?: string | undefined;
  /** Where Undo goes: the picture before this run, and the run that made that one. */
  undo?: AiStep;
}

/** Reaction emoji first; any other can be typed. */
const EMOJI = ["😂", "🤣", "😭", "💀", "🔥", "👀", "🙄", "😬", "🤡", "😍", "🥲", "🤯", "😤", "😎", "🫠", "🤔", "👍", "👎", "👏", "🙏", "💯", "❤️", "💔", "⚡", "✨", "🎉", "🍿", "☕", "🚩", "❌", "✅", "🇷🇴"];

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable]");

export function Editor({ opened, source, initial, back, toast, onMade, onRebase, after, redo }: Props) {
  const history = useHistory(initial);
  const recipe = history.value;
  // Text taken off the picture is filled in here, for the preview and the export alike.
  const shown = useMemo(() => new ErasedSource(source), [source]);
  shown.areas = recipe.erase;
  const preview = useMemo(() => new Preview(shown, opened.file), [shown, opened.file]);
  const [playhead, setPlayhead] = useState(initial.startMs);
  const [playing, setPlaying] = useState(false);
  const [selected, setSelected] = useState<Selected>();
  const [cropping, setCropping] = useState(false);
  const [fineOpen, setFineOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [estimate, setEstimate] = useState<number>();
  const [view, setView] = useState(() => viewFor(source.durationMs, initial.startMs, initial.endMs));
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [progress, setProgress] = useState<number>();
  const renderAbort = useRef<AbortController>(undefined);
  const cuts = useCuts(opened);
  /** A still picture: no time, so no playback, timeline or clip controls. */
  const still = source.kind === "still";

  // ---- a crop that moves -----------------------------------------------------
  // Where the one crop was last set: dragging it at another moment starts the motion.
  const cropSetAt = useRef<number>(undefined);
  const keysAtDrag = useRef<number>(undefined);
  const [following, setFollowing] = useState<number>();
  const followAbort = useRef<AbortController>(undefined);
  // The last track before smoothing, so Steady / Tight can redo it without following again.
  const [lastTrack, setLastTrack] = useState<{ points: TrackPoint[]; span: { startMs: number; endMs: number }; at: number; box: Box; how: "steady" | "tight" }>();
  const dragBase = useRef<MadeRecipe>(undefined);
  const onCropDrag = (box: Box, shape = false) => {
    if (keysAtDrag.current === undefined) {
      keysAtDrag.current = history.get().cropKeys?.length ?? 0;
      dragBase.current = history.get();
      // A point belongs to one moment: the picture holds still while the box moves.
      preview.pause();
    }
    // An edge of a moving crop: every point takes the new shape, and this one also its new place.
    if (shape && dragBase.current) {
      setLastTrack(undefined);
      const base = dragBase.current;
      history.preview(() => dragCrop(reshape(base, box, source), playhead, box, source, cropSetAt.current));
    } else history.preview((r) => dragCrop(r, playhead, box, source, cropSetAt.current));
  };
  const runFollow = async (forwardOnly: boolean) => {
    const r = history.get();
    const box = boxAt(r, playhead);
    if (!r.crop || box.w > 0.98) {
      toast("Make the box smaller around what to follow first, then press Follow this.");
      return;
    }
    preview.pause();
    followAbort.current?.abort();
    const controller = new AbortController();
    followAbort.current = controller;
    const span = followSpan(r, playhead, forwardOnly);
    setFollowing(0);
    try {
      const got = await followCrop(source, box, playhead, span, { signal: controller.signal, onProgress: setFollowing, how: "steady" });
      if (controller.signal.aborted) return;
      history.set((cur) => mergeTrack(cur, span, playhead, box, got.keys));
      setLastTrack({ points: got.points, span, at: playhead, box, how: "steady" });
      if (got.lostAt.length) toast(`Lost it at ${got.lostAt.map((ms) => formatTime(ms)).join(" and ")}. Pause there and drag the box back onto it.`);
    } catch (e) {
      toast(`Could not follow it: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      if (followAbort.current === controller) setFollowing(undefined);
    }
  };
  const onCropEnd = () => {
    const before = keysAtDrag.current ?? 0;
    keysAtDrag.current = undefined;
    dragBase.current = undefined;
    history.commit();
    const r = history.get();
    const now = r.cropKeys?.length ?? 0;
    if (!now) cropSetAt.current = playhead;
    if (before < 2 && now >= 2) toast(`The crop now moves between ${now} points.`, "info", { label: "Undo", run: () => history.undo() });
    // A correction inside a track: follow again from here.
    const i = keyNear(r, playhead);
    if (i >= 0 && r.cropKeys?.[i + 1]?.tracked) void runFollow(true);
  };
  const onCropShape = (box: Box | undefined) => {
    setLastTrack(undefined);
    if (!box) {
      cropSetAt.current = undefined;
      return history.set((r) => {
        const { crop: _c, cropKeys: _k, ...rest } = r;
        return rest;
      });
    }
    history.set((r) => reshape(r, box, source));
  };
  const removePointHere = () => history.set((r) => removeKey(r, keyNear(r, playhead)));
  const keyOn = keyNear(recipe, playhead);
  const ease = keyOn > 0 ? (recipe.cropKeys![keyOn]!.ease ?? "glide") : undefined;
  const cropTools = still ? undefined : (
    <>
      <span className="crop-tools">
        {following !== undefined ? (
          <>
            <span className="following" role="status">
              Following… {Math.round(following * 100)}%
            </span>
            <button type="button" className="gk-chip" onClick={() => followAbort.current?.abort()}>
              Stop
            </button>
          </>
        ) : (
          <button type="button" className="gk-btn small" onClick={() => void runFollow(false)} title="Follow what is in the middle of the box through the clip">
            Follow this
          </button>
        )}
        {ease && (
          <span className="seg-mini" role="group" aria-label="Into this point">
            {(["glide", "cut"] as const).map((e) => (
              <button
                key={e}
                type="button"
                className={ease === e ? "gk-chip on" : "gk-chip"}
                aria-pressed={ease === e}
                onClick={() => history.set((r) => setEase(r, keyOn, e))}
                title={e === "glide" ? "Glide here from the previous point" : "Jump here at this moment"}
              >
                {e === "glide" ? "Glide" : "Cut"}
              </button>
            ))}
          </span>
        )}
        {keyOn >= 0 && (recipe.cropKeys?.length ?? 0) > 1 && (
          <button type="button" className="gk-chip" onClick={removePointHere} title="Remove this point (Delete)">
            Remove point
          </button>
        )}
        {lastTrack && following === undefined && (
          <span className="seg-mini" role="group" aria-label="How closely the crop follows">
            {(["steady", "tight"] as const).map((how) => (
              <button
                key={how}
                type="button"
                className={lastTrack.how === how ? "gk-chip on" : "gk-chip"}
                aria-pressed={lastTrack.how === how}
                title={how === "steady" ? "Like a calm camera" : "Keeps it in the middle"}
                onClick={() => {
                  setLastTrack({ ...lastTrack, how });
                  const crop = history.get().crop ?? lastTrack.box;
                  history.set((r) => mergeTrack(r, lastTrack.span, lastTrack.at, lastTrack.box, trackToKeys(smoothTrack(lastTrack.points, how), crop)));
                }}
              >
                {how === "steady" ? "Steady" : "Tight"}
              </button>
            ))}
          </span>
        )}
      </span>
      {(recipe.cropKeys?.length ?? 0) < 2 && following === undefined && <span className="hint">To make it move, go to another moment and drag the box there.</span>}
    </>
  );

  useEffect(() => () => followAbort.current?.abort(), []);
  // Cropping works on one frame at a time.
  useEffect(() => {
    if (cropping) preview.pause();
  }, [cropping, preview]);

  // ---- preview -------------------------------------------------------------
  useEffect(() => {
    preview.onTime = (ms, on) => {
      setPlayhead(ms);
      setPlaying(on);
    };
    return () => preview.dispose();
  }, [preview]);
  useEffect(() => preview.setRecipe(recipe), [preview, recipe]);
  // Opens playing, so the loop explains itself.
  useEffect(() => {
    if (still) return;
    const t = setTimeout(() => preview.play(), 250);
    return () => clearTimeout(t);
  }, [preview]);

  // ---- filmstrip for the visible span --------------------------------------
  useEffect(() => {
    if (still) return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      void filmstrip(opened.file, source, view.from, view.to, 12, 54, controller.signal)
        .then((urls) => {
          if (controller.signal.aborted) return urls.forEach(URL.revokeObjectURL);
          setThumbs((old) => {
            old.forEach(URL.revokeObjectURL);
            return urls;
          });
        })
        .catch(() => undefined);
    }, 150);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [opened.file, source, view.from, view.to]);

  // ---- size estimate, after changes settle ---------------------------------
  const estimateKey = JSON.stringify([recipe.startMs, recipe.endMs, recipe.fps, recipe.speed, recipe.width, recipe.crop, recipe.cropKeys?.length, recipe.colors, recipe.dither, recipe.direction, recipe.format, recipe.captions.length, recipe.stickers.length, recipe.erase?.length, JSON.stringify(recipe.areas ?? [])]);
  useEffect(() => {
    setEstimate(undefined);
    const controller = new AbortController();
    const t = setTimeout(() => {
      void estimateSize(shown, history.get(), controller.signal)
        .then((n) => !controller.signal.aborted && setEstimate(n))
        .catch(() => undefined);
    }, 450);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [estimateKey, shown]);

  // ---- text on the picture -------------------------------------------------
  // Read on this device once the editor settles; clicking a line lifts it off
  // the picture as a caption that can be changed, moved or deleted.
  const [texts, setTexts] = useState<FoundText[]>([]);
  useEffect(() => {
    if (source.kind === "video") return;
    const controller = new AbortController();
    const t = setTimeout(() => {
      void readText(source, initial.startMs, controller.signal)
        .then((found) => !controller.signal.aborted && setTexts(found))
        // Reading is a help, never in the way: the editor works the same without it.
        .catch((e) => console.warn("Could not read the text on the picture:", e));
    }, 600);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [source]);
  const crop = cropRect(recipe, source, playhead);
  const foundBoxes: FoundBox[] = texts.flatMap((f, index) => {
    if ((recipe.erase ?? []).some((a) => overlapShare(a, f.box) > 0.5)) return [];
    const box = {
      x: (f.box.x * source.width - crop.x) / crop.w,
      y: (f.box.y * source.height - crop.y) / crop.h,
      w: (f.box.w * source.width) / crop.w,
      h: (f.box.h * source.height) / crop.h,
    };
    if (box.x + box.w <= 0 || box.y + box.h <= 0 || box.x >= 1 || box.y >= 1) return [];
    return [{ index, text: f.text, box }];
  });
  // ---- AI for lifted text ----------------------------------------------------
  const [pictureAi, setPictureAi] = useState<PictureAi>();
  useEffect(() => {
    const load = () => void loadPictureAi().then(setPictureAi).catch(() => undefined);
    load();
    // A model connected in Settings (another tab) unlocks the tools here without a reload.
    const onChange = (changes: Record<string, unknown>, area: string) =>
      area === "local" && "aiSettings" in changes && load();
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  const [cleaning, setCleaning] = useState(false);
  const eraseTool = onPicture(aiTool(ERASE_TEXT.id, pictureAi), opened.from);
  // A whole-picture model cleans a still; a GIF's every frame would need its own run.
  const textAi: TextAi | undefined =
    still && onRebase && (recipe.erase?.length ?? 0) > 0 ? { tool: eraseTool, busy: cleaning, onRun: () => cleanUp() } : undefined;
  /**
   * Runs one AI action on the whole picture, takes back only `areas` (shares
   * of the source) from the model's copy, keeps that as a new library item
   * and carries on editing over it. Undo goes back to the picture before.
   */
  const runOnAreas = (
    tool: AiTool,
    action: ImageAction,
    fields: Record<string, string>,
    /** "all": the model's picture as it comes, whatever its shape. */
    areas: Area[] | "all",
    next: (r: MadeRecipe) => MadeRecipe,
    said: string,
    /** A second try: start again from this picture instead of the one in the editor. */
    from?: { opened: Opened; recipe: MadeRecipe },
  ) => {
    if (tool.state !== "on" || !pictureAi || cleaning || !onRebase || !areas.length) return;
    const model = tool.model;
    const asked = askForProvider(model, pictureAi.extra); // inside the click, before any await
    setCleaning(true);
    const before = history.get();
    const base = from ?? { opened, recipe: before };
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    void asked
      .then(async (granted) => {
        if (!granted) throw new Error(`the browser did not allow access to ${tool.to}`);
        const start = from ? await createImageBitmap(from.opened.file) : undefined;
        const W = start?.width ?? source.width;
        const H = start?.height ?? source.height;
        const canvas = new OffscreenCanvas(W, H);
        const g = canvas.getContext("2d", { willReadFrequently: true })!;
        if (start) {
          g.drawImage(start, 0, 0);
          start.close();
        } else await source.drawAt(g, before.startMs, { x: 0, y: 0, w: W, h: H }, W, H);
        const type = (from ? from.opened.file.type : (source as { mimeType?: string }).mimeType) === "image/jpeg" ? "image/jpeg" : "image/png";
        const sent = await canvas.convertToBlob(type === "image/jpeg" ? { type, quality: 0.92 } : { type });
        const done = await runOnPicture(pictureAi, model, action, { id: base.opened.from?.id ?? "picture", blob: sent, width: W, height: H, from: base.opened.from }, fields);
        let file: Blob;
        if (areas === "all") {
          // Same shape back at another size (models like their own): the picture keeps its size.
          const back = await createImageBitmap(done.image);
          const same = Math.abs(back.width / back.height - W / H) <= 0.02 && (back.width !== W || back.height !== H);
          if (same) {
            g.drawImage(back, 0, 0, W, H);
            file = await canvas.convertToBlob(type === "image/jpeg" ? { type, quality: 0.95 } : { type });
          } else file = done.image;
          back.close();
        } else {
        const back = await createImageBitmap(done.image);
        if (Math.abs(back.width / back.height - W / H) > 0.02) throw new Error("the model sent back a picture of another shape, so nothing was changed");
        const patch = new OffscreenCanvas(W, H);
        const pg = patch.getContext("2d", { willReadFrequently: true })!;
        pg.drawImage(back, 0, 0, W, H);
        back.close();
        const base = g.getImageData(0, 0, W, H);
        pasteAreas(base.data, pg.getImageData(0, 0, W, H).data, W, H, areas.map((a) => ({ ...a, ink: "light" as const })));
        g.putImageData(base, 0, 0);
        file = await canvas.convertToBlob(type === "image/jpeg" ? { type, quality: 0.95 } : { type });
        }
        const kept = await keepEdited(shelfStorage(), {
          file,
          source: base.opened.source,
          context: base.opened.context,
          ...(base.opened.from ? { from: base.opened.from } : {}),
          edited: {
            fromIds: base.opened.from ? [base.opened.from.id] : [],
            names: [],
            mode: "each",
            marks: [],
            action: action.id,
            fields,
            prompt: done.prompt,
            provider: model.provider,
            model: model.model,
            params: {},
            costUsd: done.costUsd,
          },
        });
        void record({ kind: "editor", action: "ai", tool: action.id.slice(0, 80), provider: model.provider, result: "done", ...(done.costUsd ? { costUsd: done.costUsd } : {}), ms: ms() });
        void record(keepEntry("ai-edit", opened, { ok: true, status: kept.status }, kept.capture));
        // Read the result on the device: asked-for words there, erased lettering gone.
        const want = wantedPhrases(fields);
        const check = action.id === ERASE_TEXT.id && areas !== "all" ? { gone: areas } : want.length ? { want } : undefined;
        const problem = check ? await readPicture(file, areas).then((lines) => letteringProblem(lines, check, areas), () => undefined) : undefined;
        const sharper = sharperModel(model, pictureAi.keyed, extraAi()?.pictures);
        const previous = opened;
        const made: Opened = { ...base.opened, file, from: kept.capture, title: base.opened.title };
        const ran: AfterAi = {
          forId: kept.capture.id,
          action,
          fields,
          areas,
          next,
          said,
          base,
          retry: sharper ?? model,
          sharper: !!sharper,
          problem,
          undo: { opened: previous, recipe: before, ...(after?.forId === previous.from?.id ? { after } : {}) },
        };
        onRebase(made, next(base.recipe), ran);
        toast(`${said} with ${model.label}, ${formatUsd(done.costUsd)}. That picture is in your library too.`, "ok", {
          label: "Undo",
          run: () => onRebase(previous, before, after?.forId === previous.from?.id ? after : undefined, { opened: made, recipe: next(base.recipe), after: ran }),
        });
      })
      .catch((e: unknown) => {
        const message = e instanceof Error ? e.message : String(e);
        void record({ kind: "editor", action: "ai", tool: action.id.slice(0, 80), provider: model.provider, result: "failed", ms: ms(), problem: cleanProblem(message) });
        toast(`Could not do it: ${message}`, "error");
      })
      .finally(() => setCleaning(false));
  };
  /** Undo past an AI run: the editor's own history starts at the AI's picture, so step back to the one before. */
  const aiUndo = onRebase && after && after.forId === opened.from?.id ? after.undo : undefined;
  const undo = () => {
    if (history.canUndo) history.undo();
    // Redo brings the AI's picture back, free: it is already in the library.
    else if (aiUndo && onRebase) onRebase(aiUndo.opened, aiUndo.recipe, aiUndo.after, { opened, recipe: history.get(), ...(after ? { after } : {}) });
  };
  const aiRedo = onRebase && redo && !history.canUndo ? redo : undefined;
  const redoStep = () => {
    if (history.canRedo) history.redo();
    else if (aiRedo && onRebase) onRebase(aiRedo.opened, aiRedo.recipe, aiRedo.after);
  };
  // ---- A second try at the last AI run: the stronger model, or the same again ----
  const [afterGone, setAfterGone] = useState(false);
  const lastRun = after && after.forId === opened.from?.id && !afterGone && !history.canUndo && (after.problem || after.sharper) ? after : undefined;
  const tryAgain = () => {
    if (!lastRun) return;
    const m = lastRun.retry;
    const tool: AiTool = { state: "on", model: m, cost: formatUsd(estimateEditUsd(m, 1)), to: pictureAiName(m.provider) };
    runOnAreas(tool, lastRun.action, lastRun.fields, lastRun.areas, lastRun.next, lastRun.said, lastRun.base);
  };
  const cleanUp = () =>
    runOnAreas(eraseTool, ERASE_TEXT, {}, history.get().erase ?? [], ({ erase: _cleaned, ...rest }) => rest, "Cleaned up");

  // ---- Ask: any change, in the user's own words --------------------------
  const askTool = onPicture(aiTool(ASK.id, pictureAi), opened.from);
  const [askOpen, setAskOpen] = useState(false);
  const ask = (prompt: string) => {
    if (!prompt.trim()) return;
    setAskOpen(false);
    // The whole picture comes back new: crop, erase and hidden parts belonged to the old one; text and stickers stay.
    const clear = captionAreas(history.get(), source);
    runOnAreas(askTool, ASK, { prompt: prompt.trim(), ...(clear.length ? { keepClear: clear.map(describeBox).join("; ") } : {}) }, "all", ({ crop: _c, cropKeys: _k, erase: _e, areas: _a, ...rest }) => rest, "Done");
  };

  // ---- AI for a hidden part: remove it, or put something else there -------
  const fixTool = onPicture(aiTool(FIX_AREA.id, pictureAi), opened.from);
  const areaAi: AreaAi | undefined =
    still && onRebase
      ? {
          tool: fixTool,
          busy: cleaning,
          onRun: (index, instead) => {
            const r = history.get();
            const a = r.areas?.[index];
            if (!a) return;
            const c = cropRect(r, source, r.startMs);
            const box = { x: (c.x + a.x * c.w) / source.width, y: (c.y + a.y * c.h) / source.height, w: (a.w * c.w) / source.width, h: (a.h * c.h) / source.height };
            const fields: Record<string, string> = { where: describeBox(box), ...(instead.trim() ? { instead: instead.trim() } : {}) };
            runOnAreas(fixTool, FIX_AREA, fields, [box], (rr) => ({ ...rr, areas: (rr.areas ?? []).filter((_, i) => i !== index) }), instead.trim() ? "Changed" : "Removed");
            setSelected(undefined);
          },
        }
      : undefined;

  // ---- translating a caption ----------------------------------------------
  const [translating, setTranslating] = useState(false);
  const way = translateWay(pictureAi);
  const translate: TextTranslate = {
    way,
    busy: translating,
    onPick: (language) => {
      if (selected?.kind !== "caption") return;
      const index = selected.index;
      const text = history.get().captions[index]?.text ?? "";
      if (!text.trim()) return;
      const asked = askForTranslate(way, pictureAi); // inside the click
      setTranslating(true);
      const t0 = performance.now();
      const said = (result: "done" | "failed", problem?: string) =>
        void record({
          kind: "editor",
          action: "ai",
          tool: "translate",
          ...(way.kind === "none" ? {} : { provider: way.kind === "browser" ? "browser" : way.via }),
          result,
          ms: Math.round(performance.now() - t0),
          ...(problem ? { problem: cleanProblem(problem) } : {}),
        });
      void asked
        .then(async (granted) => {
          if (!granted) throw new Error("the browser did not allow reaching the translator");
          const done = await translateCaption(text, language, way, pictureAi, opened.from);
          said("done");
          history.set((r) => {
            const captions = [...r.captions];
            const c = captions[index];
            if (!c || c.text !== text) return r;
            captions[index] = { ...c, text: done };
            return { ...r, captions };
          });
        })
        .catch((e: unknown) => {
          const message = e instanceof Error ? e.message : String(e);
          said("failed", message);
          toast(`Could not translate: ${message}`, "error");
        })
        .finally(() => setTranslating(false));
    },
  };

  const lift = (index: number) => {
    const f = texts[index];
    if (!f) return;
    const c = cropRect(history.get(), source, playhead);
    const cx = ((f.box.x + f.box.w / 2) * source.width - c.x) / c.w;
    const cy = ((f.box.y + f.box.h / 2) * source.height - c.y) / c.h;
    const measure = document.createElement("canvas").getContext("2d")!;
    const size = Math.min(0.5, Math.max(0.02, sizeForCapHeight(measure, f.box.h * source.height) / c.h));
    const caption: MadeCaption = {
      text: f.text,
      position: cy < 0.33 ? "top" : cy > 0.67 ? "bottom" : "middle",
      x: clampShare(cx),
      y: clampShare(cy),
      size,
      style: "meme",
      ...(f.ink === "dark" ? { color: "#111111" } : {}),
    };
    const at = history.get().captions.length;
    history.set((r) => ({ ...r, erase: [...(r.erase ?? []), { ...f.box, ink: f.ink }], captions: [...r.captions, caption] }));
    setSelected({ kind: "caption", index: at });
    setCropping(false);
  };

  // ---- editing helpers -----------------------------------------------------
  const addCaption = () => {
    const taken = new Set(recipe.captions.map((c) => c.position));
    const position: MadeCaption["position"] = !taken.has("bottom") ? "bottom" : !taken.has("top") ? "top" : "middle";
    const caption: MadeCaption = { text: "", position, size: 0.11, style: "meme" };
    history.set((r) => ({ ...r, captions: [...r.captions, caption] }));
    setSelected({ kind: "caption", index: recipe.captions.length });
    setCropping(false);
  };
  const addSticker = (emoji: string) => {
    const n = recipe.stickers.length;
    history.set((r) => ({ ...r, stickers: [...r.stickers, { emoji, x: 0.5 + ((n % 3) - 1) * 0.18, y: 0.4, size: 0.22 }] }));
    setSelected({ kind: "sticker", index: n });
    setEmojiOpen(false);
    setCropping(false);
  };
  const addArea = () => {
    const n = recipe.areas?.length ?? 0;
    const offset = (n % 3) * 0.06;
    history.set((r) => ({ ...r, areas: [...(r.areas ?? []), { x: 0.36 + offset, y: 0.32 + offset, w: 0.28, h: 0.24, effect: "blur" }] }));
    setSelected({ kind: "area", index: n });
    setEmojiOpen(false);
    setCropping(false);
  };
  const deleteSelected = () => {
    if (!selected) return;
    history.set((r) =>
      selected.kind === "caption"
        ? { ...r, captions: r.captions.filter((_, i) => i !== selected.index) }
        : selected.kind === "area"
          ? { ...r, areas: (r.areas ?? []).filter((_, i) => i !== selected.index) }
          : { ...r, stickers: r.stickers.filter((_, i) => i !== selected.index) },
    );
    setSelected(undefined);
  };
  const frameMs = 1000 / recipe.fps;
  const step = (dir: 1 | -1) => preview.seek(Math.min(source.durationMs, Math.max(0, playhead + dir * frameMs)));
  const setStart = () => history.set((r) => ({ ...r, startMs: Math.min(Math.round(playhead), r.endMs - 200) }));
  const setEnd = () => history.set((r) => ({ ...r, endMs: Math.max(Math.round(playhead), r.startMs + 200) }));
  const cyclePlays = () =>
    history.set((r) => {
      const mode = r.direction === "boomerang" ? "boomerang" : r.plays === 1 ? "once" : "loop";
      if (mode === "loop") return { ...r, direction: "boomerang", plays: 0 };
      if (mode === "boomerang" && r.format === "gif") return { ...r, direction: "forward", plays: 1 };
      return { ...r, direction: "forward", plays: 0 };
    });

  // ---- keep ----------------------------------------------------------------
  const keep = async () => {
    if (progress !== undefined) return;
    const r = history.get();
    const clean = { ...r, captions: r.captions.filter((c) => c.text.trim()) };
    preview.pause();
    setSelected(undefined);
    setCropping(false);
    const controller = new AbortController();
    renderAbort.current = controller;
    setProgress(0);
    try {
      const render = clean.format === "image" ? renderStill : clean.format === "video" ? renderVideo : renderGif;
      const result = await render(shown, clean, {
        signal: controller.signal,
        onProgress: (p) => setProgress(p.stage === "palette" ? p.done * 0.1 : p.stage === "frames" ? 0.1 + p.done * 0.8 : 0.9 + p.done * 0.1),
      });
      const kept = await keepMade(shelfStorage(), { gif: result.file, recipe: clean, source: opened.source, context: opened.context, ...(opened.from ? { from: opened.from } : {}) });
      void record({ kind: "editor", action: "made", format: clean.format, features: editorFeatures(clean, source.durationMs), result: kept.status });
      void shelfStorage()
        .getCapture(kept.id)
        .catch(() => undefined)
        .then((capture) => record(keepEntry("maker", opened, { ok: true, status: kept.status }, capture)));
      void browser.runtime.sendMessage({ type: MADE_SAVED_MESSAGE, id: kept.id } satisfies MadeSavedRequest).catch(() => undefined);
      onMade({ ...result, id: kept.id, duplicate: kept.status === "duplicate" }, clean);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        const message = e instanceof Error ? e.message : String(e);
        void record({ kind: "editor", action: "made", format: clean.format, features: editorFeatures(clean, source.durationMs), result: "failed", problem: cleanProblem(message) });
        toast(`Could not make it: ${message}`, "error");
      }
    } finally {
      setProgress(undefined);
      renderAbort.current = undefined;
    }
  };

  // ---- leaving -------------------------------------------------------------
  // Back (the arrow or Escape) is free while nothing has changed. With changes
  // not kept yet it asks first, on a toast, and closing the tab asks too.
  const changed = history.canUndo;
  // A new version of the add-on waits while a picture is half made (lib/update-wait.ts).
  useHoldUpdate(changed, "make");
  const leaving = useRef(false);
  const leaveNow = () => {
    leaving.current = true;
    location.href = back;
  };
  const leave = () => {
    if (!changed) return leaveNow();
    toast("Your changes are not kept yet.", "info", { label: "Leave without keeping", run: leaveNow });
  };
  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    if (!changed) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [changed]);

  // ---- keyboard ------------------------------------------------------------
  const undoRef = useRef(undo);
  undoRef.current = undo;
  const redoRef = useRef(redoStep);
  redoRef.current = redoStep;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redoRef.current();
        else undoRef.current();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        return redoRef.current();
      }
      if (mod || e.altKey) return;
      const timed: Record<string, () => void> = still
        ? {}
        : { " ": () => preview.toggle(), ArrowLeft: () => step(-1), ArrowRight: () => step(1), i: setStart, o: setEnd, b: cyclePlays };
      const keys: Record<string, () => void> = {
        ...timed,
        t: addCaption,
        h: addArea,
        e: () => setEmojiOpen((o) => !o),
        c: () => setCropping((c) => !c),
        Enter: () => void keep(),
        Delete: () => (cropping && keyNear(recipe, playhead) >= 0 && (recipe.cropKeys?.length ?? 0) > 1 ? removePointHere() : deleteSelected()),
        Backspace: () => (cropping && keyNear(recipe, playhead) >= 0 && (recipe.cropKeys?.length ?? 0) > 1 ? removePointHere() : deleteSelected()),
        Escape: () => {
          if (progress !== undefined) renderAbort.current?.abort();
          else if (emojiOpen) setEmojiOpen(false);
          else if (cropping) setCropping(false);
          else if (selectedRef.current !== undefined) setSelected(undefined);
          // Nothing left to close: Escape goes back, but never drops changes on its own.
          else leaveRef.current();
        },
      };
      const run = keys[e.key] ?? keys[e.key.toLowerCase()];
      if (!run) return;
      // Space and Enter on a focused button keep their own meaning.
      if ((e.key === " " || e.key === "Enter") && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const out = outputSize(recipe, source);
  const frames = frameSchedule(recipe).times.length;
  const clipSeconds = ((recipe.endMs - recipe.startMs) / recipe.speed / 1000) * (recipe.direction === "boomerang" ? 2 : 1);

  return (
    <div className={progress !== undefined ? "editor busy" : "editor"}>
      <header className="topbar">
        <a
          className="gk-btn ghost icon"
          href={back}
          aria-label="Back to the library"
          title="Back to the library (Esc)"
          onClick={(e) => {
            if (!changed) return;
            e.preventDefault();
            leave();
          }}
        >
          <Icon name="left" />
        </a>
        <div className="title">
          <b title={opened.title}>{opened.editing ? `Editing: ${opened.title ?? "GIF"}` : (opened.title ?? "Untitled")}</b>
          <small>
            {sourceLine(opened)} · {still ? "picture" : `${formatTime(source.durationMs, false)} ${source.kind === "gif" ? "GIF" : "video"}`}
          </small>
        </div>
        <button type="button" className="gk-btn ghost icon" onClick={undo} disabled={!history.canUndo && !aiUndo} aria-label="Undo" title={`Undo (${MAC ? "⌘Z" : "Ctrl+Z"})`}>
          <Icon name="undo" />
        </button>
        <button type="button" className="gk-btn ghost icon" onClick={redoStep} disabled={!history.canRedo && !aiRedo} aria-label="Redo" title={`Redo (${MAC ? "⇧⌘Z" : "Ctrl+Shift+Z"})`}>
          <Icon name="redo" />
        </button>
        <span className="est" title={`${frames} frames`}>
          <span className={estimate === undefined ? "dot wait" : estimate > 10 * 1024 * 1024 ? "dot warn" : "dot"} />
          <b>{estimate === undefined ? "…" : formatBytes(estimate)}</b>
          <span>
            {out.width}×{out.height}
          </span>
          {!still && <span>{clipSeconds.toFixed(1)} s</span>}
        </span>
        <button type="button" className="gk-btn primary keep" onClick={() => void keep()} disabled={progress !== undefined}>
          {progress !== undefined ? (
            <>
              <span className="ring" style={{ "--p": progress } as React.CSSProperties} aria-hidden="true" />
              {still ? "Keeping…" : `Making… ${Math.round(progress * 100)}%`}
            </>
          ) : (
            <>
              Keep <kbd className="gk-kbd">⏎</kbd>
            </>
          )}
        </button>
      </header>

      <div className="workspace">
        <div className="main-col">
          {lastRun && (
            <div className={lastRun.problem ? "ai-after loud" : "ai-after"} role="status">
              <Icon name="sparkle" />
              <span>{lastRun.problem ?? "Not quite right?"}</span>
              <button type="button" className={lastRun.problem ? "gk-btn small primary" : "gk-btn small"} onClick={tryAgain} disabled={cleaning} title={`Runs the same edit again on ${lastRun.retry.label}, from the picture before`}>
                {cleaning ? "Working…" : `${lastRun.sharper ? "Try sharper" : "Try again"} · ${formatUsd(estimateEditUsd(lastRun.retry, 1))}`}
              </button>
              <button type="button" className="gk-btn ghost icon small" onClick={() => setAfterGone(true)} aria-label="Dismiss">
                <Icon name="close" />
              </button>
            </div>
          )}
          <Stage
            preview={preview}
            recipe={recipe}
            source={source}
            cropping={cropping}
            selected={selected}
            playhead={playhead}
            found={foundBoxes}
            onLift={lift}
            still={still}
            textAi={textAi}
            translate={translate}
            areaAi={areaAi}
            onSelect={setSelected}
            onPreview={history.preview}
            onSet={history.set}
            onCommit={history.commit}
            onCropDone={() => setCropping(false)}
            cropBox={boxAt(recipe, playhead)}
            cropLocked={(recipe.cropKeys?.length ?? 0) > 1}
            onCropDrag={onCropDrag}
            onCropEnd={onCropEnd}
            onCropShape={onCropShape}
            cropTools={cropTools}
            outWidth={outputSize(recipe, source).width}
          />
          <div className={still ? "controls still" : "controls"}>
            {!still && (
              <>
            <button type="button" className="gk-btn icon" onClick={() => preview.toggle()} aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"}>
              <Icon name={playing ? "pause" : "play"} filled={!playing} />
            </button>
            <button type="button" className="gk-btn ghost icon" onClick={() => step(-1)} aria-label="One frame back" title="One frame back (←)">
              <Icon name="left" />
            </button>
            <button type="button" className="gk-btn ghost icon" onClick={() => step(1)} aria-label="One frame on" title="One frame on (→)">
              <Icon name="right" />
            </button>
            <span className="time">
              <b>{formatTime(playhead)}</b> / {formatTime(source.durationMs)}
            </span>
            <span className="spacer" />
            <button type="button" className="gk-btn small ghost" onClick={setStart} title="Start the clip at the playhead (I)">
              <kbd className="gk-kbd">I</kbd> start here
            </button>
            <button type="button" className="gk-btn small ghost" onClick={setEnd} title="End the clip at the playhead (O)">
              <kbd className="gk-kbd">O</kbd> end here
            </button>
            <span className="divider" />
              </>
            )}
            <button type="button" className="gk-btn small" onClick={addCaption} title="Add text (T)">
              <Icon name="text" /> Text
            </button>
            <div className="emoji-anchor">
              <button type="button" className="gk-btn small" onClick={() => setEmojiOpen((o) => !o)} aria-expanded={emojiOpen} title="Add a sticker (E)">
                <Icon name="smile" /> Sticker
              </button>
              {emojiOpen && <EmojiPicker onPick={addSticker} onClose={() => setEmojiOpen(false)} />}
            </div>
            <button type="button" className="gk-btn small" onClick={addArea} title="Hide a part: blur or pixelate (H)">
              <Icon name="eyeOff" /> Hide
            </button>
            {still && onRebase && (
              <div className="emoji-anchor">
                <button type="button" className="gk-btn small ask-btn" onClick={() => setAskOpen((o) => !o)} aria-expanded={askOpen} disabled={cleaning} title="Ask for any change, in your own words">
                  <Icon name="sparkle" /> {cleaning ? "Working…" : "Ask"}
                </button>
                {askOpen && <AskPop tool={askTool} onAsk={ask} onClose={() => setAskOpen(false)} />}
              </div>
            )}
            {foundBoxes.length > 0 && !cropping && (
              <span className="lift-hint" role="status">
                {foundBoxes.length === 1 ? "Text found on the picture" : `${foundBoxes.length} lines of text found`}: click one to change it
              </span>
            )}
          </div>
          {!still && (
          <Timeline
            durationMs={source.durationMs}
            recipe={recipe}
            playhead={playhead}
            thumbs={thumbs}
            selected={selected}
            view={view}
            onView={setView}
            onSeek={(ms) => preview.seek(ms)}
            onPreview={history.preview}
            onCommit={history.commit}
            onSelect={setSelected}
            cropKeyOn={keyOn}
            cuts={cuts.filter((c) => c.id !== opened.editing?.id).map((c) => ({ id: c.id, startMs: c.made!.recipe.startMs, endMs: c.made!.recipe.endMs }))}
          />
          )}
        </div>
        <Inspector
          recipe={recipe}
          source={source}
          estimate={estimate}
          fineOpen={fineOpen}
          onFineOpen={setFineOpen}
          onSet={history.set}
          onPreview={history.preview}
          onCommit={history.commit}
          onCrop={() => {
            setSelected(undefined);
            setCropping(true);
          }}
        >
          <Cuts cuts={cuts} current={opened.editing?.id} />
        </Inspector>
      </div>
      {progress !== undefined && (
        <div className="making" role="status" aria-live="polite">
          {still ? "Keeping your picture…" : `Making your ${recipe.format === "video" ? "video" : "GIF"}…`} <button type="button" className="link" onClick={() => renderAbort.current?.abort()}>Cancel</button>
        </div>
      )}
    </div>
  );
}

const clampShare = (v: number) => Math.min(1, Math.max(0, v));

/** How much of the smaller of two boxes (shares) the other covers. */
function overlapShare(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w <= 0 || h <= 0 ? 0 : (w * h) / Math.min(a.w * a.h, b.w * b.h);
}

/** Where the captions sit, as shares of the source picture, so a model can keep new things out of them. */
function captionAreas(recipe: MadeRecipe, source: FrameSource): Area[] {
  const c = cropRect(recipe, source, recipe.startMs);
  const shown = recipe.captions.filter((x) => x.text.trim() && (x.startMs === undefined || x.startMs <= recipe.startMs));
  if (!shown.length) return [];
  const ctx = new OffscreenCanvas(Math.max(1, Math.round(c.w)), Math.max(1, Math.round(c.h))).getContext("2d")!;
  return drawCaptions(ctx, shown, c.w, c.h).map((b) => ({ x: (c.x + b.x) / source.width, y: (c.y + b.y) / source.height, w: b.width / source.width, h: b.height / source.height }));
}

/**
 * Reads the text on a picture file. With `areas`, reads only around them, made
 * bigger: a small sign reads far better at 400 px than at its own 60.
 */
async function readPicture(file: Blob, areas: Area[] | "all"): Promise<FoundText[]> {
  const bitmap = await createImageBitmap(file);
  const pad = 0.04;
  const part =
    areas === "all"
      ? { x: 0, y: 0, w: 1, h: 1 }
      : (() => {
          const x0 = Math.max(0, Math.min(...areas.map((a) => a.x)) - pad);
          const y0 = Math.max(0, Math.min(...areas.map((a) => a.y)) - pad);
          const x1 = Math.min(1, Math.max(...areas.map((a) => a.x + a.w)) + pad);
          const y1 = Math.min(1, Math.max(...areas.map((a) => a.y + a.h)) + pad);
          return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        })();
  const sw = part.w * bitmap.width;
  const sh = part.h * bitmap.height;
  const k = Math.min(1600 / sw, Math.max(1, Math.min(4, 400 / sh)));
  const W = Math.max(1, Math.round(sw * k));
  const H = Math.max(1, Math.round(sh * k));
  const ctx = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bitmap, part.x * bitmap.width, part.y * bitmap.height, sw, sh, 0, 0, W, H);
  bitmap.close();
  const reading = findText(ctx.getImageData(0, 0, W, H)).then((lines) =>
    lines.map((l) => ({ ...l, box: { x: part.x + l.box.x * part.w, y: part.y + l.box.y * part.h, w: l.box.w * part.w, h: l.box.h * part.h } })),
  );
  // The answer waits for the reading, but never long: no reading means no warning.
  return Promise.race([reading, new Promise<FoundText[]>((_, no) => setTimeout(() => no(new Error("slow")), 8000))]);
}

/** Reads the text on one frame, at most 1600 px wide (bigger reads slower, not better). */
async function readText(source: FrameSource, ms: number, signal: AbortSignal): Promise<FoundText[]> {
  const k = Math.min(1, 1600 / source.width);
  const W = Math.round(source.width * k);
  const H = Math.round(source.height * k);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  await source.drawAt(ctx, ms, { x: 0, y: 0, w: source.width, h: source.height }, W, H);
  return findText(ctx.getImageData(0, 0, W, H), signal);
}

function sourceLine(opened: Opened): string {
  const s = opened.source;
  if (s.site === "reddit" && s.community) return `from r/${s.community}`;
  if (s.site === "import") return "from your files";
  if (s.community) return `from ${s.community}`;
  // A video's channel says more than its site: "from Blender on YouTube".
  if (s.author && s.site === "youtube") return `from ${s.author} on ${siteName(s.site)}`;
  return `from ${siteName(s.site)}`;
}

/** Ask for any change to the picture: the only tool that is AI and nothing else. */
function AskPop({ tool, onAsk, onClose }: { tool: AiTool; onAsk: (prompt: string) => void; onClose: () => void }) {
  const [prompt, setPrompt] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  return (
    <div ref={ref} className="emoji-pop ask-pop" role="dialog" aria-label="Ask for a change">
      {tool.state === "locked" ? (
        <p className="ask-locked">
          <Icon name="sparkle" /> Ask for any change in your own words, once an image model is connected.{" "}
          <a href={tool.href} target="_blank" rel="noreferrer">
            {tool.hint}
          </a>
        </p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onAsk(prompt);
          }}
        >
          <textarea
            className="gk-input"
            autoFocus
            rows={3}
            placeholder="Make it look like a 90s VHS still"
            aria-label="What should change"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onAsk(prompt);
              e.stopPropagation();
            }}
          />
          <button type="submit" className="gk-btn small primary" disabled={!prompt.trim()}>
            <Icon name="sparkle" /> Ask · about {tool.cost}
          </button>
          <Leaves to={tool.to}>this picture and what you typed, when you click. The answer comes back as a new picture; your text and stickers stay on top.{tool.marked ? MARK_STAYS : ""}</Leaves>
        </form>
      )}
    </div>
  );
}

function EmojiPicker({ onPick, onClose }: { onPick: (e: string) => void; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose]);
  return (
    <div ref={ref} className="emoji-pop" role="dialog" aria-label="Stickers">
      <div className="emoji-grid">
        {EMOJI.map((e) => (
          <button key={e} type="button" onClick={() => onPick(e)} aria-label={e}>
            {e}
          </button>
        ))}
      </div>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          const value = typed.trim();
          if (value) onPick([...value].slice(0, 4).join(""));
        }}
      >
        <input
          className="gk-input"
          autoFocus
          placeholder="Or type any emoji"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            e.stopPropagation();
          }}
          aria-label="Any emoji"
        />
      </form>
    </div>
  );
}
