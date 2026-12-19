import { CaptureContext, CaptureSource, type EnrichmentInput, type EnrichmentResponse } from "@gonnakeepthis/core";
import { z } from "zod";

/**
 * Content scripts send a URL and context; the background worker downloads the
 * file. Blobs do not survive extension messaging, and the background worker is
 * not bound by the page's CORS rules.
 */
export interface SaveRequest {
  type: "gonnakeepthis/save";
  source: CaptureSource;
  context: CaptureContext;
  /** The address the user pointed at, when it is not the original (a preview): later hovers over it show Kept. */
  seenUrl?: string;
  /** How the user kept it, for the usage diary. */
  via?: "button" | "keyboard";
  /** Files to try first (a video's single files the page offers now); see ResolvedCandidate.files. */
  files?: string[];
  /** Kept with Shift: the keep is marked not for AI, before anything could read it. */
  notForAi?: boolean;
  /** The Keep button said "Keep the whole video": only then is a keep without sound worth a word (a GIF has none). */
  video?: boolean;
  /** The file itself, read by the page (ResolvedCandidate.pageFile), as a data: address. */
  bytes?: string;
}

export type SaveResponse =
  /** `newContext`: a duplicate whose thread was added to the item's sightings. */
  /** `silent`: a video that came without its sound (Reddit sends the sound apart; only the picture came). */
  /** `notForAi`: the keep was marked as it was kept. */
  | { ok: true; status: "saved" | "duplicate"; id: string; newContext?: boolean; hint?: string; silent?: boolean; notForAi?: boolean }
  | { ok: false; error: string };

/** What the worker accepts from a content script: the record shapes, checked field by field. */
export const SaveRequestSchema = z.object({
  type: z.literal("gonnakeepthis/save"),
  source: CaptureSource,
  context: CaptureContext,
  seenUrl: z.string().max(4096).optional(),
  via: z.enum(["button", "keyboard"]).optional(),
  notForAi: z.boolean().optional(),
  video: z.boolean().optional(),
  // 100 MB of file, in base64 (MAX_DOWNLOAD_BYTES).
  bytes: z.string().startsWith("data:").max(140_000_000).optional(),
  // A longer list is cut, never refused: a keep must not fail over a list of extras.
  files: z.array(z.string().url().max(4096)).max(64).transform((a) => a.slice(0, 16)).optional(),
});


/**
 * Queue captures for AI enrichment. `force` re-enriches items that already
 * have AI tags. `asked`: the person pressed for exactly these keeps, which
 * is their yes for a keep whose source is not switched on for reading (and
 * never for one they marked not for AI). Without it, keeps that would not be
 * sent are left out, and `queued` counts the rest.
 */
export interface EnrichRequest {
  type: "gonnakeepthis/enrich";
  ids: string[] | "all-unenriched";
  force?: boolean;
  asked?: boolean;
}

export type EnrichResponse = { ok: true; queued: number } | { ok: false; error: string };

export interface EnrichStatusRequest {
  type: "gonnakeepthis/enrich-status";
}

export interface EnrichStatusResponse {
  configured: boolean;
  /** "later": a new keep waiting for its thread's replies (see REPLIES_WAIT_MS); not pending work. */
  /** `lastError` is in plain words (what happened, what to do); `detail` is the provider's own wording when it differs. */
  jobs: Array<{ id: string; status: "queued" | "running" | "failed" | "later"; lastError?: string; detail?: string }>;
}

/** Background to offscreen document: decode a stored video into frames. */
export interface VideoFramesRequest {
  type: "gonnakeepthis/video-frames";
  contentHash: string;
}

const hasType = (message: unknown, type: string) =>
  typeof message === "object" && message !== null && (message as { type?: unknown }).type === type;

export const isVideoFramesRequest = (m: unknown): m is VideoFramesRequest => hasType(m, "gonnakeepthis/video-frames");

/** Background to offscreen document (Chrome): the browser's own model, where the service worker does not have it. */
export type OwnModelRequest =
  | { type: "gonnakeepthis/own-model"; op: "availability" }
  | { type: "gonnakeepthis/own-model"; op: "enrich"; input: EnrichmentInput };
export type OwnModelReply = { ok: true; response: EnrichmentResponse } | { ok: false; error: string; retryable: boolean };

export const isOwnModelRequest = (m: unknown): m is OwnModelRequest => hasType(m, "gonnakeepthis/own-model");

/**
 * Background to offscreen document (Chrome): a GIF as a short MP4, for a chat
 * that would turn a pasted GIF still. The service worker has no VideoEncoder.
 */
export interface GifVideoRequest {
  type: "gonnakeepthis/gif-video";
  /** The GIF's bytes, base64. */
  data: string;
}
export type GifVideoResponse = { ok: true; data: string } | { ok: false; error: string };

export const isGifVideoRequest = (m: unknown): m is GifVideoRequest => hasType(m, "gonnakeepthis/gif-video");

/** Background to offscreen document (Chrome): read the words on a batch of kept pictures. Answers with how many were read. */
export interface ReadTextRequest {
  type: "gonnakeepthis/read-text";
  limit: number;
}

export const isReadTextRequest = (m: unknown): m is ReadTextRequest => hasType(m, "gonnakeepthis/read-text");

/** Library page to background: make missing thumbnails and perceptual hashes, a batch at a time. Answers with how many items changed. */
export interface HashMissingRequest {
  type: "gonnakeepthis/hash-missing";
}

/**
 * Library page to background: look for better originals of lesser copies
 * (lib/originals.ts). Without ids, whatever is due; `force` ignores the
 * retry schedule. Answers with a FindReport.
 */
export const FIND_ORIGINALS_MESSAGE = "gonnakeepthis/find-originals";
export const FindOriginalsSchema = z.object({
  type: z.literal(FIND_ORIGINALS_MESSAGE),
  ids: z.array(z.string().min(1).max(200)).max(500).optional(),
  force: z.boolean().optional(),
});
export type FindOriginalsRequest = z.infer<typeof FindOriginalsSchema>;
