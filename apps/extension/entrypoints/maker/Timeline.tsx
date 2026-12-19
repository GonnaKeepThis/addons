import type { MadeRecipe } from "@gonnakeepthis/core";
import { MAX_CLIP_MS } from "@gonnakeepthis/gifmaker";
import { useEffect, useMemo, useRef, useState } from "react";
import { moveKey, trackedRuns } from "./crop-motion";
import type { Selected } from "./Stage";

/** Shortest clip the handles allow. */
const MIN_CLIP_MS = 200;

export const formatTime = (ms: number, precise = true) => {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(precise ? 2 : 0).padStart(precise ? 5 : 2, "0")}`;
};

interface Props {
  durationMs: number;
  recipe: MadeRecipe;
  playhead: number;
  thumbs: string[];
  selected: Selected | undefined;
  /** The strip's visible span; the editor makes thumbnails for it. */
  view: { from: number; to: number };
  onView: (v: { from: number; to: number }) => void;
  onSeek: (ms: number) => void;
  onPreview: (change: (r: MadeRecipe) => MadeRecipe) => void;
  onCommit: () => void;
  onSelect: (s: Selected | undefined) => void;
  /** GIFs already cut from this video, marked faintly so the same moment is not cut twice. */
  cuts?: Array<{ id: string; startMs: number; endMs: number }>;
  /** The point at the playhead, when the crop moves. */
  cropKeyOn?: number;
}

type Drag =
  | { what: "start" | "end" | "head" }
  | { what: "move"; grabAt: number; start: number; end: number; moved?: boolean }
  | { what: "lane"; kind: "caption" | "sticker" | "area"; index: number; edge: "start" | "end" | "move"; grabAt: number; start: number; end: number }
  | { what: "overview"; grabAt: number; from: number }
  | { what: "key"; index: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The span the strip shows: the whole video when short, else a window around the clip. */
export function viewFor(durationMs: number, startMs: number, endMs: number): { from: number; to: number } {
  if (durationMs <= 20_000) return { from: 0, to: durationMs };
  const span = clamp((endMs - startMs) * 3, 8000, Math.min(durationMs, 60_000));
  const mid = (startMs + endMs) / 2;
  const from = clamp(mid - span / 2, 0, durationMs - span);
  return { from, to: from + span };
}

/**
 * The filmstrip is the trim tool: a yellow bracket over the thumbnails with
 * a handle at each end, a playhead to scrub, and one lane per caption or
 * sticker whose bar sets when it shows. Long videos get an overview bar on
 * top to move around in.
 */
export function Timeline({ durationMs, recipe, playhead, thumbs, selected, view, onView, onSeek, onPreview, onCommit, onSelect, cuts = [], cropKeyOn = -1 }: Props) {
  const stripRef = useRef<HTMLDivElement>(null);
  const overviewRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag>();
  const span = Math.max(1, view.to - view.from);
  const pct = (ms: number) => `${((ms - view.from) / span) * 100}%`;
  const msAt = (clientX: number, el: HTMLElement | null, from = view.from, width = span) => {
    const r = el?.getBoundingClientRect();
    if (!r || !r.width) return from;
    return from + ((clientX - r.left) / r.width) * width;
  };

  const start = (e: React.PointerEvent, d: Drag) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag(d);
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.what === "overview") {
      const ms = msAt(e.clientX, overviewRef.current, 0, durationMs);
      const from = clamp(drag.from + (ms - drag.grabAt), 0, durationMs - span);
      onView({ from, to: from + span });
      return;
    }
    const ms = clamp(msAt(e.clientX, stripRef.current), 0, durationMs);
    if (drag.what === "head") return onSeek(ms);
    if (drag.what === "key") {
      onPreview((r) => moveKey(r, drag.index, ms));
      onSeek(ms);
      return;
    }
    if (drag.what === "start" || drag.what === "end") {
      onPreview((r) => {
        if (drag.what === "start") {
          const s = clamp(Math.round(ms), Math.max(0, r.endMs - MAX_CLIP_MS), r.endMs - MIN_CLIP_MS);
          return { ...r, startMs: s };
        }
        const end = clamp(Math.round(ms), r.startMs + MIN_CLIP_MS, Math.min(durationMs, r.startMs + MAX_CLIP_MS));
        return { ...r, endMs: end };
      });
      onSeek(drag.what === "start" ? Math.min(ms, recipe.endMs - MIN_CLIP_MS) : Math.max(ms, recipe.startMs + MIN_CLIP_MS) - 1);
      return;
    }
    if (drag.what === "move") {
      // A click inside the clip seeks; only a real drag moves the clip.
      if (!drag.moved && Math.abs(ms - drag.grabAt) < span * 0.006) return;
      drag.moved = true;
      const len = drag.end - drag.start;
      const s = clamp(Math.round(drag.start + (ms - drag.grabAt)), 0, durationMs - len);
      onPreview((r) => ({ ...r, startMs: s, endMs: s + len }));
      return;
    }
    // A caption, sticker or hidden area's own time window.
    const lane = drag as Extract<Drag, { what: "lane" }>;
    const list = lane.kind === "caption" ? "captions" : lane.kind === "sticker" ? "stickers" : "areas";
    onPreview((r) => {
      const items = [...(r[list] ?? [])] as Array<{ startMs?: number; endMs?: number }>;
      const item = items[lane.index];
      if (!item) return r;
      let s = lane.start;
      let en = lane.end;
      if (lane.edge === "start") s = clamp(ms, r.startMs, en - 100);
      else if (lane.edge === "end") en = clamp(ms, s + 100, r.endMs);
      else {
        const len = lane.end - lane.start;
        s = clamp(lane.start + (ms - lane.grabAt), r.startMs, r.endMs - len);
        en = s + len;
      }
      const whole = s <= r.startMs + 20 && en >= r.endMs - 20;
      const { startMs: _s, endMs: _e, ...rest } = item;
      items[lane.index] = whole ? rest : { ...rest, startMs: Math.round(s), endMs: Math.round(en) };
      return { ...r, [list]: items };
    });
  };

  const onUp = () => {
    if (drag && drag.what !== "head" && drag.what !== "overview") onCommit();
    setDrag(undefined);
  };

  // Keep the clip in view when it is moved by keys or undo.
  useEffect(() => {
    if (drag) return;
    if (recipe.startMs < view.from || recipe.endMs > view.to) onView(viewFor(durationMs, recipe.startMs, recipe.endMs));
  }, [recipe.startMs, recipe.endMs, durationMs]);

  const ticks = useMemo(() => {
    const steps = [500, 1000, 2000, 5000, 10_000, 30_000, 60_000];
    const step = steps.find((s) => span / s <= 8) ?? 60_000;
    const out: number[] = [];
    for (let t = Math.ceil(view.from / step) * step; t <= view.to; t += step) out.push(t);
    return out;
  }, [view.from, view.to, span]);

  const lanes = [
    ...recipe.stickers.map((s, index) => ({ kind: "sticker" as const, index, label: s.emoji, startMs: s.startMs, endMs: s.endMs })),
    ...recipe.captions.map((c, index) => ({ kind: "caption" as const, index, label: c.text || "Text", startMs: c.startMs, endMs: c.endMs })),
    ...(recipe.areas ?? []).map((a, index) => ({ kind: "area" as const, index, label: a.effect === "blur" ? "Blur" : "Pixelate", startMs: a.startMs, endMs: a.endMs })),
  ];
  const clipLen = recipe.endMs - recipe.startMs;

  return (
    <div className="timeline" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      {durationMs > view.to - view.from + 1 && (
        <div
          ref={overviewRef}
          className="overview"
          aria-label="Whole video"
          onPointerDown={(e) => {
            const ms = msAt(e.clientX, overviewRef.current, 0, durationMs);
            const inside = ms >= view.from && ms <= view.to;
            if (!inside) {
              const from = clamp(ms - span / 2, 0, durationMs - span);
              onView({ from, to: from + span });
              start(e, { what: "overview", grabAt: ms, from });
            } else start(e, { what: "overview", grabAt: ms, from: view.from });
          }}
        >
          {cuts.map((c) => (
            <span key={c.id} className="overview-cut" style={{ left: `${(c.startMs / durationMs) * 100}%`, width: `${Math.max(0.4, ((c.endMs - c.startMs) / durationMs) * 100)}%` }} />
          ))}
          <span className="overview-clip" style={{ left: `${(recipe.startMs / durationMs) * 100}%`, width: `${Math.max(0.5, (clipLen / durationMs) * 100)}%` }} />
          <span className="overview-view" style={{ left: `${(view.from / durationMs) * 100}%`, width: `${(span / durationMs) * 100}%` }} />
          <span className="overview-head" style={{ left: `${(playhead / durationMs) * 100}%` }} />
        </div>
      )}

      <div
        ref={stripRef}
        className="strip"
        onPointerDown={(e) => {
          onSeek(clamp(msAt(e.clientX, stripRef.current), 0, durationMs));
          start(e, { what: "head" });
        }}
      >
        <div className="film" aria-hidden="true">
          {thumbs.map((src, i) => (
            <img key={i} src={src} alt="" draggable={false} />
          ))}
        </div>
        {cuts.map((c) => (
          <span key={c.id} className="cut-mark" style={{ left: pct(c.startMs), width: `${((c.endMs - c.startMs) / span) * 100}%` }} title={`Already cut: ${formatTime(c.startMs)} to ${formatTime(c.endMs)}`} />
        ))}
        <div
          className="clip-window"
          style={{ left: pct(recipe.startMs), width: `${(clipLen / span) * 100}%` }}
          onPointerDown={(e) => {
            const at = msAt(e.clientX, stripRef.current);
            onSeek(clamp(at, 0, durationMs));
            start(e, { what: "move", grabAt: at, start: recipe.startMs, end: recipe.endMs });
          }}
          title="Click to look at that moment; drag to move the clip"
        >
          <span
            className="grip start"
            role="slider"
            aria-label="Clip start"
            aria-valuemin={0}
            aria-valuemax={durationMs}
            aria-valuenow={recipe.startMs}
            aria-valuetext={formatTime(recipe.startMs)}
            tabIndex={0}
            onPointerDown={(e) => start(e, { what: "start" })}
          />
          <span
            className="grip end"
            role="slider"
            aria-label="Clip end"
            aria-valuemin={0}
            aria-valuemax={durationMs}
            aria-valuenow={recipe.endMs}
            aria-valuetext={formatTime(recipe.endMs)}
            tabIndex={0}
            onPointerDown={(e) => start(e, { what: "end" })}
          />
          <span className="clip-len">{(clipLen / 1000).toFixed(1)} s</span>
        </div>
        <span className="playhead" style={{ left: pct(playhead) }} aria-hidden="true" />
      </div>

      {lanes.map((lane) => {
        const s = lane.startMs ?? recipe.startMs;
        const en = lane.endMs ?? recipe.endMs;
        const on = selected?.kind === lane.kind && selected.index === lane.index;
        const whole = lane.startMs === undefined;
        const grab = (edge: "start" | "end" | "move") => (e: React.PointerEvent) => {
          onSelect({ kind: lane.kind, index: lane.index });
          start(e, { what: "lane", kind: lane.kind, index: lane.index, edge, grabAt: msAt(e.clientX, stripRef.current), start: s, end: en });
        };
        return (
          <div key={`${lane.kind}-${lane.index}`} className="lane">
            <span className="lane-clip" style={{ left: pct(recipe.startMs), width: `${(clipLen / span) * 100}%` }} />
            <span
              className={`lane-bar ${lane.kind}${on ? " on" : ""}${whole ? " whole" : ""}`}
              style={{ left: pct(s), width: `${((en - s) / span) * 100}%` }}
              onPointerDown={grab("move")}
              title={whole ? "Shows for the whole clip. Drag an end to show it for part of the clip." : `${formatTime(s)} to ${formatTime(en)}`}
            >
              <span className="lane-edge start" onPointerDown={grab("start")} />
              <span className="lane-label">{lane.label}</span>
              <span className="lane-edge end" onPointerDown={grab("end")} />
            </span>
          </div>
        );
      })}

      {(recipe.cropKeys?.length ?? 0) > 1 && (
        <div className="lane crop-lane" aria-label="Crop points">
          <span className="lane-name">Crop</span>
          {trackedRuns(recipe.cropKeys!).map((run) => (
            <span key={run.from} className="crop-track" style={{ left: pct(run.from), width: `${((run.to - run.from) / span) * 100}%` }} />
          ))}
          {recipe.cropKeys!.map((k, i) => {
            const next = recipe.cropKeys![i + 1];
            return next && !k.tracked && !next.tracked ? (
              <span key={`seg${k.atMs}`} className={next.ease === "cut" ? "crop-seg cut" : "crop-seg"} style={{ left: pct(k.atMs), width: `${((next.atMs - k.atMs) / span) * 100}%` }} />
            ) : null;
          })}
          {recipe.cropKeys!.map((k, i) =>
            k.tracked ? null : (
              <span
                key={`k${i}`}
                role="button"
                tabIndex={-1}
                className={`crop-key${i === cropKeyOn ? " on" : ""}${recipe.cropKeys![i - 1]?.tracked || recipe.cropKeys![i + 1]?.tracked ? " fix" : ""}${k.ease === "cut" ? " cut" : ""}`}
                style={{ left: pct(k.atMs) }}
                title={`Crop point at ${formatTime(k.atMs)}${k.ease === "cut" ? " (cut)" : ""}. Drag to change when; Delete removes it.`}
                onPointerDown={(e) => {
                  onSeek(k.atMs);
                  start(e, { what: "key", index: i });
                }}
              />
            ),
          )}
        </div>
      )}

      <div className="ticks" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ left: pct(t) }}>
            {formatTime(t, false)}
          </span>
        ))}
      </div>
    </div>
  );
}
