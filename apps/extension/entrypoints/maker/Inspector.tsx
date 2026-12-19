import type { MadeRecipe } from "@gonnakeepthis/core";
import { canMakeVideo, narrowestCropPx, outputSize, SIZE_PRESETS, STILL_SIZES } from "@gonnakeepthis/gifmaker";
import { useId } from "react";
import { Icon } from "../../ui/icons";
import { formatBytes, LIMITS } from "./estimate";

interface Props {
  /** Shown at the bottom: what was already cut from this video. */
  children?: React.ReactNode;
  recipe: MadeRecipe;
  source: { width: number; height: number; kind: "video" | "gif" | "still" };
  estimate: number | undefined;
  fineOpen: boolean;
  onFineOpen: (open: boolean) => void;
  onSet: (change: (r: MadeRecipe) => MadeRecipe) => void;
  onPreview: (change: (r: MadeRecipe) => MadeRecipe) => void;
  onCommit: () => void;
  onCrop: () => void;
}

type PlayMode = "loop" | "boomerang" | "once";
const modeOf = (r: MadeRecipe): PlayMode => (r.direction === "boomerang" ? "boomerang" : r.plays === 1 ? "once" : "loop");
const SPEEDS = [
  { v: 0.5, label: "½×" },
  { v: 1, label: "1×" },
  { v: 1.5, label: "1½×" },
  { v: 2, label: "2×" },
];
/** The meter's full scale. */
const METER_MAX = 16 * 1024 * 1024;

function Seg<T extends string | number>({ label, value, options, onPick }: { label: string; value: T; options: Array<{ v: T; label: string; sub?: string; disabled?: boolean; title?: string }>; onPick: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.v)}
          type="button"
          role="radio"
          aria-checked={o.v === value}
          className={o.v === value ? "on" : ""}
          disabled={o.disabled}
          title={o.title}
          onClick={() => onPick(o.v)}
        >
          {o.label}
          {o.sub && <small>{o.sub}</small>}
        </button>
      ))}
    </div>
  );
}

/**
 * Three choices up front (size, how it plays, speed), the file size always
 * in view, and the rest folded under Fine-tune.
 */
export function Inspector({ children, recipe, source, estimate, fineOpen, onFineOpen, onSet, onPreview, onCommit, onCrop }: Props) {
  const fpsId = useId();
  const coloursId = useId();
  const size = outputSize(recipe, source);
  const isVideo = recipe.format === "video";
  const over = estimate !== undefined ? LIMITS.find((l) => estimate > l.bytes) : undefined;
  const fits = estimate !== undefined ? LIMITS.filter((l) => estimate <= l.bytes) : [];
  const fix = estimate !== undefined && estimate > LIMITS[0].bytes ? suggestFix(recipe, source.width) : undefined;
  const widthPreset = SIZE_PRESETS.find((p) => p.width === recipe.width)?.width ?? -1;
  const moving = (recipe.cropKeys?.length ?? 0) > 1;
  const cropLabel = !recipe.crop ? "Whole picture" : `${size.width}×${size.height}${moving ? ` · moves, ${recipe.cropKeys!.length > 12 ? "follows" : `${recipe.cropKeys!.length} points`}` : ""}`;
  const narrowest = narrowestCropPx(recipe, source);
  const soft = !!recipe.crop && narrowest < size.width * 0.8;

  if (source.kind === "still") {
    const sizes = STILL_SIZES.filter((p) => p.width < source.width).map((p) => ({ v: p.width as number, label: p.label, sub: `${p.width}`, title: `${p.width} pixels wide` }));
    const original = Math.min(source.width, 4096);
    return (
      <aside className="inspector" aria-label="Settings">
        <div className="group">
          <div className="lab">Size</div>
          <Seg
            label="Size"
            value={recipe.width}
            onPick={(w) => onSet((r) => ({ ...r, width: w }))}
            options={[...sizes, { v: original, label: "Original", sub: `${original}`, title: "As wide as the picture is" }]}
          />
        </div>
        <div className="group">
          <div className="lab">
            Crop <span>{cropLabel}</span>
          </div>
          <button type="button" className="gk-btn small" onClick={onCrop}>
            <Icon name="crop" /> Crop… <kbd className="gk-kbd">C</kbd>
          </button>
        </div>
        <div className="group meter">
          <div className="lab">
            File size <span aria-live="polite">{estimate === undefined ? "…" : `≈ ${formatBytes(estimate)}`}</span>
          </div>
          <p className="meter-note">
            {size.width}×{size.height}, kept as {"mimeType" in source && source.mimeType === "image/jpeg" ? "JPEG, like the original" : "PNG"}.
          </p>
        </div>
        {children}
      </aside>
    );
  }

  return (
    <aside className="inspector" aria-label="Settings">
      <div className="group">
        <div className="lab">Size</div>
        <Seg
          label="Size"
          value={widthPreset}
          onPick={(w) => onSet((r) => ({ ...r, width: w }))}
          options={SIZE_PRESETS.map((p) => ({
            v: p.width,
            label: p.label,
            sub: `${p.width}`,
            disabled: p.width > source.width && p.id !== "small",
            title: p.width > source.width ? `The video is only ${source.width} pixels wide` : `${p.width} pixels wide`,
          }))}
        />
      </div>

      <div className="group">
        <div className="lab">Plays</div>
        <Seg<PlayMode>
          label="How it plays"
          value={modeOf(recipe)}
          onPick={(m) =>
            onSet((r) => ({
              ...r,
              direction: m === "boomerang" ? "boomerang" : r.direction === "boomerang" ? "forward" : r.direction,
              plays: m === "once" ? 1 : 0,
            }))
          }
          options={[
            { v: "loop", label: "∞", sub: "loop" },
            { v: "boomerang", label: "⇄", sub: "boomerang" },
            { v: "once", label: "1×", sub: "once", disabled: isVideo, title: isVideo ? "Videos loop in the player" : "Plays once and stops" },
          ]}
        />
      </div>

      <div className="group">
        <div className="lab">Speed</div>
        <Seg label="Speed" value={recipe.speed} onPick={(v) => onSet((r) => ({ ...r, speed: v }))} options={SPEEDS.map((s) => ({ v: s.v, label: s.label }))} />
      </div>

      <div className="group">
        <div className="lab">Keep as</div>
        <Seg<"gif" | "video">
          label="Keep as"
          value={recipe.format === "video" ? "video" : "gif"}
          onPick={(f) => onSet((r) => ({ ...r, format: f, plays: f === "video" && r.plays === 1 ? 0 : r.plays }))}
          options={[
            { v: "gif", label: "GIF", sub: "works everywhere" },
            { v: "video", label: "Video", sub: "MP4, far smaller", disabled: !canMakeVideo(), title: canMakeVideo() ? "A muted looping video, like chat apps send GIFs" : "Your browser cannot make videos" },
          ]}
        />
      </div>

      <div className={`group meter ${over ? (estimate! > LIMITS[1].bytes ? "bad" : "warn") : ""}`}>
        <div className="lab">
          File size <span aria-live="polite">{estimate === undefined ? "…" : `≈ ${formatBytes(estimate)}`}</span>
        </div>
        <div className="meter-bar" aria-hidden="true">
          <span className="meter-fill" style={{ width: `${Math.min(100, ((estimate ?? 0) / METER_MAX) * 100)}%` }} />
          {LIMITS.slice(0, 2).map((l) => (
            <span key={l.name} className="meter-tick" style={{ left: `${(l.bytes / METER_MAX) * 100}%` }} title={`${l.name}: ${formatBytes(l.bytes)}`} />
          ))}
        </div>
        <p className="meter-note">
          {estimate === undefined
            ? "Working it out…"
            : over
              ? `Too big for ${over.name}.`
              : fits.length
                ? `Fits ${fits.map((f) => f.name).join(", ")}.`
                : ""}
          {fix && (
            <button type="button" className="link" onClick={() => onSet(fix.apply)}>
              {fix.label}
            </button>
          )}
        </p>
      </div>

      <details className="fine" open={fineOpen} onToggle={(e) => onFineOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Fine-tune</summary>
        <div className="fine-grid">
          <div className="group">
            <div className="lab">
              Crop <span>{cropLabel}</span>
            </div>
            <button type="button" className="gk-btn small" onClick={onCrop}>
              <Icon name="crop" /> Crop… <kbd className="gk-kbd">C</kbd>
            </button>
            {soft && (
              <p className="soft-note">
                Zoomed in past the video's pixels ({narrowest} where the GIF is {size.width} wide), so it will look soft. Pick a smaller size or zoom out a little.
              </p>
            )}
          </div>
          <div className="group">
            <label className="lab" htmlFor={fpsId}>
              Smoothness <span>{recipe.fps} fps</span>
            </label>
            <input
              id={fpsId}
              type="range"
              min={5}
              max={30}
              step={1}
              value={recipe.fps}
              onChange={(e) => onPreview((r) => ({ ...r, fps: Number(e.target.value) }))}
              onPointerUp={onCommit}
              onKeyUp={onCommit}
            />
          </div>
          {!isVideo && (
            <>
              <div className="group">
                <label className="lab" htmlFor={coloursId}>
                  Colours <span>{recipe.colors}</span>
                </label>
                <input
                  id={coloursId}
                  type="range"
                  min={16}
                  max={256}
                  step={16}
                  value={recipe.colors}
                  onChange={(e) => onPreview((r) => ({ ...r, colors: Number(e.target.value) }))}
                  onPointerUp={onCommit}
                  onKeyUp={onCommit}
                />
              </div>
              <label className="row">
                Smooth gradients
                <span className="gk-switch">
                  <input type="checkbox" checked={recipe.dither} onChange={(e) => onSet((r) => ({ ...r, dither: e.target.checked }))} />
                </span>
              </label>
            </>
          )}
          <label className="row">
            Play backwards
            <span className="gk-switch">
              <input
                type="checkbox"
                checked={recipe.direction === "reverse"}
                disabled={recipe.direction === "boomerang"}
                onChange={(e) => onSet((r) => ({ ...r, direction: e.target.checked ? "reverse" : "forward" }))}
              />
            </span>
          </label>
          <label className="row">
            Width in pixels
            <input
              className="gk-input px"
              type="number"
              min={64}
              max={source.width}
              value={recipe.width}
              onChange={(e) => {
                const w = Math.round(Number(e.target.value));
                if (w >= 32 && w <= 4096) onSet((r) => ({ ...r, width: w }));
              }}
            />
          </label>
        </div>
      </details>
      {children}
    </aside>
  );
}

/** The one change that most likely brings a GIF under Discord's limit. */
function suggestFix(r: MadeRecipe, sourceWidth: number): { label: string; apply: (r: MadeRecipe) => MadeRecipe } | undefined {
  if (r.format === "gif" && canMakeVideo()) return { label: "Keep as video", apply: (x) => ({ ...x, format: "video", plays: x.plays === 1 ? 0 : x.plays }) };
  const smaller = [...SIZE_PRESETS].reverse().find((p) => p.width < Math.min(r.width, sourceWidth));
  if (smaller) return { label: `Make it ${smaller.label.toLowerCase()}`, apply: (x) => ({ ...x, width: smaller.width }) };
  if (r.fps > 10) return { label: "Use 10 fps", apply: (x) => ({ ...x, fps: 10 }) };
  return undefined;
}
