/**
 * The building blocks every AI action is made of. Screens are built on
 * these and nothing else:
 *
 *   Selection  an ordered list of pictures. Each has a number (its place)
 *              and may have a name the user gives it ("boss").
 *   Mark       an area on one picture, lettered A, B... ("the face").
 *   Action     what should happen, run "each" (one call per picture) or
 *              "together" (one call with every picture).
 *   Prompt     words with references: @1 / @boss for a picture, @1.A for
 *              an area, {{caption}} {{tags}} {{title}} {{name}} for what a
 *              picture already knows, {{blank}} for a word asked each run.
 *   Run        one call to a provider: pictures + resolved prompt + model.
 *   Result     a picture that is not kept until the user keeps it; kept,
 *              it remembers its sources, marks and the action (lineage).
 *
 * A result can be selected and run again, so actions chain in a straight
 * line. There is deliberately no graph.
 */
import type { ActionMode, ImageAction, PromptFamily } from "./actions";
import type { EditModel } from "./models";
import type { EditImage, EditRequest } from "./types";

/** An area as shares of the picture's width and height, top-left origin. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Mark {
  /** "A", "B"... per picture. */
  letter: string;
  box: Box;
}

/** One picture in the selection, with what the library already knows about it. */
export interface Picture {
  /** Library item id. */
  id: string;
  image: EditImage;
  /** The user's name for it in this selection ("boss"); letters, digits, - and _. */
  name?: string;
  /** Text read from the picture by tagging (ai.imageText), or the GIF title. */
  caption?: string;
  tags?: readonly string[];
  /** Post title or file name. */
  title?: string;
  marks?: readonly Mark[];
}

/** Variables every picture fills by itself, usable in any prompt. */
export const PICTURE_VARIABLES: readonly string[] = ["caption", "tags", "title", "name"];

/** "Picture 2 (boss)": how a picture is introduced to the model. */
export function pictureLabel(index: number, p: Pick<Picture, "name">): string {
  return `Picture ${index + 1}${p.name ? ` (${p.name})` : ""}`;
}

export function isValidName(name: string): boolean {
  return /^[a-zA-Z][\w-]{0,23}$/.test(name) && !/^\d/.test(name);
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

/** An area in words, for models that take no mask. */
export function describeBox(b: Box): string {
  return `the area from ${pct(b.x)} to ${pct(b.x + b.w)} across and ${pct(b.y)} to ${pct(b.y + b.h)} down`;
}

function variableOf(p: Picture, key: string): string {
  switch (key) {
    case "caption":
      return p.caption?.trim() ?? "";
    case "tags":
      return (p.tags ?? []).join(", ");
    case "title":
      return p.title?.trim() ?? "";
    case "name":
      return p.name ?? "";
    default:
      return "";
  }
}

export interface Resolved {
  prompt: string;
  /** References that point at nothing, in the user's words. Run stays disabled while any exist. */
  problems: string[];
  /** Pictures the prompt refers to, by index. */
  referenced: number[];
  /** Marks referred to, as [picture index, letter]. */
  marks: Array<[number, string]>;
}

/**
 * Resolves references in a prompt against the pictures of one call.
 * `current` is the picture an "each" run is for: bare {{caption}} means its
 * caption. In a "together" run a bare {{caption}} is ambiguous with more
 * than one picture and is reported; {{2.caption}} or {{boss.caption}} works
 * in both modes.
 */
export function resolvePrompt(text: string, pictures: readonly Picture[], current?: number): Resolved {
  const problems: string[] = [];
  const referenced = new Set<number>();
  const marks: Array<[number, string]> = [];
  const find = (ref: string): number | undefined => {
    if (/^\d+$/.test(ref)) {
      const i = Number(ref) - 1;
      return i >= 0 && i < pictures.length ? i : undefined;
    }
    const i = pictures.findIndex((p) => p.name?.toLowerCase() === ref.toLowerCase());
    return i >= 0 ? i : undefined;
  };

  // References first, so a caption that itself holds "@someone" is never read as one.
  // @1.A, @boss.B, @1, @boss. Not inside e-mail addresses: needs a non-word before @.
  let out = text.replace(/(^|[^\w@])@([a-zA-Z0-9][\w-]*?)(?:\.([A-Z]))?(?=$|[^\w-])/g, (m, pre: string, ref: string, letter: string | undefined) => {
    const i = find(ref);
    if (i === undefined) {
      problems.push(`There is no picture "@${ref}".`);
      return m;
    }
    referenced.add(i);
    const label = `picture ${i + 1}`;
    if (!letter) return `${pre}${label}`;
    const mark = pictures[i]!.marks?.find((k) => k.letter === letter);
    if (!mark) {
      problems.push(`${pictureLabel(i, pictures[i]!)} has no area ${letter}.`);
      return m;
    }
    marks.push([i, letter]);
    return `${pre}${describeBox(mark.box)} of ${label}`;
  });

  // {{2.caption}}, {{boss.tags}}, {{caption}}
  out = out.replace(/\{\{\s*(?:([a-zA-Z0-9][\w-]*)\.)?([a-z]+)\s*\}\}/g, (m, ref: string | undefined, key: string) => {
    if (!PICTURE_VARIABLES.includes(key)) return m;
    let i: number | undefined;
    if (ref) i = find(ref);
    else if (current !== undefined) i = current;
    else if (pictures.length === 1) i = 0;
    if (i === undefined) {
      problems.push(ref ? `There is no picture "${ref}".` : `Say whose ${key}: {{1.${key}}} or {{2.${key}}}.`);
      return m;
    }
    referenced.add(i);
    const v = variableOf(pictures[i]!, key);
    if (!v) problems.push(`${pictureLabel(i, pictures[i]!)} has no ${key} yet.`);
    return v;
  });

  return { prompt: out.trim(), problems, referenced: [...referenced].sort((a, b) => a - b), marks };
}

/**
 * How an area reaches a model:
 *  "mask"       a black-and-white picture of the area, for models that take one;
 *  "crop-paste" only the area (with a margin) is sent, and the result is pasted
 *               back, so nothing outside can change: the safest for local edits;
 *  "outline"    a copy with the area outlined is sent with "inside the outline";
 *  "words"      the area described in the prompt (always works, least exact).
 * The host does the drawing; this only decides.
 */
export type AreaStrategy = "mask" | "crop-paste" | "outline" | "words";

export function areaStrategy(model: Pick<EditModel, "mask" | "maxInputs">, mode: ActionMode, marksUsed: number): AreaStrategy {
  if (marksUsed === 0) return "words";
  if (model.mask && marksUsed === 1) return "mask";
  // One area on one picture, editing in place: edit only that part.
  if (mode === "each" && marksUsed === 1) return "crop-paste";
  return "outline";
}

/** One provider call, ready for the host to send. */
export interface PlannedRun {
  /** Library ids of the pictures in this call, in order. */
  fromIds: string[];
  request: EditRequest;
  /** Areas referred to: [index in this call, letter]. */
  marks: Array<[number, string]>;
  area: AreaStrategy;
}

export interface Plan {
  runs: PlannedRun[];
  problems: string[];
}

/**
 * Turns an action, a selection and the user's words into provider calls.
 * "each": one call per picture, its variables filled from that picture.
 * "together": one call with all pictures, labelled in order.
 */
export function planRuns(
  action: ImageAction,
  pictures: readonly Picture[],
  fields: Record<string, string>,
  model: Pick<EditModel, "family" | "mask" | "maxInputs">,
  opts: { mode?: ActionMode; aspectRatio?: string; params?: EditRequest["params"]; count?: number } = {},
): Plan {
  const mode = action.switchable && opts.mode ? opts.mode : action.mode;
  const aspect = opts.aspectRatio ?? (action.aspectField ? fields[action.aspectField] : undefined);
  const family: PromptFamily = model.family;
  const base = (request: Omit<EditRequest, "aspectRatio" | "params" | "count">): EditRequest => ({
    ...request,
    ...(aspect ? { aspectRatio: aspect } : {}),
    ...(opts.params ? { params: opts.params } : {}),
    ...(opts.count ? { count: opts.count } : {}),
  });

  if (mode === "each") {
    const problems = new Set<string>();
    const runs = pictures.map((p, i): PlannedRun => {
      const r = action.promptless ? { prompt: "", problems: [], referenced: [], marks: [] } : resolvePrompt(action.prompt(fields, family, 1), [p], 0);
      r.problems.forEach((x) => problems.add(pictures.length > 1 ? `${pictureLabel(i, p)}: ${x}` : x));
      return {
        fromIds: [p.id],
        request: base({ prompt: r.prompt, images: [p.image] }),
        marks: r.marks,
        area: areaStrategy(model, "each", r.marks.length),
      };
    });
    return { runs, problems: [...problems] };
  }

  if (pictures.length > model.maxInputs) return { runs: [], problems: [`This model takes up to ${model.maxInputs} pictures at once.`] };
  const r = resolvePrompt(action.prompt(fields, family, pictures.length), pictures);
  const images = pictures.map((p, i) => (pictures.length > 1 ? { ...p.image, label: pictureLabel(i, p) } : p.image));
  return {
    runs: [{ fromIds: pictures.map((p) => p.id), request: base({ prompt: r.prompt, images }), marks: r.marks, area: areaStrategy(model, "together", r.marks.length) }],
    problems: r.problems,
  };
}
