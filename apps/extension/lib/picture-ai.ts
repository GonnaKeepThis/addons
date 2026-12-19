import {
  actionAvailability,
  EDIT_ORIGINS,
  type EditModel,
  type EditOutput,
  type AiSettings,
  type EditProviderId,
  EditError,
  engineFor,
  estimateEditUsd,
  formatUsd,
  type ImageAction,
  keyFor,
  planRuns,
  providerOrigins,
  shareLine,
  textAsker,
} from "@gonnakeepthis/ai";
import type { Capture } from "@gonnakeepthis/core";
import { door, HeldBack, NoWayError } from "./ai-core/door";
import { note } from "./ai-core/ledger";
import { aiLabel, factsOfSettings, pictureAiName, pictureProviders, taggingHere, taggingReadiness } from "./ai-features";
import { extraAi, extraAiFailed } from "./extra-ai";
import type { ExtraAiHere } from "./extras/types";
import { loadAiSettings } from "./ai-settings";
import { requestAccess } from "./permissions";
import { platform } from "./platform";


/** What picture AI the user has connected. Loaded once per page; cheap. */
export interface PictureAi {
  /** The AI settings with every key. */
  settings: AiSettings;
  keyed: EditProviderId[];
  /** The tagging model, when it can run here: it also answers small text jobs, like translating a caption. */
  words?: { to: string; origins: string[]; ask: (prompt: string) => Promise<string> } | undefined;
  /** The extras' connection, where it shows here (lib/extra-ai.ts); it runs only while `keyed` names it. */
  extra?: ExtraAiHere | undefined;
}

export async function loadPictureAi(): Promise<PictureAi> {
  const ai = await loadAiSettings();
  const here = await taggingHere(ai);
  const ready = taggingReadiness(ai, here).state === "ready";
  const ask = !ready ? undefined : ai.provider === "extra" ? here.extra?.ask : textAsker(ai);
  return {
    settings: ai,
    keyed: pictureProviders(ai, here),
    words: ask ? { to: ai.provider === "extra" ? (extraAi()?.leavesTo ?? aiLabel(ai)) : aiLabel(ai), origins: ai.provider === "extra" ? [...(here.extra?.origins ?? [])] : providerOrigins(ai), ask } : undefined,
    ...(here.extra ? { extra: here.extra } : {}),
  };
}

/**
 * What a run takes, as the tool says it: dollars on a key of the person's
 * own, the extras' connection's own words on it (ExtraAiHere.cost).
 */
export function costLine(model: EditModel, ai: PictureAi | undefined, inputs = 1): string {
  if (!model.allowance) return formatUsd(estimateEditUsd(model, inputs));
  return ai?.extra?.cost?.(model) ?? shareLine(undefined);
}

/** One AI action as the editor shows it: ready (with its model and price) or locked (with what to connect). */
export type AiTool =
  /** `marked`: the picture is marked not for AI; the tool still runs, because the click is the yes, and its line says so. */
  | { state: "on"; model: EditModel; cost: string; to: string; marked?: boolean }
  | { state: "locked"; hint: string; href: string };

/** Added to a tool's "leaves this device" line on a marked picture. */
export const MARK_STAYS = " You marked it not for AI, and it stays marked.";

/**
 * On a keep marked not for AI, the extras' connection does not run, not even
 * on a click: the mark outranks a service in between. A key of the person's
 * own still runs on the click, as before (MARK_STAYS).
 */

/** The tool as it shows on this picture. */
export const onPicture = (tool: AiTool, from: Capture | undefined): AiTool => {
  if (tool.state !== "on" || !from?.user.notForAi) return tool;
  if (tool.model.provider === "extra") return { state: "locked", hint: extraAi()?.heldBack ?? "You marked it not for AI.", href: browser.runtime.getURL("/options.html") + "#connect-ai" };
  return { ...tool, marked: true };
};

export function aiTool(actionId: string, ai: PictureAi | undefined, inputs = 1): AiTool {
  const got = ai ? actionAvailability(actionId, ai.keyed, ai.settings.pictures.prefer, extraAi()?.pictures) : ({ ok: false, hint: "" } as const);
  if (got.ok) return { state: "on", model: got.model, cost: costLine(got.model, ai, inputs), to: got.model.provider === "extra" ? (extraAi()?.leavesTo ?? pictureAiName("extra")) : pictureAiName(got.model.provider) };
  return { state: "locked", hint: got.hint || "Connect an image model in the Control Center, AI.", href: browser.runtime.getURL("/options.html") + "#connect-ai" };
}

/**
 * Asks for access to the model's provider. Call it inside the click, before
 * any await: the browser needs the user's gesture.
 */
export function askForProvider(model: EditModel, extra?: Pick<ExtraAiHere, "origins">): Promise<boolean> {
  // The extras' connection has its own address, allowed when it was set up; Firefox's OK to send page data is asked again if taken back.
  if (model.provider === "extra") return extra ? requestAccess([...extra.origins]) : Promise.resolve(true);
  const origins = model.provider === "openai" ? [] : EDIT_ORIGINS[model.provider];
  return origins.length ? requestAccess([...origins]) : Promise.resolve(true);
}

/**
 * Runs one action on one picture and gives back the first result and what it
 * cost. The call goes through the one door for AI jobs. A picture tool is
 * pressed for, beside a line saying what leaves: the press is the yes, also
 * for a keep marked not for AI on a key of the person's own (the mark stays;
 * the line under the tool says so). The extras' connection never takes a marked keep.
 */
export async function runOnPicture(
  ai: PictureAi,
  model: EditModel,
  action: ImageAction,
  picture: { id: string; blob: Blob; width: number; height: number; /** The keep the picture is, or was made from. */ from?: Capture | undefined },
  fields: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<{ image: Blob; output: EditOutput; costUsd: number; prompt: string }> {
  const theirs = model.provider === "extra" ? (ai.extra?.runs ? ai.extra.engine?.() : undefined) : undefined;
  // The extras' engine knows its own way in; every other one takes the person's key.
  const key = model.provider === "extra" ? "" : keyFor(model.provider, ai.settings);
  if (model.provider === "extra" ? !theirs : !key) throw new Error(model.provider === "extra" ? `${pictureAiName("extra")} is not on for this device now.` : `No ${pictureAiName(model.provider)} key in the Control Center, AI.`);
  const bytes = new Uint8Array(await picture.blob.arrayBuffer());
  const plan = planRuns(action, [{ id: picture.id, image: { bytes, mimeType: picture.blob.type || "image/png", width: picture.width, height: picture.height } }], fields, model);
  const planned = plan.runs[0];
  if (!planned) throw new Error(plan.problems[0] ?? "Nothing to send.");
  const here = await taggingHere(ai.settings);
  const run = door({
    facts: () => factsOfSettings(ai.settings, here),
    reads: () => ai.settings.reads,
    note: (e) => note(platform(), e).catch(() => undefined),
  });
  let output: EditOutput;
  try {
    const ran = await run<typeof planned.request, EditOutput>(
      action.id === "cut-out" ? "cut-out" : "edit-picture",
      // Only the connection whose model the person saw the price of.
      {
        [model.provider]: ({ input, signal: limit }) =>
          (theirs ?? engineFor(model.provider, () => model.falImageField ?? "image_urls")).edit(input, {
            apiKey: key ?? "",
            model: model.model,
            signal: signal ? AbortSignal.any([signal, limit]) : limit,
          }),
      },
      planned.request,
      { usd: () => estimateEditUsd(model, 1), ...(picture.from ? { keeps: [picture.from] } : {}) },
    );
    output = ran.output;
  } catch (error) {
    if (error instanceof NoWayError) throw new Error(`${pictureAiName(model.provider)} is not connected on this device.`);
    if (error instanceof HeldBack) throw new Error(extraAi()?.heldBack ?? "You marked it not for AI.");
    // A failure the extras' AI reports with a code: noted at once, so every tool says it, not only this one.
    if (model.provider === "extra" && error instanceof EditError && error.code) await extraAiFailed(error);
    throw error;
  }
  const first = output.images[0];
  if (!first) throw new Error("The model sent no picture back.");
  return {
    image: new Blob([first.bytes as BlobPart], { type: first.mimeType }),
    output,
    costUsd: output.costUsd ?? estimateEditUsd(model, 1),
    prompt: planned.request.prompt,
  };
}
