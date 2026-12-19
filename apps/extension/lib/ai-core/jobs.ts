/**
 * Every job a model (or a plain rule standing in for one) does in the
 * product, in one table. A job says what it needs and what it would send;
 * which engine does it on this device is worked out by resolve() from the
 * facts, never stored and never decided by a screen.
 *
 * Three groups:
 *   device-only   never leaves this device, whatever is connected;
 *   device-first  this device does it where it can, a connection only when
 *                 the person chose that (or pressed for it);
 *   needs-ai      only a connection can do it; without one the feature is
 *                 simply not there, and what stands in for it is a lesser job.
 */

/** A connection of the person's own: one card in the AI sheet. "extra": the one a build's extras bring (lib/extra-ai.ts). */
export type ConnectionId = "anthropic" | "openrouter" | "openai" | "other" | "local" | "device" | "gemini" | "fal" | "extra";

/** What runs on this device without anybody's key. */
export type LocalEngine = "rules" | "browser" | "picture-model" | "text-model";

/** What a connection can do. A job that needs a connection names one skill. */
export type Skill = "words" | "sees" | "edits" | "cuts" | "text-numbers" | "picture-numbers";

/**
 * What goes to a connection when it does the job.
 *   text      the words at hand (a caption);
 *   question  what the person typed, once, on their press;
 *   lines     the question and the words kept about some of their pictures;
 *   pictures  the pictures themselves;
 *   typed     everything typed into search, as it is typed.
 */
export type Sends = "text" | "question" | "lines" | "pictures" | "typed";

/**
 * How "out is asked" is met for a job.
 *   click  every use is a press beside a line saying what leaves: the press is the yes;
 *   once   a stored yes, per connection and per kind of thing sent.
 */
export type Asks = "click" | "once";

export type JobId =
  | "read-words"
  | "same-picture"
  | "pool-score"
  | "reply-memory"
  | "picture-numbers"
  | "sentence-numbers"
  | "translate"
  | "describe"
  | "pick"
  | "plan"
  | "caption"
  | "edit-picture"
  | "cut-out";

export type Group = "device-only" | "device-first" | "needs-ai";

export interface JobSpec {
  group: Group;
  /** Engines on this device that can do it, best first. */
  local: readonly LocalEngine[];
  /** What a connection must be able to do, where a connection may do it at all. */
  skill?: Skill;
  sends?: Sends;
  asks?: Asks;
  /** Only the connection the person picked for this job does it: a key is never borrowed for it. */
  picked?: boolean;
  /** Connections tried first among those that can, before the person's own order. */
  first?: readonly ConnectionId[];
  /** Jobs that share one choice between this device and a connection ("finding"). */
  choice?: "finding";
  /** Other people's words go out with it, so they are scrubbed at the door. */
  scrub?: boolean;
  /** How long one call may take before it is dropped. */
  limitMs: number;
  /** The same for a connection on the person's own computer or network, where a big model on a small machine is slow. Default: limitMs. */
  ownLimitMs?: number;
}

export const JOBS: Record<JobId, JobSpec> = {
  // Stays on this device, always.
  "read-words": { group: "device-only", local: ["rules"], limitMs: 60_000 },
  "same-picture": { group: "device-only", local: ["rules"], limitMs: 5_000 },
  "pool-score": { group: "device-only", local: ["picture-model", "text-model", "rules"], limitMs: 5_000 },
  "reply-memory": { group: "device-only", local: ["picture-model", "text-model"], limitMs: 1_000 },
  // This device first, a connection when the person chose it.
  "picture-numbers": { group: "device-first", local: ["picture-model"], skill: "picture-numbers", sends: "pictures", asks: "once", choice: "finding", limitMs: 30_000 },
  "sentence-numbers": { group: "device-first", local: ["picture-model", "text-model"], skill: "text-numbers", sends: "typed", asks: "once", choice: "finding", limitMs: 1_000 },
  // Gemini answers small text jobs first where its key is here: cheap and quick.
  translate: { group: "device-first", local: ["browser"], skill: "words", sends: "text", asks: "click", first: ["gemini"], limitMs: 20_000 },
  // Needs a connection.
  describe: { group: "needs-ai", local: [], skill: "sees", sends: "pictures", asks: "once", picked: true, scrub: true, limitMs: 60_000, ownLimitMs: 300_000 },
  pick: { group: "needs-ai", local: [], skill: "words", sends: "lines", asks: "once", scrub: true, limitMs: 10_000 },
  plan: { group: "needs-ai", local: [], skill: "words", sends: "question", asks: "once", limitMs: 10_000 },
  caption: { group: "needs-ai", local: [], skill: "words", sends: "lines", asks: "once", scrub: true, limitMs: 10_000 },
  "edit-picture": { group: "needs-ai", local: [], skill: "edits", sends: "pictures", asks: "click", limitMs: 120_000 },
  "cut-out": { group: "needs-ai", local: [], skill: "cuts", sends: "pictures", asks: "click", limitMs: 120_000 },
};

export const JOB_IDS = Object.keys(JOBS) as JobId[];

/** A paid connection working on more than this many things at once shows an estimate first. */
export const BULK = 5;
