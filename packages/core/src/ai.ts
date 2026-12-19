import type { AiFields, CaptureContext, CaptureSource, MediaInfo } from "./capture";

/** One image sent to a model. Animations and videos are sampled into frames. */
export interface Frame {
  mimeType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  /** Base64, no data: prefix. */
  data: string;
}

export interface EnrichmentInput {
  /** The image, or sampled frames of an animation. May be empty (video we could not decode). */
  frames: Frame[];
  context: CaptureContext;
  /** The conversations of other places the same file was kept from. */
  elsewhere?: CaptureContext[];
  media: Pick<MediaInfo, "mimeType" | "animated" | "width" | "height" | "durationMs">;
  source: Pick<CaptureSource, "site" | "community">;
  /** Controlled vocabulary of usage intents the model should pick from. */
  intentVocabulary: readonly string[];
}

export type EnrichmentResult = Omit<AiFields, "provider" | "model" | "promptVersion" | "enrichedAt">;

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface EnrichmentResponse {
  result: EnrichmentResult;
  usage?: TokenUsage;
}

/**
 * Failure of one enrichment call. `retryable` separates rate limits and
 * outages (try again later) from bad keys and refusals (stop).
 */
/** How long the queue waits on a rejected key or an account out of credit before it asks again by itself. */
export const KEY_WAIT_MS = 6 * 60 * 60_000;

export class EnrichmentError extends Error {
  readonly retryable: boolean;
  readonly retryAfterMs: number | undefined;
  /**
   * The problem is the connection's, not this job's (a month used up, a
   * service paused or busy, a session gone): every job would get the same
   * answer, so the try is not counted against the job.
   */
  readonly connectionWide: boolean;
  /**
   * The problem is the place the picture came from (Reddit asked for a
   * pause), not the AI connection: this job waits and its try is not
   * counted, while jobs for pictures from elsewhere go on.
   */
  readonly placeWide: boolean;
  constructor(message: string, options: { retryable: boolean; retryAfterMs?: number; cause?: unknown; connectionWide?: boolean; placeWide?: boolean }) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "EnrichmentError";
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
    this.connectionWide = options.connectionWide === true;
    this.placeWide = options.placeWide === true;
  }
}

export interface AiProvider {
  readonly id: string;
  readonly model: string;
  /** Bumped by the prompt owner; stored on the record so stale tags can be found. */
  readonly promptVersion: string;
  enrich(input: EnrichmentInput, signal?: AbortSignal): Promise<EnrichmentResponse>;
}
