import { type BuiltinAvailability, ChromeBuiltinProvider, chromeBuiltinAvailability, PROMPT_VERSION } from "@gonnakeepthis/ai";
import { type AiProvider, type EnrichmentInput, type EnrichmentResponse, EnrichmentError, type Frame } from "@gonnakeepthis/core";
import type { OwnModelReply, OwnModelRequest } from "./messages";
import { ensureOffscreen } from "./offscreen";
import { checkOwnModel, type OwnModel, OWN_MODEL_KEY } from "./own-model";
import { platform } from "./platform";

/**
 * The browser's own model, reached from the background: directly where the
 * service worker has the Prompt API, else through the offscreen document,
 * which is a page and has it whenever the browser does. Firefox has neither.
 */

const hereInWorker = () => typeof (globalThis as { LanguageModel?: unknown }).LanguageModel !== "undefined";
const offscreenApi = () => !!(globalThis as { chrome?: { offscreen?: unknown } }).chrome?.offscreen;

/** The longest one tagging call on the own model may take in the offscreen document, where no signal reaches. */
const OFFSCREEN_LIMIT_MS = 300_000;

async function ask(request: OwnModelRequest): Promise<unknown> {
  if (!(await ensureOffscreen())) return undefined;
  return browser.runtime.sendMessage(request);
}

export async function ownAvailability(): Promise<BuiltinAvailability> {
  if (hereInWorker()) return chromeBuiltinAvailability();
  if (!offscreenApi()) return "unsupported";
  const said = (await ask({ type: "gonnakeepthis/own-model", op: "availability" }).catch(() => undefined)) as BuiltinAvailability | undefined;
  return said ?? "unavailable";
}

export async function ownEnrich(input: EnrichmentInput, signal?: AbortSignal): Promise<EnrichmentResponse> {
  if (hereInWorker()) return new ChromeBuiltinProvider().enrich(input, signal);
  const reply = (await ask({ type: "gonnakeepthis/own-model", op: "enrich", input })) as OwnModelReply | undefined;
  signal?.throwIfAborted();
  if (!reply) throw new EnrichmentError("the browser on this device has no model of its own", { retryable: false });
  if (!reply.ok) throw new EnrichmentError(reply.error, { retryable: reply.retryable });
  return reply.response;
}

/** The own model as the tagging queue takes a provider. Same id and model as the one it stands for, so its tags count as read by it. */
export class OwnModelProvider implements AiProvider {
  readonly id = "chrome-builtin";
  readonly model = "gemini-nano";
  readonly promptVersion = PROMPT_VERSION;
  enrich(input: EnrichmentInput, signal?: AbortSignal): Promise<EnrichmentResponse> {
    return ownEnrich(input, signal);
  }
}

/** In the offscreen document: answers the background's requests with the page's own Prompt API. */
export async function ownModelHere(request: OwnModelRequest): Promise<BuiltinAvailability | OwnModelReply> {
  if (request.op === "availability") return chromeBuiltinAvailability();
  try {
    const response = await new ChromeBuiltinProvider().enrich(request.input, AbortSignal.timeout(OFFSCREEN_LIMIT_MS));
    return { ok: true, response };
  } catch (error) {
    const retryable = error instanceof EnrichmentError ? error.retryable : true;
    return { ok: false, error: error instanceof Error ? error.message : String(error), retryable };
  }
}

/** A plain picture with one word on it, for the check: drawn here, so nothing is fetched. */
async function checkPicture(): Promise<Frame> {
  const canvas = new OffscreenCanvas(256, 256);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "white";
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = "black";
  g.font = "bold 64px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("KEEP", 128, 128);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { mimeType: "image/png", data: btoa(bin) };
}

/** "Chrome 143": a new version is checked again. */
function browserName(): string {
  const brands = (navigator as { userAgentData?: { brands?: Array<{ brand: string; version: string }> } }).userAgentData?.brands ?? [];
  const chrome = brands.find((b) => b.brand === "Google Chrome" || b.brand === "Chromium");
  if (chrome) return `${chrome.brand} ${chrome.version}`;
  return /(Chrome|Firefox)\/(\d+)/.exec(navigator.userAgent)?.slice(1, 3).join(" ") ?? "unknown";
}

export const loadOwnModel = async (): Promise<OwnModel | undefined> =>
  (await platform().storage.get([OWN_MODEL_KEY]))[OWN_MODEL_KEY] as OwnModel | undefined;

let checking: Promise<OwnModel> | undefined;

/** Finds out, once at a time, whether this device's own model can tag; stored for every page of the add-on to read. */
export function checkOwnModelHere(options: { force?: boolean } = {}): Promise<OwnModel> {
  checking ??= checkOwnModel(
    {
      availability: ownAvailability,
      enrich: ownEnrich,
      picture: checkPicture,
      browser: browserName(),
      load: loadOwnModel,
      save: (own) => platform().storage.set({ [OWN_MODEL_KEY]: own }),
    },
    options,
  ).finally(() => (checking = undefined));
  return checking;
}
