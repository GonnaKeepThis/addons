import type { MadeArea, MadeCaption, MadeRecipe, MadeSticker } from "@gonnakeepthis/core";
import { outputSize } from "@gonnakeepthis/gifmaker";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "../../ui/icons";
import { type AiTool, MARK_STAYS } from "../../lib/picture-ai";
import { LANGUAGES, type TranslateWay } from "../../lib/translate";
import { Leaves } from "../../ui/components";
import type { Drawn, Preview } from "./preview";

/** The AI row in the text toolbar: shown once text has been lifted off the picture. */
export interface TextAi {
  tool: AiTool;
  busy: boolean;
  onRun: () => void;
}

/** The AI row for a hidden part: take it away, or put something else there. */
export interface AreaAi {
  tool: AiTool;
  busy: boolean;
  onRun: (index: number, instead: string) => void;
}

/** Translating the selected caption's words. */
export interface TextTranslate {
  way: TranslateWay;
  busy: boolean;
  onPick: (language: { code: string; name: string }) => void;
}

export type Selected = { kind: "caption" | "sticker" | "area"; index: number };

/** Text found on the picture that can be lifted off it; `box`: shares of the output. */
export interface FoundBox {
  index: number;
  text: string;
  box: { x: number; y: number; w: number; h: number };
}
type Crop = NonNullable<MadeRecipe["crop"]>;

interface Props {
  preview: Preview;
  recipe: MadeRecipe;
  source: { width: number; height: number };
  cropping: boolean;
  selected: Selected | undefined;
  playhead: number;
  found?: FoundBox[];
  onLift?: (index: number) => void;
  /** A still picture: no clip, so no "whole clip / from here". */
  still?: boolean;
  textAi?: TextAi | undefined;
  translate?: TextTranslate | undefined;
  areaAi?: AreaAi | undefined;
  onSelect: (s: Selected | undefined) => void;
  onPreview: (change: (r: MadeRecipe) => MadeRecipe) => void;
  onSet: (change: (r: MadeRecipe) => MadeRecipe) => void;
  onCommit: () => void;
  onCropDone: () => void;
  /** The crop at the playhead, and whether its shape is fixed (the crop moves). */
  cropBox: Crop;
  cropLocked: boolean;
  /** Dragging the crop box: previews, then commits once at the end. */
  onCropDrag: (box: Crop, reshape?: boolean) => void;
  onCropEnd: () => void;
  /** An aspect chip: the crop's new shape. */
  onCropShape: (box: Crop | undefined) => void;
  /** Extra options in the crop bar (points, follow this). */
  cropTools?: React.ReactNode;
  /** The GIF's width, to show when the crop is zoomed past the video's pixels. */
  outWidth: number;
}

/** Spots a dragged caption snaps to, as shares of the height. */
const SNAPS: Array<[MadeCaption["position"], number]> = [
  ["top", 0.12],
  ["middle", 0.5],
  ["bottom", 0.88],
];
const ASPECTS: Array<{ id: string; label: string; ratio?: number }> = [
  { id: "free", label: "Free" },
  { id: "1:1", label: "Square", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The picture, at the GIF's real size, scaled to fit. Captions and stickers
 * are drawn into it exactly as the export draws them; the layer on top only
 * holds the hit areas, so they can be picked, dragged and edited in place.
 */
export function Stage({ preview, recipe, source, cropping, selected, playhead, found: texts = [], onLift, still = false, textAi, translate, areaAi, onSelect, onPreview, onSet, onCommit, onCropDone, cropBox, cropLocked, onCropDrag, onCropEnd, onCropShape, cropTools, outWidth }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<Drawn>({ areas: [], captions: [], stickers: [] });
  const [scale, setScale] = useState(1);
  const out = cropping
    ? { width: Math.min(source.width, 960), height: Math.round((Math.min(source.width, 960) * source.height) / source.width) }
    : outputSize(recipe, source);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.width = out.width;
    canvas.height = out.height;
    preview.onDrawn = setDrawn;
    preview.attach(ctx, out.width, out.height, cropping);
  }, [preview, out.width, out.height, cropping]);

  // The picture fills the stage (up to twice its real size), so small GIFs are not postage stamps.
  const stageRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoom({ w: el.clientWidth - 40, h: el.clientHeight - (cropping ? 136 : 40) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cropping]);
  useLayoutEffect(() => {
    if (!room.w || !room.h) return;
    setScale(Math.max(0.1, Math.min(room.w / out.width, room.h / out.height, 2)));
  }, [room.w, room.h, out.width, out.height]);

  // ---- dragging captions and stickers ------------------------------------
  const drag = useRef<{ sel: Selected; dx: number; dy: number; resize?: boolean } | undefined>(undefined);
  const local = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const grab = (sel: Selected, centre: { x: number; y: number }) => (e: React.PointerEvent) => {
    e.stopPropagation();
    onSelect(sel);
    const p = local(e);
    drag.current = { sel, dx: p.x - centre.x, dy: p.y - centre.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  // An area moves by its top-left corner, and grows from its bottom-right handle.
  const grabArea = (index: number, a: MadeArea, resize: boolean) => (e: React.PointerEvent) => {
    e.stopPropagation();
    onSelect({ kind: "area", index });
    const p = local(e);
    drag.current = resize ? { sel: { kind: "area", index }, dx: a.x, dy: a.y, resize } : { sel: { kind: "area", index }, dx: p.x - a.x, dy: p.y - a.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = local(e);
    if (d.sel.kind === "area") {
      onPreview((r) => {
        const areas = [...(r.areas ?? [])];
        const a = areas[d.sel.index];
        if (!a) return r;
        areas[d.sel.index] = d.resize
          ? { ...a, w: clamp(p.x - a.x, 0.03, 1 - a.x), h: clamp(p.y - a.y, 0.03, 1 - a.y) }
          : { ...a, x: clamp(p.x - d.dx, 0, 1 - a.w), y: clamp(p.y - d.dy, 0, 1 - a.h) };
        return { ...r, areas };
      });
    } else if (d.sel.kind === "caption") {
      const y = clamp(p.y - d.dy, 0.03, 0.97);
      const snap = SNAPS.find(([, at]) => Math.abs(at - y) < 0.045);
      onPreview((r) => {
        const captions = [...r.captions];
        const c = captions[d.sel.index];
        if (!c) return r;
        const { y: _y, x: _x, ...rest } = c;
        // Text kept where it was found moves sideways too; near the middle it snaps back to centred.
        const x = c.x === undefined ? undefined : clamp(p.x - d.dx, 0.03, 0.97);
        const side = x === undefined || Math.abs(x - 0.5) < 0.03 ? {} : { x };
        captions[d.sel.index] = snap ? { ...rest, ...side, position: snap[0] } : { ...rest, ...side, y };
        return { ...r, captions };
      });
    } else {
      onPreview((r) => {
        const stickers = [...r.stickers];
        const s = stickers[d.sel.index];
        if (!s) return r;
        stickers[d.sel.index] = { ...s, x: clamp(p.x - d.dx, 0, 1), y: clamp(p.y - d.dy, 0, 1) };
        return { ...r, stickers };
      });
    }
  };
  const up = () => {
    if (drag.current) onCommit();
    drag.current = undefined;
  };

  // Mouse wheel on a sticker resizes it.
  const wheel = (index: number) => (e: React.WheelEvent) => {
    e.preventDefault();
    onPreview((r) => {
      const stickers = [...r.stickers];
      const s = stickers[index];
      if (!s) return r;
      stickers[index] = { ...s, size: clamp(s.size * (e.deltaY < 0 ? 1.08 : 1 / 1.08), 0.04, 1) };
      return { ...r, stickers };
    });
    window.clearTimeout(wheelTimer.current);
    wheelTimer.current = window.setTimeout(onCommit, 350);
  };
  const wheelTimer = useRef<number>(undefined);

  const box = (b: { x: number; y: number; width: number; height: number }) => ({
    left: b.x * scale,
    top: b.y * scale,
    width: b.width * scale,
    height: b.height * scale,
  });
  const selCaption = selected?.kind === "caption" ? drawn.captions.find((b) => b.caption === recipe.captions[selected.index]) : undefined;
  const selSticker = selected?.kind === "sticker" ? drawn.stickers.find((b) => b.sticker === recipe.stickers[selected.index]) : undefined;
  const selAreaItem = selected?.kind === "area" ? recipe.areas?.[selected.index] : undefined;
  const selArea = selAreaItem ? { x: selAreaItem.x * out.width, y: selAreaItem.y * out.height, width: selAreaItem.w * out.width, height: selAreaItem.h * out.height } : undefined;
  // A caption with no words yet has nothing drawn: hold its place so it can be typed into.
  const blank = selected?.kind === "caption" && !selCaption ? recipe.captions[selected.index] : undefined;
  const blankBox = blank && !blank.text.trim() ? placeholderBox(blank, out.width, out.height) : undefined;
  // Each keystroke makes a new caption object, and its drawn box arrives with the next frame:
  // until then the last box holds the toolbar in place, so the text field keeps focus.
  const lastBox = useRef<{ key: string; box: NonNullable<typeof blankBox> }>(undefined);
  const selKey = selected ? `${selected.kind}${selected.index}` : "";
  const found = selCaption ?? selSticker ?? selArea ?? blankBox;
  if (found) lastBox.current = { key: selKey, box: found };
  const selBox = found ?? (lastBox.current?.key === selKey ? lastBox.current.box : undefined);

  return (
    <div ref={stageRef} className={cropping ? "stage cropping" : "stage"} onPointerDown={() => onSelect(undefined)}>
      <div ref={wrapRef} className="canvas-wrap" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <canvas ref={canvasRef} className="picture" aria-label="Preview of the GIF" style={{ width: out.width * scale, height: out.height * scale }} />
        {!cropping && (
          <div className="hits">
            {texts.map((f) => (
              <button
                key={`f${f.index}`}
                type="button"
                className="hit found"
                style={box({ x: f.box.x * out.width, y: f.box.y * out.height, width: f.box.w * out.width, height: f.box.h * out.height })}
                aria-label={`Change the text "${f.text}"`}
                title="Click to change this text"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onLift?.(f.index)}
              />
            ))}
            {(recipe.areas ?? []).map((a, index) => {
              const on = selected?.kind === "area" && selected.index === index;
              const b = { x: a.x * out.width, y: a.y * out.height, width: a.w * out.width, height: a.h * out.height };
              // Only the ones on screen now; the selected one stays grabbable.
              if (!on && !drawn.areas.some((d) => d.area === a)) return null;
              return (
                <button
                  key={`a${index}`}
                  type="button"
                  className={on ? "hit area on" : "hit area"}
                  style={box(b)}
                  aria-label={a.effect === "blur" ? "Blurred part" : "Pixelated part"}
                  onPointerDown={grabArea(index, a, false)}
                >
                  {on && <span className="area-grow" aria-hidden="true" onPointerDown={grabArea(index, a, true)} />}
                </button>
              );
            })}
            {drawn.stickers.map((b) => {
              const index = recipe.stickers.indexOf(b.sticker);
              const on = selected?.kind === "sticker" && selected.index === index;
              return (
                <button
                  key={`s${index}`}
                  type="button"
                  className={on ? "hit sticker on" : "hit sticker"}
                  style={box(b)}
                  aria-label={`Sticker ${b.sticker.emoji}`}
                  onPointerDown={grab({ kind: "sticker", index }, { x: b.sticker.x, y: b.sticker.y })}
                  onWheel={wheel(index)}
                />
              );
            })}
            {blankBox && <span className="hit caption on blank" style={box(blankBox)} />}
            {drawn.captions.map((b) => {
              const index = recipe.captions.indexOf(b.caption);
              const on = selected?.kind === "caption" && selected.index === index;
              const cy = (b.y + b.height / 2) / (canvasRef.current?.height || 1);
              return (
                <button
                  key={`c${index}`}
                  type="button"
                  className={on ? "hit caption on" : "hit caption"}
                  style={box(b)}
                  aria-label={`Text: ${b.caption.text}`}
                  onPointerDown={grab({ kind: "caption", index }, { x: b.caption.x ?? 0.5, y: cy })}
                />
              );
            })}
          </div>
        )}
        {cropping && <CropBox crop={cropBox} locked={cropLocked} source={source} outWidth={outWidth} onDrag={onCropDrag} onEnd={onCropEnd} />}
        {!cropping && selected && selBox && (
          <Toolbar
            selected={selected}
            recipe={recipe}
            playhead={playhead}
            still={still}
            textAi={textAi}
            translate={translate}
            areaAi={areaAi}
            anchor={box(selBox)}
            stageHeight={(canvasRef.current?.height ?? 0) * scale}
            onSet={onSet}
            onDelete={() => {
              onSet((r) =>
                selected.kind === "caption"
                  ? { ...r, captions: r.captions.filter((_, i) => i !== selected.index) }
                  : selected.kind === "area"
                    ? { ...r, areas: (r.areas ?? []).filter((_, i) => i !== selected.index) }
                    : { ...r, stickers: r.stickers.filter((_, i) => i !== selected.index) },
              );
              onSelect(undefined);
            }}
          />
        )}
      </div>
      {cropping && (
        <div className="crop-bar" onPointerDown={(e) => e.stopPropagation()}>
          {ASPECTS.map((a) => (
            <button
              key={a.id}
              type="button"
              className="gk-chip"
              onClick={() => {
                if (!a.ratio) return;
                const want = a.ratio / (source.width / source.height);
                const w = want <= 1 ? want : 1;
                const h = want <= 1 ? 1 : 1 / want;
                onCropShape({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
              }}
            >
              {a.label}
            </button>
          ))}
          <button type="button" className="gk-chip" onClick={() => onCropShape(undefined)} title="The whole picture, and the crop stops moving">
            Reset
          </button>
          {cropTools}
          <button type="button" className="gk-btn small primary" onClick={onCropDone}>
            <Icon name="check" /> Done
          </button>
        </div>
      )}
    </div>
  );
}

function placeholderBox(c: MadeCaption, width: number, height: number) {
  const h = c.size * height * 1.1;
  const w = width * 0.6;
  const margin = height * 0.04;
  const y = c.y !== undefined ? c.y * height - h / 2 : c.position === "top" ? margin : c.position === "middle" ? (height - h) / 2 : height - margin - h;
  return { x: (width - w) / 2, y, width: w, height: h };
}

/** The crop rectangle: drag inside to move, corners to resize. Shares of the source. */
type CropGrip = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

/**
 * The crop box: drag inside to move it, a corner to size it, an edge to move
 * that side. While the crop moves (several points) the GIF keeps one shape:
 * a corner then zooms this point, and an edge changes the shape of all of them.
 */
function CropBox({
  crop,
  locked,
  source,
  outWidth,
  onDrag,
  onEnd,
}: {
  crop: Crop;
  locked: boolean;
  source: { width: number; height: number };
  outWidth: number;
  onDrag: (box: Crop, reshape?: boolean) => void;
  onEnd: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ what: CropGrip; x: number; y: number; start: Crop } | undefined>(undefined);
  const at = (e: React.PointerEvent) => {
    const r = ref.current!.parentElement!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const begin = (what: CropGrip) => (e: React.PointerEvent) => {
    e.stopPropagation();
    const p = at(e);
    drag.current = { what, x: p.x, y: p.y, start: crop };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const minW = 32 / source.width;
  const minH = 32 / source.height;
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    const dx = p.x - d.x;
    const dy = p.y - d.y;
    const s = d.start;
    let { x, y, w, h } = s;
    const left = d.what.includes("w");
    const right = d.what.includes("e");
    const top = d.what.includes("n");
    const bottom = d.what.includes("s");
    const corner = d.what.length === 2;
    if (d.what === "move") {
      x = clamp(s.x + dx, 0, 1 - s.w);
      y = clamp(s.y + dy, 0, 1 - s.h);
    } else if (locked && corner) {
      // A corner zooms around the opposite corner, following whichever way the pointer went further.
      const ratio = s.h / s.w;
      const byX = left ? -dx : dx;
      const byY = (top ? -dy : dy) / ratio;
      const grow = Math.abs(byY) > Math.abs(byX) ? byY : byX;
      w = clamp(s.w + grow, Math.max(minW, minH / ratio), Math.min(1, 1 / ratio));
      h = w * ratio;
      x = clamp(left ? s.x + s.w - w : s.x, 0, 1 - w);
      y = clamp(top ? s.y + s.h - h : s.y, 0, 1 - h);
    } else {
      if (left) {
        x = clamp(s.x + dx, 0, s.x + s.w - minW);
        w = s.x + s.w - x;
      } else if (right) w = clamp(s.w + dx, minW, 1 - s.x);
      if (top) {
        y = clamp(s.y + dy, 0, s.y + s.h - minH);
        h = s.y + s.h - y;
      } else if (bottom) h = clamp(s.h + dy, minH, 1 - s.y);
    }
    onDrag({ x, y, w, h }, locked && !corner && d.what !== "move");
  };
  const end = () => {
    if (drag.current) onEnd();
    drag.current = undefined;
  };
  const px = Math.round(crop.w * source.width);
  const py = Math.round(crop.h * source.height);
  const soft = px < outWidth * 0.8;
  return (
    <div
      ref={ref}
      className={soft ? "crop-box soft" : "crop-box"}
      style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
      onPointerDown={begin("move")}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <span className="crop-size" title={soft ? `The video has ${px} pixels here and the GIF wants ${outWidth}: it will look soft.` : undefined}>
        {px}×{py}
        {soft ? " · soft" : ""}
      </span>
      {(["n", "s", "e", "w"] as const).map((c) => (
        <span key={c} className={`crop-edge ${c}`} onPointerDown={begin(c)} title={locked ? "Changes the shape of the whole moving crop" : undefined} />
      ))}
      {(["nw", "ne", "sw", "se"] as const).map((c) => (
        <span key={c} className={`crop-handle ${c}`} onPointerDown={begin(c)} />
      ))}
    </div>
  );
}

/** The small toolbar over the selected caption or sticker: only what applies to it. */
function Toolbar({
  selected,
  recipe,
  playhead,
  still,
  textAi,
  translate,
  areaAi,
  anchor,
  stageHeight,
  onSet,
  onDelete,
}: {
  selected: Selected;
  recipe: MadeRecipe;
  playhead: number;
  still: boolean;
  textAi: TextAi | undefined;
  translate: TextTranslate | undefined;
  areaAi: AreaAi | undefined;
  anchor: { left: number; top: number; width: number; height: number };
  stageHeight: number;
  onSet: Props["onSet"];
  onDelete: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [languagesOpen, setLanguagesOpen] = useState(false);
  useEffect(() => setLanguagesOpen(false), [selected.index, selected.kind]);
  const caption = selected.kind === "caption" ? recipe.captions[selected.index] : undefined;
  const sticker = selected.kind === "sticker" ? recipe.stickers[selected.index] : undefined;
  const area = selected.kind === "area" ? recipe.areas?.[selected.index] : undefined;
  const item = caption ?? sticker ?? area;
  // A fresh caption gets the cursor straight away.
  useEffect(() => {
    if (caption && !caption.text) inputRef.current?.focus();
  }, [selected.index, selected.kind]);
  if (!item) return null;
  const update = (patch: Partial<MadeCaption> | Partial<MadeSticker> | Partial<MadeArea>) =>
    onSet((r) => {
      if (selected.kind === "area") {
        const areas = [...(r.areas ?? [])];
        areas[selected.index] = { ...areas[selected.index]!, ...(patch as Partial<MadeArea>) };
        return { ...r, areas };
      }
      if (selected.kind === "caption") {
        const captions = [...r.captions];
        captions[selected.index] = { ...captions[selected.index]!, ...(patch as Partial<MadeCaption>) };
        return { ...r, captions };
      }
      const stickers = [...r.stickers];
      stickers[selected.index] = { ...stickers[selected.index]!, ...(patch as Partial<MadeSticker>) };
      return { ...r, stickers };
    });
  const whole = item.startMs === undefined;
  const setWhole = () =>
    onSet((r) => {
      const list = selected.kind === "caption" ? "captions" : selected.kind === "area" ? "areas" : "stickers";
      const items = [...(r[list] ?? [])] as Array<{ startMs?: number; endMs?: number }>;
      const { startMs: _s, endMs: _e, ...rest } = items[selected.index]!;
      items[selected.index] = rest;
      return { ...r, [list]: items };
    });
  // "From here": from the playhead to the end of the clip.
  const fromHere = () => {
    const s = Math.min(Math.max(playhead, recipe.startMs), recipe.endMs - 200);
    update({ startMs: Math.round(s), endMs: recipe.endMs });
  };
  // Above the item, or below it when there is no room above.
  const above = anchor.top > 64;
  const style = above ? { left: anchor.left + anchor.width / 2, bottom: stageHeight - anchor.top + 18 } : { left: anchor.left + anchor.width / 2, top: anchor.top + anchor.height + 18 };
  return (
    <div className="toolbar" style={style} onPointerDown={(e) => e.stopPropagation()} role="toolbar" aria-label={caption ? "Text" : area ? "Hidden part" : "Sticker"}>
      <div className="toolbar-row">
      {caption && (
        <>
          <input
            ref={inputRef}
            className="toolbar-text"
            value={caption.text}
            placeholder="Type here"
            aria-label="Text"
            onChange={(e) => update({ text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") (e.target as HTMLInputElement).blur();
              e.stopPropagation();
            }}
          />
          <span className="sep" />
          {(["meme", "label", "plain"] as const).map((s) => (
            <button key={s} type="button" className={caption.style === s ? "on" : ""} onClick={() => update({ style: s })}>
              {s === "meme" ? "Meme" : s === "label" ? "Label" : "Plain"}
            </button>
          ))}
          {translate && (
            <>
              <span className="sep" />
              <button
                type="button"
                className={languagesOpen ? "on" : ""}
                aria-expanded={languagesOpen}
                disabled={translate.busy || !caption.text.trim()}
                onClick={() => setLanguagesOpen((o) => !o)}
                title="Translate this text"
              >
                <Icon name="globe" /> {translate.busy ? "Translating…" : "Translate"}
              </button>
            </>
          )}
        </>
      )}
      {area ? (
        (["blur", "pixelate"] as const).map((fx) => (
          <button key={fx} type="button" className={area.effect === fx ? "on" : ""} onClick={() => update({ effect: fx })}>
            {fx === "blur" ? "Blur" : "Pixelate"}
          </button>
        ))
      ) : (
        <>
          <span className="sep" />
          <button type="button" aria-label="Smaller" title="Smaller" onClick={() => update({ size: Math.max(caption ? 0.04 : 0.05, (item as MadeSticker).size / 1.15) })}>
            A−
          </button>
          <button type="button" aria-label="Bigger" title="Bigger" onClick={() => update({ size: Math.min(caption ? 0.4 : 1, (item as MadeSticker).size * 1.15) })}>
            A+
          </button>
        </>
      )}
      {!still && (
        <>
          <span className="sep" />
          <button type="button" className={whole ? "on" : ""} onClick={setWhole} title="Show for the whole clip">
            Whole clip
          </button>
          <button type="button" className={whole ? "" : "on"} onClick={fromHere} title="Show from the playhead on; drag its bar under the filmstrip to fine-tune">
            From here
          </button>
        </>
      )}
      <span className="sep" />
      <button type="button" aria-label="Delete" title="Delete (⌫)" onClick={onDelete}>
        <Icon name="trash" />
      </button>
      </div>
      {caption && translate && languagesOpen && (
        <Languages
          translate={translate}
          onPick={(l) => {
            setLanguagesOpen(false);
            translate.onPick(l);
          }}
        />
      )}
      {caption && textAi && <TextAiRow ai={textAi} />}
      {area && areaAi && <AreaAiRow ai={areaAi} index={selected.index} />}
    </div>
  );
}

/** Remove what is in the box, or put something else there, with AI. */
function AreaAiRow({ ai, index }: { ai: AreaAi; index: number }) {
  const [instead, setInstead] = useState("");
  const { tool } = ai;
  if (tool.state === "locked")
    return (
      <div className="toolbar-ai locked">
        <Icon name="sparkle" />
        <span>
          Remove what is in the box, or put something else there, with AI. <a href={tool.href} target="_blank" rel="noreferrer">{tool.hint}</a>
        </span>
      </div>
    );
  const change = instead.trim().length > 0;
  return (
    <div className="toolbar-ai">
      <form
        className="ai-form"
        onSubmit={(e) => {
          e.preventDefault();
          ai.onRun(index, instead);
        }}
      >
        <input
          className="toolbar-text"
          value={instead}
          placeholder="What goes there? Empty: remove"
          aria-label="Put there instead"
          onChange={(e) => setInstead(e.target.value)}
          onKeyDown={(e) => e.stopPropagation()}
        />
        <button type="submit" className="ai-run" disabled={ai.busy} title={`With ${tool.model.label}`}>
          <Icon name="sparkle" /> {ai.busy ? "Working…" : `${change ? "Change" : "Remove"} with AI · about ${tool.cost}`}
        </button>
      </form>
      <Leaves to={tool.to}>this picture{change ? " and what you typed" : ""}, when you click. Only the box is taken back from it.{tool.marked ? MARK_STAYS : ""}</Leaves>
    </div>
  );
}

const LAST_LANGUAGE = "gonnakeepthis.translateTo";

/** The languages to translate into, the last one used first, and where the words go. */
function Languages({ translate, onPick }: { translate: TextTranslate; onPick: (l: { code: string; name: string }) => void }) {
  const { way } = translate;
  if (way.kind === "none")
    return (
      <div className="toolbar-ai locked">
        <Icon name="globe" />
        <span>
          Your browser has no translator of its own. <a href={way.href} target="_blank" rel="noreferrer">{way.hint}</a>
        </span>
      </div>
    );
  let last: string | null = null;
  try {
    last = localStorage.getItem(LAST_LANGUAGE);
  } catch {
    /* no storage: no memory of the last one */
  }
  const list = [...LANGUAGES].sort((a, b) => (a.code === last ? -1 : b.code === last ? 1 : 0));
  return (
    <div className="toolbar-ai languages">
      <div className="lang-list" role="menu" aria-label="Translate into">
        {list.map((l) => (
          <button
            key={l.code}
            type="button"
            role="menuitem"
            onClick={() => {
              try {
                localStorage.setItem(LAST_LANGUAGE, l.code);
              } catch {
                /* fine */
              }
              onPick(l);
            }}
          >
            {l.name}
          </button>
        ))}
      </div>
      {way.kind === "model" ? (
        <Leaves to={way.to}>these words, when you pick a language.</Leaves>
      ) : way.fallback ? (
        <Leaves to={way.fallback}>these words, only when the browser cannot translate them itself.</Leaves>
      ) : (
        <Leaves>translated by the browser itself.</Leaves>
      )}
    </div>
  );
}

/**
 * The AI help for text taken off a picture: a cleaner fill behind it than
 * the quick one done here. Ready when a model is connected; otherwise one
 * quiet line on what to connect, with the way to Settings.
 */
function TextAiRow({ ai }: { ai: TextAi }) {
  const { tool } = ai;
  if (tool.state === "locked")
    return (
      <div className="toolbar-ai locked">
        <Icon name="sparkle" />
        <span>
          A cleaner background behind lifted text, with AI. <a href={tool.href} target="_blank" rel="noreferrer">{tool.hint}</a>
        </span>
      </div>
    );
  return (
    <div className="toolbar-ai">
      <button type="button" className="ai-run" disabled={ai.busy} onClick={ai.onRun} title={`With ${tool.model.label}`}>
        <Icon name="sparkle" /> {ai.busy ? "Cleaning up…" : `Clean up behind the text · about ${tool.cost}`}
      </button>
      <Leaves to={tool.to}>this picture, when you click. Only the lifted areas are taken back from it.{tool.marked ? MARK_STAYS : ""}</Leaves>
    </div>
  );
}
