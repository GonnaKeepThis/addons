import { factsHere, taggingCardOf, taggingProvider } from "./ai-features";
import { door, HeldBack, NoWayError } from "./ai-core/door";
import { note } from "./ai-core/ledger";
import { asSent, judge, leavesDevice } from "./ai-core/reads";
import { createProvider, enqueueEnrichment, estimateCostUsd, estimateItemTokens, isEnrichedBy, nextDueAt, resumeWaiting, runQueue, type AiSettings } from "@gonnakeepthis/ai";
import { mergeContext, rereadThread } from "@gonnakeepthis/adapter-reddit";
import { type Capture, type EnrichmentInput, type EnrichmentResponse, EnrichmentError, type Frame, loadMedia } from "@gonnakeepthis/core";
import { addUsage, loadAiSettings } from "./ai-settings";
import { extraAiFailed, extraAiHere } from "./extra-ai";
import { aiKindOf, explainAiError } from "./credentials";
import { platform } from "./platform";
import { toFrames } from "./frames";
import type { EnrichRequest, EnrichResponse, EnrichStatusResponse, VideoFramesRequest } from "./messages";
import { getStorage } from "./storage";
import { redditPacer } from "./reddit-pace";
import { noteProblem } from "./problem-log";
import { CATCH_UP_KEY, withOwnModel } from "./own-model";
import { loadOwnModel, OwnModelProvider } from "./own-model-chrome";
import { type ChromeOffscreen, ensureOffscreen } from "./offscreen";

export { ensureOffscreen };

export const ENRICH_ALARM = "gonnakeepthis-enrich";
/** Jobs per wake-up. Small, so one run finishes well inside a worker's lifetime. */
const JOBS_PER_RUN = 10;

/**
 * How long a new keep from a thread waits before it is read. The replies that
 * say who or what a picture shows often come hours after it was posted, and
 * the thread is read again right before tagging. Asking for it reads it now.
 */
export const REPLIES_WAIT_MS = 12 * 60 * 60_000;

/** Sites whose thread is read again at tagging time, so waiting gains something. */
const REREAD_SITES = new Set(["reddit"]);

/**
 * How long any other new keep waits before an AI somewhere else reads it:
 * long enough to mark it not for AI, short enough that its tags are there
 * the same evening.
 */
export const MARK_WAIT_MS = 10 * 60_000;

/** A Reddit keep from before the add-on read who can see a community, when Reddit will not say now. */
export const UNSURE = "Reddit didn't say whether this community is private, so it wasn't sent. Ask about this one to send it anyway.";
/** A keep the person pressed for, but marked. */
export const MARKED = "You marked this one not for AI. Lift the mark first.";

/** Whether what tagging sends leaves this device: a model in the browser or on the person's own network reads everything. */
const leaves = (s: AiSettings) => leavesDevice(taggingCardOf(s));

let draining: Promise<void> | undefined;
/** Whether tagging is running now: an update waits for it (a call under way is already paid for). */
export const enrichRunning = (): boolean => draining !== undefined;

/**
 * The configured provider, or none while AI is off. On Firefox a remote
 * provider also needs the user's consent to send website content.
 */
async function activeProvider(settings?: AiSettings): Promise<ReturnType<typeof createProvider>> {
  const s = settings ?? (await aiHere());
  // The same answer the settings page shows: a choice synced from another device without its key here is not usable.
  const provider = await taggingProvider(s);
  // The browser's own model is reached from here through the offscreen document where the worker lacks it.
  return provider?.id === "chrome-builtin" ? new OwnModelProvider() : provider;
}

/**
 * The AI settings as they work on this device: with no connection chosen,
 * the browser's own model tags where it is ready (lib/own-model.ts). Read
 * only; nothing here saves settings.
 */
async function aiHere(): Promise<AiSettings> {
  return withOwnModel(await loadAiSettings(), await loadOwnModel().catch(() => undefined));
}

/** A keep the person marked not for AI is read by no model, on this device or elsewhere; the source list is only about an AI elsewhere. */
const readable = (settings: AiSettings, c: Capture, asked = false): boolean =>
  !c.user.notForAi && (!leaves(settings) || judge(c, settings.reads, { asked }).read);

/**
 * Runs due jobs, then sets an alarm for the next one. Every wake-up path
 * (startup, alarm, a new save, the library's Enrich button) calls this; the
 * jobs themselves live in IndexedDB, so a suspended worker resumes cleanly.
 */
export function drainEnrichmentQueue(): Promise<void> {
  draining ??= drain().finally(() => {
    draining = undefined;
  });
  return draining;
}

/** The AI settings changed: jobs that waited on a rejected key or an empty account go now, then the queue runs. */
export async function resumeAfterSettingsChange(): Promise<void> {
  // A run under the old settings may be going: let it end first, or it could put the jobs back to wait.
  await drainEnrichmentQueue().catch(() => undefined);
  await resumeWaiting(getStorage().jobs).catch(() => 0);
  await drainEnrichmentQueue();
}

async function drain(): Promise<void> {
  const storage = getStorage();
  const provider = await activeProvider();
  if (!provider) {
    // Jobs wait until AI is configured. A wait of the extras' connection ends by itself: one
    // wake-up then, never a stream of calls.
    const until = (await extraAiHere().catch(() => undefined))?.waitsUntil;
    if (until) await browser.alarms.create(ENRICH_ALARM, { when: until + 60_000 });
    return;
  }
  // Every call goes through the one door for AI jobs: it decides the way from the same facts the settings show,
  // never lets a keep that is held back leave, stops a call that runs too long and notes what was done.
  const run = door({
    facts: async () => factsHere(await aiHere()),
    reads: async () => (await aiHere()).reads,
    note: (e) => note(platform(), e).catch(() => undefined),
  });
  const send = async (input: EnrichmentInput, about: { capture: Capture; asked: boolean }): Promise<EnrichmentResponse> => {
    try {
      const ran = await run<EnrichmentInput, EnrichmentResponse>("describe", { yours: ({ input: sent, signal }) => provider.enrich(sent, signal) }, input, {
        keeps: [about.capture],
        asked: about.asked,
        usd: () => estimateCostUsd(provider.model, estimateItemTokens()),
      });
      return ran.output;
    } catch (error) {
      // Held back after all (marked while it waited its turn): said once, never tried again.
      if (error instanceof HeldBack) throw new EnrichmentError(error.why === "marked" ? MARKED : "This keep's source is not switched on for AI.", { retryable: false });
      // AI was switched off or lost its key while the queue ran: the job waits.
      if (error instanceof NoWayError) throw new EnrichmentError("AI is not connected on this device now", { retryable: true });
      // The extras' connection said it waits: every screen and the next run know it at once.
      await extraAiFailed(error);
      throw error;
    }
  };
  let report;
  do {
    report = await runQueue({
      jobs: storage.jobs,
      storage,
      provider,
      toFrames: (file, capture) => toFrames(file, capture, { videoFrames: offscreenVideoFrames, animationFrames: offscreenVideoFrames }),
      // Asked right before anything is sent, from the settings as they are now: the person's mark,
      // then the sources they switched on. Only the words of those sources go along.
      screen: async (capture, job) => {
        const settings = await aiHere();
        if (leaves(settings)) return asSent(capture, settings.reads, { asked: !!job.asked });
        return capture.user.notForAi ? undefined : capture;
      },
      // Reddit threads keep growing after a save; the names of who or what a
      // picture shows are often only in later comments. The same reading says
      // whether the community is one only invited people see.
      refresh: async (capture, job) => {
        if (capture.source.site !== "reddit") return undefined;
        // In the one line of Reddit reads (lib/reddit-pace.ts). While Reddit asked for a pause, the job waits rather than go without the thread.
        const pacer = redditPacer();
        // Not this job's try: every Reddit keep waits the same pause. Only Reddit's: pictures from elsewhere are tagged meanwhile.
        const waits = (until: number) => new EnrichmentError("Reddit asked for a pause; tagging goes on after it", { retryable: true, placeWide: true, retryAfterMs: Math.max(60_000, until - Date.now()) });
        // A refusal (signed out) is not waited for: the job goes on with what was stored, as it would after a refused read.
        const before = job.asked ? undefined : await pacer.paused();
        if (before?.why === "slow-down") throw waits(before.until);
        const fresh = before ? undefined : await rereadThread(capture.source, job.asked ? pacer.asked : pacer.background).catch(() => undefined);
        const after = fresh ? undefined : await pacer.paused();
        if (after?.why === "slow-down") throw waits(after.until);
        if (fresh?.closed === undefined && capture.source.closed === undefined && !job.asked && leaves(await aiHere())) {
          // Not read because Reddit refuses everything for now (signed out): ask again after the pause, not never.
          const refused = before ?? (await pacer.refused());
          if (refused) throw waits(refused.until);
          throw new EnrichmentError(UNSURE, { retryable: false });
        }
        if (!fresh) return undefined;
        return { context: mergeContext(capture.context, fresh.context), ...(fresh.closed === undefined ? {} : { closed: fresh.closed }) };
      },
      send: (input, { capture, job }) => send(input, { capture, asked: !!job.asked }),
      // Link-only items are fetched from their source for the call, not kept.
      loadFile: async (capture) => {
        const loaded = await loadMedia(getStorage(), capture);
        return loaded.ok ? loaded.file : undefined;
      },
      maxJobs: JOBS_PER_RUN,
      onUsage: (usage, p) => addUsage(usage, p.model),
    });
    if (report.failed) void noteProblem({ where: "ai", text: `tagging gave up on ${report.failed} picture${report.failed === 1 ? "" : "s"}` });
    // Keep going while whole batches succeed; a retry means back off.
  } while (report.enriched + report.skipped + report.held === JOBS_PER_RUN && report.retried === 0);
  const back = provider instanceof OwnModelProvider ? await catchUp(provider).catch(() => undefined) : undefined;
  await scheduleNext(back);
}

/** Older keeps the browser's own model reads, a few at a time, so the computer is never busy for long. */
export const CATCH_UP_BATCH = 10;
export const CATCH_UP_EVERY_MS = 15 * 60_000;

/**
 * Keeps nobody has read yet, newest first, for the browser's own model.
 * Never one another model read (a person's connection reads better), never
 * one marked not for AI, never one that already has a job (a failed one
 * stays failed until the person asks).
 */
export function catchUpBatch(captures: readonly Capture[], jobIds: ReadonlySet<string>, provider: { id: string; model: string; promptVersion: string }, n = CATCH_UP_BATCH): Capture[] {
  return captures
    .filter((c) => !jobIds.has(c.id) && !c.user.notForAi && (!c.ai || (c.ai.provider === provider.id && !isEnrichedBy(c, provider as never))))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, n);
}

/** Queues the next batch when the queue is idle and the last batch is old enough; returns when to look again. */
async function catchUp(provider: OwnModelProvider): Promise<Date | undefined> {
  const storage = getStorage();
  const jobs = await storage.jobs.list();
  if (jobs.some((j) => (j.status === "queued" || j.status === "running") && !j.waitingForReplies)) return undefined;
  const area = browser.storage.local;
  const last = Number((await area.get(CATCH_UP_KEY))[CATCH_UP_KEY] ?? 0);
  const now = Date.now();
  if (now - last < CATCH_UP_EVERY_MS) return new Date(last + CATCH_UP_EVERY_MS);
  const batch = catchUpBatch(await storage.listCaptures(), new Set(jobs.map((j) => j.id)), provider);
  if (!batch.length) return undefined;
  for (const c of batch) await enqueueEnrichment(storage.jobs, c.id);
  await area.set({ [CATCH_UP_KEY]: now });
  return new Date(now);
}

async function scheduleNext(also?: Date): Promise<void> {
  const due = await nextDueAt(getStorage().jobs);
  const next = due && also ? (due < also ? due : also) : (due ?? also);
  if (!next) {
    await browser.alarms.clear(ENRICH_ALARM);
    return;
  }
  // Chrome rounds alarms up to 30 s; that is fine for a background queue.
  await browser.alarms.create(ENRICH_ALARM, { when: Math.max(next.getTime(), Date.now() + 30_000) });
}

export async function handleEnrichRequest(request: EnrichRequest): Promise<EnrichResponse> {
  try {
    const storage = getStorage();
    const settings = await aiHere();
    // A keep that would not be sent is not queued: it is counted with its source in the AI settings instead.
    const read = (c: Capture, asked = false) => readable(settings, c, asked);
    let ids: string[];
    if (request.ids === "all-unenriched") {
      const provider = await activeProvider(settings);
      if (!provider) return { ok: false, error: "AI is not set up. Choose a provider in the options." };
      ids = (await storage.listCaptures()).filter((c) => !isEnrichedBy(c, provider) && read(c)).map((c) => c.id);
    } else if (request.asked) {
      // A press for these keeps is the yes for a source that is off, never for the person's own mark.
      const keeps = await Promise.all(request.ids.map((id) => storage.getCapture(id)));
      if (keeps.some((c) => c && !read(c, true))) return { ok: false, error: MARKED };
      ids = request.ids;
    } else {
      const keeps = await Promise.all(request.ids.map((id) => storage.getCapture(id)));
      ids = keeps.filter((c): c is Capture => !!c && read(c)).map((c) => c.id);
    }
    for (const id of ids) await enqueueEnrichment(storage.jobs, id, { force: !!request.force, asked: !!request.asked });
    void drainEnrichmentQueue();
    return { ok: true, queued: ids.length };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function enrichStatus(): Promise<EnrichStatusResponse> {
  const settings = await aiHere();
  const configured = !!(await activeProvider(settings));
  const who = aiKindOf(settings);
  const jobs = (await getStorage().jobs.list()).map((j) => {
    // One vocabulary for what went wrong, wherever it is shown: on the keep and in the AI settings.
    const said = j.lastError ? explainAiError(j.lastError, who) : undefined;
    return {
      id: j.id,
      status: j.waitingForReplies ? ("later" as const) : j.status,
      ...(said ? { lastError: said } : {}),
      ...(said && said !== j.lastError ? { detail: j.lastError } : {}),
    };
  });
  return { configured, jobs };
}

/** After a save: queue the new item when the user turned on automatic enrichment. */
export async function maybeAutoEnrich(captureId: string): Promise<void> {
  const settings = await aiHere();
  const provider = await activeProvider(settings);
  // The browser's own model costs nothing and sends nothing: it reads each new keep by itself.
  if (!provider || (!settings.autoEnrich && !(provider instanceof OwnModelProvider))) return;
  const storage = getStorage();
  const capture = await storage.getCapture(captureId);
  if (!capture) return;
  const out = leaves(settings);
  // Not from a source that is read, or marked as it was kept: nothing is queued, nothing is sent.
  if (!readable(settings, capture)) return;
  const rereads = REREAD_SITES.has(capture.source.site) && !capture.made && !capture.edited;
  const wait = rereads ? REPLIES_WAIT_MS : out ? MARK_WAIT_MS : 0;
  await enqueueEnrichment(storage.jobs, captureId, wait ? { waitForReplies: wait } : {});
  void drainEnrichmentQueue();
}


/**
 * Chrome's service worker has no DOM to decode video, so a hidden offscreen
 * document does it, and samples animated GIFs (the worker has no
 * ImageDecoder). It opens the same IndexedDB, so only the hash is sent.
 * Firefox runs the background as a page and never gets here.
 */
export async function offscreenVideoFrames(file: Blob, capture: Capture): Promise<Frame[]> {
  const offscreen = (globalThis as { chrome?: { offscreen?: ChromeOffscreen } }).chrome?.offscreen;
  if (!offscreen) return [];
  // The offscreen document reads the file from the library by hash. A
  // link-only item has none, so it is parked there for the decode only.
  const storage = getStorage();
  const parked = !(await storage.hasFile(capture.contentHash));
  if (parked) await storage.putFile(capture.contentHash, file);
  try {
    return await offscreenFrames(capture);
  } finally {
    if (parked && (await storage.getCapture(capture.id))?.media.stored === "link") await storage.deleteFile(capture.contentHash);
  }
}

async function offscreenFrames(capture: Capture): Promise<Frame[]> {
  await ensureOffscreen();
  const request: VideoFramesRequest = { type: "gonnakeepthis/video-frames", contentHash: capture.contentHash };
  const frames = (await browser.runtime.sendMessage(request)) as Frame[] | undefined;
  return frames ?? [];
}

