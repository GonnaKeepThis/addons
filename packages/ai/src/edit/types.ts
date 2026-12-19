/** One picture going into an edit. Animated pictures go in as one still frame. */
export interface EditImage {
  bytes: Uint8Array;
  mimeType: string;
  width?: number;
  height?: number;
  /** "Picture 2 (boss)": said to the model just before this picture, so prompts can refer to it. */
  label?: string;
}

export interface EditRequest {
  prompt: string;
  images: EditImage[];
  /** "16:9" etc. Absent: the model keeps the first picture's shape. */
  aspectRatio?: string;
  /** Model parameters besides the prompt, passed through as the model names them. */
  params?: Record<string, string | number | boolean>;
  /** How many results to ask for, where the model can give several. */
  count?: number;
  /** Black-and-white picture of the area to change (white = change), for models that take one. */
  mask?: EditImage;
}

export interface EditOutput {
  images: Array<{ bytes: Uint8Array; mimeType: string }>;
  /** Text the model wrote besides the picture (Gemini explains refusals this way). */
  text?: string;
  /** What the provider says it charged, when it says. */
  costUsd?: number;
}

/** "used-up": a connection with a monthly share has none left; it starts again on its own. */
export type EditErrorKind = "key" | "refused" | "quota" | "used-up" | "too-big" | "network" | "no-image" | "other";

export class EditError extends Error {
  constructor(
    readonly kind: EditErrorKind,
    message: string,
    readonly status?: number,
    /** The far side's own code for it, when it gives one. */
    readonly code?: string,
  ) {
    super(message);
    this.name = "EditError";
  }
}

export interface EditEngineOptions {
  /** The provider's key; an engine the extras bring may know its own and take "". */
  apiKey: string;
  model: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Called while a queued job waits (fal). */
  onProgress?: (state: "queued" | "running", position?: number) => void;
}

/** "extra": the AI connection a build's extras bring, if any (apps/extension lib/extras); never stored. */
export type EditProviderId = "gemini" | "openrouter" | "fal" | "openai" | "extra";

export interface EditEngine {
  readonly provider: EditProviderId;
  edit(req: EditRequest, options: EditEngineOptions): Promise<EditOutput>;
}

/**
 * Google's own reason for a refusal, said so the user knows what to do.
 * Google answers { error: { message, status, details: [{ reason }] } }.
 */
export function explainGoogleError(status: number, body: string): string | undefined {
  let error: { message?: string; status?: string; details?: Array<{ reason?: string }> } | undefined;
  try {
    error = (JSON.parse(body) as { error?: typeof error }).error;
  } catch {
    return undefined;
  }
  if (!error) return undefined;
  const reason = error.details?.find((d) => d.reason)?.reason ?? "";
  const message = error.message ?? "";
  const project = message.match(/projects\/\d+/)?.[0];
  if (reason === "CONSUMER_SUSPENDED" || /has been suspended/i.test(message))
    return `Google has suspended the Google Cloud project this key belongs to${project ? ` (${project})` : ""}, so every key in it is refused. Open the project in the Google Cloud console to see why or appeal, or make a key in a new project.`;
  if (reason === "API_KEY_INVALID" || /API key not valid|API key expired/i.test(message))
    return "Google did not accept this key. Copy it again from Google AI Studio.";
  if (reason === "SERVICE_DISABLED" || /has not been used in project|is disabled/i.test(message))
    return "The Gemini API is switched off in this key's project. Turn on the Generative Language API there.";
  if (reason === "API_KEY_SERVICE_BLOCKED" || reason === "API_KEY_HTTP_REFERRER_BLOCKED" || reason === "API_KEY_ANDROID_APP_BLOCKED" || reason === "API_KEY_IOS_APP_BLOCKED")
    return "This key is restricted so it cannot call the Gemini API. Loosen its restrictions, or make a new key in Google AI Studio.";
  if (/billing/i.test(message)) return "This needs billing turned on for the key's project in Google AI Studio.";
  if (status === 429 || error.status === "RESOURCE_EXHAUSTED") return "Google says this key is over its quota or rate limit for now. Try again later, or turn on billing for more.";
  if (/location is not supported|User location/i.test(message)) return "Google does not offer this model where you are.";
  return message ? `Google said: ${message.slice(0, 200)}` : undefined;
}

export function errorForStatus(status: number, body: string, where: string): EditError {
  const google = where === "Gemini" ? explainGoogleError(status, body) : undefined;
  if (google) {
    const kind = status === 401 || status === 403 ? "key" : status === 429 ? "quota" : status === 400 && /safety|policy|blocked/i.test(body) ? "refused" : "other";
    return new EditError(kind, google, status);
  }
  const short = body.slice(0, 300);
  if (status === 401 || status === 403) return new EditError("key", `${where} did not accept the key. ${short}`, status);
  if (status === 402 || status === 429) return new EditError("quota", `${where} says the account is out of credit or rate-limited. ${short}`, status);
  if (status === 413) return new EditError("too-big", `${where} says the pictures are too big.`, status);
  if (status === 400 && /safety|policy|blocked|moderation|content/i.test(body)) return new EditError("refused", `${where} refused this edit. ${short}`, status);
  return new EditError("other", `${where} answered ${status}. ${short}`, status);
}
