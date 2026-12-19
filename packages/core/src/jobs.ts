/** Attempts before a job is marked failed. */
export const MAX_ATTEMPTS = 5;

/**
 * One pending enrichment. There is at most one job per capture (its id is the
 * capture id), so enqueueing twice is harmless.
 */
export interface EnrichmentJob {
  id: string;
  status: "queued" | "running" | "failed";
  /** Re-enrich even when the record already has output from this prompt and model. */
  force: boolean;
  attempts: number;
  /** ISO time before which the job is not picked up (retry backoff, or a wait for replies). */
  notBefore: string;
  /**
   * Set while a new keep waits for its thread to grow: the replies that name
   * who or what a picture shows often come hours after it is kept. Not a
   * pending job for progress lines; asking now clears it.
   */
  waitingForReplies?: boolean;
  /**
   * The person pressed for this one keep. Their press is the yes for a keep
   * whose source is not switched on; it never lifts their own "not for AI".
   */
  asked?: boolean;
  /**
   * Waiting on the connection, not on this job: a key that was rejected, an account with no credit,
   * a service paused. A change to the AI settings wakes it at once (resumeWaiting).
   */
  waitingForConnection?: boolean;
  /** While running: ISO time after which the claim is considered abandoned. */
  leaseUntil?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Durable job storage. Lives in IndexedDB in the extension so the queue
 * survives the MV3 service worker being suspended mid-job.
 */
export interface JobStore {
  get(id: string): Promise<EnrichmentJob | undefined>;
  put(job: EnrichmentJob): Promise<void>;
  delete(id: string): Promise<void>;
  list(): Promise<EnrichmentJob[]>;
  /**
   * Atomically picks the next due job (queued and past notBefore, or running
   * with an expired lease), marks it running with a new lease and returns it.
   */
  claimNext(now: Date, leaseMs: number): Promise<EnrichmentJob | undefined>;
}

/** Shared by store implementations: the oldest due job, or none. */
export function pickDueJob(jobs: readonly EnrichmentJob[], now: Date): EnrichmentJob | undefined {
  const t = now.getTime();
  return jobs
    .filter((j) =>
      j.status === "queued"
        ? Date.parse(j.notBefore) <= t
        : j.status === "running" && Date.parse(j.leaseUntil ?? j.notBefore) <= t,
    )
    .sort((a, b) => a.notBefore.localeCompare(b.notBefore) || a.createdAt.localeCompare(b.createdAt))[0];
}

export function claimJob(job: EnrichmentJob, now: Date, leaseMs: number): EnrichmentJob {
  const { waitingForReplies: _, ...rest } = job;
  return {
    ...rest,
    status: "running",
    // Reclaiming an abandoned claim counts as a failed attempt, so an item that
    // kills the worker every time cannot loop forever.
    attempts: job.status === "running" ? job.attempts + 1 : job.attempts,
    leaseUntil: new Date(now.getTime() + leaseMs).toISOString(),
    updatedAt: now.toISOString(),
  };
}
