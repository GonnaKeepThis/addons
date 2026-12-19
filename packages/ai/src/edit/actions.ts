/**
 * AI image actions: what the user asks for ("change the caption"), kept
 * apart from how one model wants it asked. An action names its inputs and
 * the words the user types; each model family turns those into the prompt
 * that model follows best. The user never writes a model-specific prompt
 * unless they want to.
 */

import { PICTURE_VARIABLES } from "./primitives";

/** How a model wants edit prompts phrased. Every catalogue model has one. */
export type PromptFamily = "gemini" | "kontext" | "qwen" | "gpt-image" | "seedream" | "generic";

/** A word the user types into an action, e.g. the new caption. */
export interface ActionField {
  key: string;
  label: string;
  /** Shown greyed in the empty box. */
  placeholder?: string;
  /** Several lines (a prompt) rather than one (a caption). */
  multiline?: boolean;
  required?: boolean;
  /** One of a few values instead of free text. */
  choices?: readonly string[];
}

export interface ActionInputs {
  /** Fewest pictures the action needs. */
  min: number;
  /** Most pictures it takes. The model's own limit can be lower. */
  max: number;
}

/**
 * How an action uses a selection. "each": runs once per picture, one result
 * each (upscale, remove the text). "together": all pictures go into one
 * call and one result comes out (combine, a prompt that names @1 and @2).
 */
export type ActionMode = "each" | "together";

export interface ImageAction {
  id: string;
  label: string;
  /** One line for the menu: what comes out. */
  hint: string;
  mode: ActionMode;
  /** For "together": pictures per call. For "each": pictures selectable at once. */
  inputs: ActionInputs;
  fields: readonly ActionField[];
  /**
   * The prompt for a model family, before references are resolved: it may
   * hold @1, @boss, @1.A and {{caption}} (see primitives.ts). `pictures` is
   * how many go into this one call.
   */
  prompt(fields: Record<string, string>, family: PromptFamily, pictures: number): string;
  /** Needs no prompt at all (upscale, background removal). */
  promptless?: boolean;
  /** The user may flip the mode when several pictures are picked (one result from all, or one each). */
  switchable?: boolean;
  /** Asks for a picture with see-through background; only some models can. */
  wantsTransparency?: boolean;
  /** Output shape asked from the model, from a field (extend). */
  aspectField?: string;
}

const KEEP = "Keep everything else exactly as it is: the same people, faces, expressions, pose, framing, colours, lighting and picture quality.";

const quote = (s: string) => `"${s.replace(/"/g, "'").trim()}"`;

/** The meme-caption look, described for models that have never heard of Impact. */
const MEME_LETTERING = "the same lettering style, size, colour and outline as the original text";

export const CHANGE_CAPTION: ImageAction = {
  mode: "each",
  id: "change-caption",
  label: "Change the caption",
  hint: "Same picture, your words",
  inputs: { min: 1, max: 50 },
  fields: [
    { key: "text", label: "New caption", placeholder: "When the build passes on the first try", required: true },
    { key: "oldText", label: "Caption now", placeholder: "Leave empty and the model finds it" },
  ],
  prompt(f, family) {
    const text = quote(f.text ?? "");
    // {{caption}} is the picture's own text from tagging, filled per picture.
    const old = f.oldText?.trim() ? quote(f.oldText) : undefined;
    switch (family) {
      case "kontext":
      case "qwen":
        // Both edit text best when told the exact old and new words.
        return old
          ? `Replace the text ${old} with ${text}, keeping ${MEME_LETTERING}. ${KEEP}`
          : `Replace the caption text in the image with ${text}, keeping ${MEME_LETTERING}. ${KEEP}`;
      default:
        return (
          `Using the provided image, change the caption${old ? ` that reads ${old}` : ""} so it reads exactly ${text}. ` +
          `Spell it exactly like that, keep ${MEME_LETTERING}, in the same place. ${KEEP}`
        );
    }
  },
};

export const ERASE_TEXT: ImageAction = {
  mode: "each",
  id: "erase-text",
  label: "Remove the text",
  hint: "A blank template, ready for new words",
  inputs: { min: 1, max: 50 },
  fields: [],
  prompt(_f, family) {
    if (family === "kontext" || family === "qwen") return `Remove all text and captions from the image and fill in the background behind them naturally. ${KEEP}`;
    return `Using the provided image, remove every caption, watermark and piece of overlaid text, and fill what was behind it so it looks untouched. Add nothing new. ${KEEP}`;
  },
};

/**
 * Takes away, or replaces, what is inside one part of the picture. The
 * editor passes the part in words (`where`) and pastes back only that part.
 */
export const FIX_AREA: ImageAction = {
  mode: "each",
  id: "fix-area",
  label: "Remove or change a part",
  hint: "Whatever is in the box: gone, or swapped for what you say",
  inputs: { min: 1, max: 1 },
  fields: [
    { key: "where", label: "Where", placeholder: "the area from 30% to 60% across and 20% to 50% down", required: true },
    { key: "instead", label: "Put there instead", placeholder: "Empty: just remove it" },
  ],
  prompt(f, family) {
    const where = f.where?.trim() || "the marked area";
    const instead = f.instead?.trim();
    const change = instead ? `Replace what is in ${where} with ${instead}, matching the picture's light, angle and style.` : `Remove whatever is in ${where} and fill it with what would naturally be behind it.`;
    if (family === "kontext" || family === "qwen") return `${change} Change nothing outside that area.`;
    return `Using the provided image: ${change} Change nothing outside that area. ${KEEP}`;
  },
};

export const CUT_OUT: ImageAction = {
  mode: "each",
  id: "cut-out",
  label: "Cut out",
  hint: "The subject on a see-through background",
  inputs: { min: 1, max: 50 },
  promptless: true,
  fields: [{ key: "subject", label: "What to keep", placeholder: "The cat (empty: the main subject)" }],
  wantsTransparency: true,
  prompt(f) {
    const what = f.subject?.trim() || "the main subject";
    return `Cut out ${what} and place it on a fully transparent background. Keep its edges clean and its look unchanged. Remove everything else, including any text.`;
  },
};

export const EXTEND: ImageAction = {
  mode: "each",
  id: "extend",
  label: "Extend",
  hint: "More picture around the edges",
  inputs: { min: 1, max: 50 },
  fields: [{ key: "aspect", label: "New shape", choices: ["16:9", "1:1", "9:16", "4:3", "3:4"], required: true }],
  aspectField: "aspect",
  prompt(f) {
    return `Extend the picture outward to a ${f.aspect ?? "16:9"} frame, continuing the scene naturally beyond the current edges. Do not change, move or crop anything already in the picture. Add no text.`;
  },
};

export const COMBINE: ImageAction = {
  mode: "together",
  id: "combine",
  label: "Combine",
  hint: "Put something from one picture into another",
  inputs: { min: 2, max: 4 },
  fields: [
    {
      key: "prompt",
      label: "What should happen",
      placeholder: "Put the face from the second picture on the man in the first",
      multiline: true,
      required: true,
    },
  ],
  prompt(f, _family, pictures) {
    const names = ["first", "second", "third", "fourth"].slice(0, pictures).join(", ");
    return `You get ${pictures} pictures (${names}, in that order). ${f.prompt?.trim() ?? ""} The first picture is the base: ${KEEP}`;
  },
};

export const ASK: ImageAction = {
  mode: "together",
  switchable: true,
  id: "ask",
  label: "Ask for anything",
  hint: "Your own words, one or more pictures",
  inputs: { min: 1, max: 8 },
  fields: [{ key: "prompt", label: "What should change", placeholder: "Put @2's sunglasses on the cat in @1", multiline: true, required: true }],
  prompt(f, _family, pictures) {
    const lead = pictures > 1 ? `You get ${pictures} pictures, in order. ` : "Using the provided image: ";
    // Captions are laid over the answer afterwards: anything new under them would be hidden.
    const clear = f.keepClear?.trim() ? ` Text will be laid over ${f.keepClear.trim()}, so put nothing new there.` : "";
    return `${lead}${f.prompt?.trim() ?? ""}${clear}`;
  },
};

export const UPSCALE: ImageAction = {
  id: "upscale",
  mode: "each",
  label: "Sharpen and enlarge",
  hint: "Twice the size, crisp edges",
  inputs: { min: 1, max: 50 },
  fields: [],
  promptless: true,
  prompt: () => "",
};

export const TRANSLATE: ImageAction = {
  id: "translate",
  mode: "each",
  label: "Translate the caption",
  hint: "Same picture, caption in another language",
  inputs: { min: 1, max: 50 },
  fields: [{ key: "language", label: "Into", placeholder: "German", required: true }],
  prompt(f, family) {
    const lang = f.language?.trim() || "English";
    if (family === "kontext" || family === "qwen") return `Translate all text in the image into ${lang}, keeping ${MEME_LETTERING}. ${KEEP}`;
    return `Using the provided image, translate every caption into natural, idiomatic ${lang} that keeps the joke, and write it in place of the original with ${MEME_LETTERING}. ${KEEP}`;
  },
};

export const RESTYLE: ImageAction = {
  id: "restyle",
  mode: "each",
  label: "Restyle",
  hint: "One look across all of them, e.g. a sticker pack",
  inputs: { min: 1, max: 50 },
  fields: [{ key: "style", label: "Style", placeholder: "Die-cut sticker with a white border", required: true }],
  prompt(f) {
    return `Redraw this picture as ${f.style?.trim() ?? ""}. Keep the same subject, expression, pose and any text, spelled the same.`;
  },
};

export const BUILTIN_ACTIONS: readonly ImageAction[] = [CHANGE_CAPTION, ERASE_TEXT, FIX_AREA, TRANSLATE, UPSCALE, CUT_OUT, EXTEND, RESTYLE, COMBINE, ASK];

/**
 * A user's own reusable action: a prompt with {{blanks}} the user fills in
 * each time, and optionally a pinned model and parameters. Saved from "Ask
 * for anything" or by duplicating a built-in one.
 */
export interface SavedAction {
  id: string;
  label: string;
  mode: ActionMode;
  /** Prompt with {{name}} blanks, e.g. "Make {{who}} look like a Renaissance painting". */
  template: string;
  inputs: ActionInputs;
  /** Pin a model; absent: the default model for actions. */
  engine?: { provider: string; model: string };
  params?: Record<string, string | number | boolean>;
}

/** The {{blanks}} in a template, in order of first use. */
export function templateBlanks(template: string): string[] {
  const seen = new Set<string>();
  for (const m of template.matchAll(/\{\{\s*([a-zA-Z][\w-]{0,30})\s*\}\}/g)) if (!PICTURE_VARIABLES.includes(m[1]!)) seen.add(m[1]!);
  return [...seen];
}

/** Fills the user's blanks; the pictures' own variables stay for resolvePrompt. */
export function fillTemplate(template: string, fields: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z][\w-]{0,30})\s*\}\}/g, (m, k: string) => (PICTURE_VARIABLES.includes(k) ? m : (fields[k] ?? "").trim()));
}

/** A saved action as an ImageAction, so both run the same way. */
export function savedToAction(saved: SavedAction): ImageAction {
  return {
    id: `custom:${saved.id}`,
    label: saved.label,
    hint: "Your action",
    mode: saved.mode,
    inputs: saved.inputs,
    fields: templateBlanks(saved.template).map((key) => ({ key, label: key, required: true })),
    prompt: (fields) => fillTemplate(saved.template, fields),
  };
}

export function findAction(id: string, saved: readonly SavedAction[] = []): ImageAction | undefined {
  if (id.startsWith("custom:")) {
    const s = saved.find((a) => `custom:${a.id}` === id);
    return s ? savedToAction(s) : undefined;
  }
  return BUILTIN_ACTIONS.find((a) => a.id === id);
}

/** Why the action cannot run yet, in the user's words; undefined when it can. */
export function missingFor(action: ImageAction, fields: Record<string, string>, pictures: number, modelMax = Infinity): string | undefined {
  if (pictures < action.inputs.min) return action.inputs.min === 1 ? "Pick a picture first." : `Pick at least ${action.inputs.min} pictures.`;
  // "each" sends one picture per call, so the model's limit does not apply.
  const max = action.mode === "each" ? action.inputs.max : Math.min(action.inputs.max, modelMax);
  if (pictures > max) return max === 1 ? "This takes one picture." : `This takes up to ${max} pictures.`;
  const empty = action.fields.find((f) => f.required && !fields[f.key]?.trim());
  return empty ? `Fill in "${empty.label}".` : undefined;
}
