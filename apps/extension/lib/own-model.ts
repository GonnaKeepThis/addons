import type { AiSettings, BuiltinAvailability } from "@gonnakeepthis/ai";
import type { EnrichmentInput, EnrichmentResponse, Frame } from "@gonnakeepthis/core";

/**
 * The browser's own model (Chrome's Gemini Nano, the Prompt API) as the
 * tagger nobody has to set up. With no connection chosen for tagging, a
 * device whose browser already has the model, and where the model passed a
 * check, tags what is kept, on the device. Nothing leaves and nothing is
 * billed.
 *
 * Never a download by itself: a model Chrome has not fetched yet
 * ("downloadable") is several gigabytes, so the person is asked one time on
 * this device, with the size, and Chrome fetches it on their click
 * (ui/OwnModelOffer.tsx). A device that cannot run it ("unavailable") is
 * never asked. Chrome may also fetch it for its own features, and the next
 * check finds it.
 *
 * What a device has is found on that device and kept there (rule 3 of the
 * AI design: choices travel, abilities don't). The person's one choice,
 * `AiSettings.ownModel`, travels.
 */

/** Where this device keeps what it found out about its own model. */
export const OWN_MODEL_KEY = "gonnakeepthis:own-model";

export interface OwnModel {
  /**
   * ready: the model is here and answered the check;
   * absent: the browser has the API but not the model now (not downloaded, or this computer cannot run it);
   * failed: the model is here but did not answer the check;
   * unsupported: the browser has no own model at all (Firefox, older Chrome).
   */
  state: "ready" | "absent" | "failed" | "unsupported";
  /** What the browser said, for "absent". */
  availability?: BuiltinAvailability;
  /** Why the check failed. */
  why?: string;
  /** The browser version the check ran on: a new version is checked again. */
  browser?: string;
  /** When it was found out. */
  at: string;
}

export const ownReady = (own: OwnModel | undefined): boolean => own?.state === "ready";

/**
 * The settings as they work on this device: with no connection chosen and
 * the own model ready and wanted, the own model tags, and reads each new
 * keep by itself (it costs nothing). Never stored: a page that saves takes
 * the stored record, not this.
 */
export function withOwnModel(s: AiSettings, own: OwnModel | undefined): AiSettings {
  if (s.provider !== "off" || !s.ownModel || !ownReady(own)) return s;
  return { ...s, provider: "chrome-builtin" };
}

/** Whether these settings tag with the own model because nothing else was chosen (rather than by an old explicit pick). */
export const byDefault = (stored: AiSettings, own: OwnModel | undefined): boolean => withOwnModel(stored, own) !== stored;

/** How often a device without the model looks again (Chrome may have fetched it for something else meanwhile). */
export const LOOK_AGAIN_MS = 6 * 60 * 60_000;
/** A model that failed its check is tried again after this long, or with a new browser version. */
export const RETRY_FAILED_MS = 24 * 60 * 60_000;
/** The check is one picture; a model that takes longer than this is not one to tag a library with. */
export const CHECK_LIMIT_MS = 90_000;

export interface CheckDeps {
  /** What the browser says about its model, for pictures and English text. */
  availability(): Promise<BuiltinAvailability>;
  /** One tagging call on the own model. */
  enrich(input: EnrichmentInput, signal: AbortSignal): Promise<EnrichmentResponse>;
  /** The picture the check shows the model. */
  picture(): Promise<Frame>;
  /** The browser and its version. */
  browser: string;
  load(): Promise<OwnModel | undefined>;
  save(own: OwnModel): Promise<void>;
  now?: () => Date;
}

/** Whether what is stored still answers for this device now. */
export function fresh(own: OwnModel | undefined, browser: string, now: Date): boolean {
  if (!own) return false;
  const age = now.getTime() - Date.parse(own.at);
  if (own.state === "unsupported") return own.browser === browser;
  if (own.state === "ready") return own.browser === browser;
  if (own.state === "failed") return own.browser === browser && age < RETRY_FAILED_MS;
  return age < LOOK_AGAIN_MS;
}

/** The check's input: one plain picture with a word on it, no thread. */
export const checkInput = (frame: Frame): EnrichmentInput => ({
  frames: [frame],
  context: { replies: [] },
  media: { mimeType: frame.mimeType, animated: false, width: 256, height: 256 },
  source: { site: "import" },
  intentVocabulary: ["agreement", "celebration", "sarcasm"],
});

/**
 * Finds out whether the own model can tag here, unless what is stored still
 * answers. Never starts a download: `create()` is only reached when the
 * browser says the model is already "available".
 */
export async function checkOwnModel(deps: CheckDeps, options: { force?: boolean } = {}): Promise<OwnModel> {
  const now = deps.now ?? (() => new Date());
  const stored = await deps.load().catch(() => undefined);
  if (!options.force && fresh(stored, deps.browser, now())) return stored!;
  const at = () => now().toISOString();
  const found = await deps.availability().catch((): BuiltinAvailability => "unavailable");
  let own: OwnModel;
  if (found === "unsupported") own = { state: "unsupported", browser: deps.browser, at: at() };
  else if (found !== "available") own = { state: "absent", availability: found, browser: deps.browser, at: at() };
  else {
    const limit = AbortSignal.timeout(CHECK_LIMIT_MS);
    try {
      const { result } = await deps.enrich(checkInput(await deps.picture()), limit);
      own = result.tags.length || result.description?.trim()
        ? { state: "ready", browser: deps.browser, at: at() }
        : { state: "failed", why: "it answered with nothing", browser: deps.browser, at: at() };
    } catch (error) {
      const why = limit.aborted ? `it took longer than ${CHECK_LIMIT_MS / 1000} seconds` : error instanceof Error ? error.message : String(error);
      own = { state: "failed", why, browser: deps.browser, at: at() };
    }
  }
  await deps.save(own).catch(() => undefined);
  return own;
}

/**
 * Asked once on this device, in the library: whether to let Chrome fetch its
 * model. "yes" or "no"; the AI sheet offers it again whenever it is opened.
 */
export const OFFER_KEY = "gonnakeepthis:own-model-offer";

/**
 * The model's size as the person is told it. Chrome does not publish it; the
 * file Chrome keeps (OptGuideOnDeviceModel) was about 4 GB in reports from
 * May 2026, and it changes with Chrome's updates.
 */
export const MODEL_SIZE = "about 4 GB";

/**
 * Whether to offer the download: the browser can run its model but does not
 * have it yet, nothing else tags, and the person did not turn tagging off.
 * A device that cannot run it is never offered it.
 */
export const offerable = (stored: AiSettings, own: OwnModel | undefined): boolean =>
  stored.provider === "off" && stored.ownModel && own?.state === "absent" && own.availability === "downloadable";

/** The model is here and works, but the person turned tagging off: the AI sheet offers it back in one tap. */
export const reusable = (stored: AiSettings, own: OwnModel | undefined): boolean => stored.provider === "off" && !stored.ownModel && ownReady(own);

/** When the slow catch-up of older keeps last ran on this device. */
export const CATCH_UP_KEY = "gonnakeepthis:own-model-catch-up";

/** The background's answer to "look again now" (after a download). */
export const OWN_MODEL_CHECK_MESSAGE = "gonnakeepthis/own-model-check";
