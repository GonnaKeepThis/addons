import {
  type AiProvider,
  claimJob,
  type EnrichmentJob,
  type JobStore,
  MAX_ATTEMPTS,
  pickDueJob,
  type Capture,
  type CaptureContext,
  type EnrichmentInput,
  type EnrichmentResponse,
  EnrichmentError,
  type Frame,
  type StorageProvider,
  type TokenUsage,
  updateCapture,
} from "@gonnakeepthis/core";
import { INTENT_VOCABULARY } from "./prompt";

const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;
export const DEFAULT_LEASE_MS = 2 * 60_000;

/**
 * Queues one capture. `waitForReplies` holds a new keep back for that long,
 * so its thread can grow first (and the person can still mark it); asking
 * for it (force, or `asked`: a press for this one keep) clears any wait.
 */
export async function enqueueEnrichment(
  jobs: JobStore,
  captureId: string,
  options: { force?: boolean; asked?: boolean; now?: Date; waitForReplies?: number } = {},
): Promise<EnrichmentJob> {
  const at = options.now ?? new Date();
  const now = at.toISOString();
  const existing = await jobs.get(captureId);
  const pressed = !!options.force || !!options.asked;
  if (existing && existing.status !== "failed") {
    const more = (options.force && !existing.force) || (options.asked && !existing.asked);
    if (pressed && (more || existing.waitingForReplies)) {
      const { waitingForReplies: _, ...rest } = existing;
      const upgraded = {
        ...rest,
        force: existing.force || !!options.force,
        ...(existing.asked || options.asked ? { asked: true } : {}),
        ...(existing.waitingForReplies ? { notBefore: now } : {}),
        updatedAt: now,
      };
      await jobs.put(upgraded);
      return upgraded;
    }
    return existing;
  }
  const wait = !pressed && options.waitForReplies ? options.waitForReplies : 0;
  const job: EnrichmentJob = {
    id: captureId,
    status: "queued",
    force: !!options.force,
    ...(options.asked ? { asked: true } : {}),
    attempts: 0,
    notBefore: wait ? new Date(at.getTime() + wait).toISOString() : now,
    ...(wait ? { waitingForReplies: true } : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await jobs.put(job);
  return job;
}

/** True when the capture already carries output from this provider, model and prompt. */
export function isEnrichedBy(capture: Capture, provider: AiProvider): boolean {
  const ai = capture.ai;
  return !!ai && ai.provider === provider.id && ai.model === provider.model && ai.promptVersion === provider.promptVersion;
}

export interface RunQueueOptions {
  jobs: JobStore;
  storage: StorageProvider;
  provider: AiProvider;
  /** Turns a stored file into model-ready frames (resize, sample animation). */
  toFrames: (file: Blob, capture: Capture) => Promise<Frame[]>;
  /**
   * The keep as the provider may see it, asked right before anything is sent
   * and again when a fresh reading changed where it is from. Undefined: this
   * keep is not for this provider now; the job ends quietly and nothing is
   * sent. What comes back may carry fewer words than the stored keep (only
   * the places the person lets an AI read). Absent: every keep, as stored.
   */
  screen?: (capture: Capture, job: EnrichmentJob) => Capture | undefined | Promise<Capture | undefined>;
  /**
   * A fresher reading of where the keep is from: the conversation, merged
   * with the stored one (the thread may have grown since the save), and
   * whether the place turned out to be one only invited people see. Undefined
   * keeps what is stored. What it returns is saved. An EnrichmentError it
   * throws ends or delays the job like a provider's would; any other failure
   * keeps what is stored.
   */
  refresh?: (capture: Capture, job: EnrichmentJob) => Promise<{ context?: CaptureContext; closed?: boolean } | undefined>;
  /**
   * How one call is made. Default: the provider itself. The extension passes
   * it through its one door for AI jobs, which names the keep the input is
   * about.
   */
  send?: (input: EnrichmentInput, about: { capture: Capture; job: EnrichmentJob }) => Promise<EnrichmentResponse>;
  /** Where a capture's file comes from. Default: the library (link-only items have none there). */
  loadFile?: (capture: Capture) => Promise<Blob | undefined>;
  now?: () => Date;
  leaseMs?: number;
  /** Stop after this many jobs; the caller schedules the next run. */
  maxJobs?: number;
  /** Called after each successful call, for the running cost tally. */
  onUsage?: (usage: TokenUsage, provider: AiProvider) => void | Promise<void>;
  onJobDone?: (captureId: string, outcome: "enriched" | "skipped" | "held" | "failed" | "retry" | "gone") => void;
  signal?: AbortSignal;
}

export interface RunQueueReport {
  enriched: number;
  skipped: number;
  /** Not sent: the keep is not for this provider (the person's mark, or its source is not switched on). */
  held: number;
  failed: number;
  retried: number;
}

/**
 * Drains due jobs one at a time. Safe to call from any wake-up (alarm,
 * message, startup): a second concurrent run just finds nothing to claim,
 * and a run killed mid-job leaves a lease that expires and is retried.
 *
 * Only `capture.ai` is ever written, onto a freshly re-read record, so tags
 * or notes the user edits while a job runs are never overwritten.
 */
export async function runQueue(options: RunQueueOptions): Promise<RunQueueReport> {
  const now = options.now ?? (() => new Date());
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const maxJobs = options.maxJobs ?? Number.POSITIVE_INFINITY;
  const { jobs, storage, provider } = options;
  const report: RunQueueReport = { enriched: 0, skipped: 0, held: 0, failed: 0, retried: 0 };

  for (let n = 0; n < maxJobs && !options.signal?.aborted; n++) {
    const job = await jobs.claimNext(now(), leaseMs);
    if (!job) break;
    if (job.attempts >= MAX_ATTEMPTS) {
      const { leaseUntil: _lease, ...rest } = job;
      await jobs.put({ ...rest, status: "failed", lastError: job.lastError ?? "stopped repeatedly mid-job", updatedAt: now().toISOString() });
      report.failed++;
      options.onJobDone?.(job.id, "failed");
      continue;
    }

    const capture = await storage.getCapture(job.id);
    if (!capture) {
      await jobs.delete(job.id);
      options.onJobDone?.(job.id, "gone");
      continue;
    }
    if (!job.force && isEnrichedBy(capture, provider)) {
      await jobs.delete(job.id);
      report.skipped++;
      options.onJobDone?.(job.id, "skipped");
      continue;
    }

    const held = async () => {
      await jobs.delete(job.id);
      report.held++;
      options.onJobDone?.(job.id, "held");
    };
    const screen = options.screen ?? ((c: Capture) => c);
    let seen = await screen(capture, job);
    if (!seen) {
      await held();
      continue;
    }

    try {
      // Its own place is read again only when that place's words go along at all.
      const own = seen.context === capture.context;
      const fresh = own
        ? await options.refresh?.(capture, job).catch((error: unknown) => {
            if (error instanceof EnrichmentError) throw error;
            return undefined;
          })
        : undefined;
      let current = capture;
      const learned = fresh?.closed !== undefined && fresh.closed !== capture.source.closed ? fresh.closed : undefined;
      if (learned) {
        // The place turned out to be closed: stored first, then asked again before anything goes.
        current = { ...capture, source: withClosed(capture.source, true) };
        await updateCapture(storage, job.id, (latest) => ({ ...latest, source: withClosed(latest.source, true) }));
        seen = await screen(current, job);
        if (!seen) {
          await held();
          continue;
        }
      }
      // Still its own place's words: the fresh reading of them goes instead.
      const refreshed = fresh?.context && seen.context === current.context ? fresh.context : undefined;
      const file = await (options.loadFile ?? ((c: Capture) => storage.getFile(c.contentHash)))(capture);
      if (!file) throw new EnrichmentError("the media file is missing", { retryable: false });
      const context = refreshed ?? seen.context;
      const elsewhere = seen.sightings.map((s) => s.context).filter((c) => c.postTitle || c.caption || c.mediaText || c.parentText);
      const input: EnrichmentInput = {
        frames: await options.toFrames(file, capture),
        context,
        ...(elsewhere.length ? { elsewhere } : {}),
        media: capture.media,
        source: { site: seen.source.site, ...(seen.source.community ? { community: seen.source.community } : {}) },
        intentVocabulary: INTENT_VOCABULARY,
      };
      const { result, usage } = await (options.send ? options.send(input, { capture: current, job }) : provider.enrich(input, options.signal));
      if (usage) await options.onUsage?.(usage, provider);

      // Applied to the stored record as it is now: the user may have edited it during the call.
      const stamp = now().toISOString();
      await updateCapture(storage, job.id, (latest) => ({
        ...latest,
        ...(fresh?.context ? { context: fresh.context } : {}),
        ...(learned === false ? { source: withClosed(latest.source, false) } : {}),
        updatedAt: stamp,
        ai: { ...result, provider: provider.id, model: provider.model, promptVersion: provider.promptVersion, enrichedAt: stamp },
      }));
      await jobs.delete(job.id);
      report.enriched++;
      options.onJobDone?.(job.id, "enriched");
    } catch (error) {
      const err =
        error instanceof EnrichmentError
          ? error
          : new EnrichmentError(error instanceof Error ? error.message : String(error), { retryable: true });
      // A problem of the whole connection is not this job's try: the job waits, its tries stay as they were.
      const notCounted = (err.connectionWide || err.placeWide) && err.retryable;
      const attempts = notCounted ? job.attempts : job.attempts + 1;
      const giveUp = !err.retryable || attempts >= MAX_ATTEMPTS;
      const backoff = err.retryAfterMs ?? Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempts - 1));
      const { leaseUntil: _lease, waitingForConnection: _waiting, ...rest } = job;
      await jobs.put({
        ...rest,
        ...(err.connectionWide && !giveUp ? { waitingForConnection: true } : {}),
        status: giveUp ? "failed" : "queued",
        attempts,
        lastError: err.message,
        notBefore: new Date(now().getTime() + (giveUp ? 0 : backoff)).toISOString(),
        updatedAt: now().toISOString(),
      });
      // The connection's problem is every waiting job's: they all wait as long, so the next run
      // doesn't ask once more per job (a revoked key would otherwise cost one call each).
      if (err.connectionWide && !giveUp) {
        const until = new Date(now().getTime() + backoff).toISOString();
        for (const other of await jobs.list()) {
          if (other.id === job.id || other.status !== "queued" || other.notBefore >= until) continue;
          await jobs.put({ ...other, notBefore: until, waitingForConnection: true, updatedAt: now().toISOString() });
        }
      }
      if (giveUp) report.failed++;
      else report.retried++;
      options.onJobDone?.(job.id, giveUp ? "failed" : "retry");
      // A rate limit or outage will hit the next job too; stop this run. A pause of one place
      // (Reddit) is only that place's: jobs for pictures from elsewhere go on.
      if (!giveUp && !(err.placeWide && !err.connectionWide)) break;
    }
  }
  return report;
}

/** The place with what was learned about who can see it. A place found open carries that too, so it is not asked again. */
const withClosed = (source: Capture["source"], closed: boolean): Capture["source"] => ({ ...source, closed });

/**
 * The AI settings changed (a new key, credit added, another provider): jobs that waited on the
 * connection are due now instead of hours from now. Returns how many woke.
 */
export async function resumeWaiting(jobs: JobStore, now = new Date()): Promise<number> {
  let woke = 0;
  for (const listed of await jobs.list()) {
    if (listed.status !== "queued" || !listed.waitingForConnection) continue;
    // Read again: a run may have claimed it since the list was taken.
    const job = await jobs.get(listed.id);
    if (job?.status !== "queued" || !job.waitingForConnection) continue;
    const { waitingForConnection: _, ...rest } = job;
    await jobs.put({ ...rest, notBefore: now.toISOString(), updatedAt: now.toISOString() });
    woke++;
  }
  return woke;
}

/** When the queue next has work, for scheduling an alarm. Undefined when idle. */
export async function nextDueAt(jobs: JobStore): Promise<Date | undefined> {
  let next: number | undefined;
  for (const job of await jobs.list()) {
    if (job.status === "failed") continue;
    const at = Date.parse(job.status === "running" ? (job.leaseUntil ?? job.notBefore) : job.notBefore);
    if (next === undefined || at < next) next = at;
  }
  return next === undefined ? undefined : new Date(next);
}

/** In-memory job store, for tests and the eval harness. */
export class MemoryJobStore implements JobStore {
  readonly jobs = new Map<string, EnrichmentJob>();
  async get(id: string) {
    return this.jobs.get(id);
  }
  async put(job: EnrichmentJob) {
    this.jobs.set(job.id, { ...job });
  }
  async delete(id: string) {
    this.jobs.delete(id);
  }
  async list() {
    return [...this.jobs.values()];
  }
  async claimNext(now: Date, leaseMs: number) {
    const due = pickDueJob([...this.jobs.values()], now);
    if (!due) return undefined;
    const claimed = claimJob(due, now, leaseMs);
    this.jobs.set(claimed.id, claimed);
    return { ...claimed };
  }
}

