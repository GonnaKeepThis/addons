import { actionAvailability, type EditProviderId, type ExtraEditModels } from "@gonnakeepthis/ai";
import { extraAi, extraAiName } from "../extra-ai";
import type { ConnectionId, JobId, LocalEngine, Sends, Skill } from "./jobs";

/**
 * What resolve() decides from: what this device has, what is connected, what
 * the person chose and what they agreed may leave. Abilities are found on
 * each device; choices travel with settings sync.
 */

/** A model of ours on this device. Only one that passed its test here is "ready". */
export type LocalState =
  | { state: "absent" }
  | { state: "getting-ready" }
  | { state: "ready" }
  /** It failed its test or broke in use; kept so "Check this device" can say why. */
  | { state: "failed"; why: string };

export interface Connection {
  id: ConnectionId;
  /** As the person knows it ("Gemini", "Claude Sonnet 5.5"). */
  name: string;
  skills: readonly Skill[];
  /** It runs on this device or the person's own network: nothing leaves, nothing is asked, nothing is billed. */
  stays: boolean;
  /** ready: its key and the browser's OK are here. Anything else cannot be used on this device now. */
  state: "ready" | "needs-key" | "needs-setup";
}

export interface Facts {
  /** Per-device switches. ai: no connection and no model of ours is used here. models: no model of ours is kept here. */
  off: { ai: boolean; models: boolean };
  local: {
    /** The browser's own translator. */
    translator: boolean;
    pictureModel: LocalState;
    textModel: LocalState;
  };
  /** The person's connections, in their order: what they picked for pictures first, then the rest. */
  connections: readonly Connection[];
  choices: {
    /** Where finding by meaning is done. */
    finding: "auto" | "device" | "yours";
    /** The connection picked for a job. */
    picked: Partial<Record<JobId, ConnectionId>>;
  };
  /** A stored yes: `${connection}:${sends}`. */
  agreed: readonly string[];
}

export const agreedKey = (connection: ConnectionId, sends: Sends) => `${connection}:${sends}`;

const ABSENT: LocalState = { state: "absent" };

export const localReady = (f: Facts, engine: LocalEngine): boolean => {
  if (engine === "rules") return true;
  if (engine === "browser") return f.local.translator;
  if (f.off.ai || f.off.models) return false;
  return (engine === "picture-model" ? f.local.pictureModel : f.local.textModel).state === "ready";
};

/** The connection that tags, as the AI settings have it. */
export interface Tagger {
  id: ConnectionId;
  label: string;
  state: Connection["state"];
}

const PICTURE_NAMES: Record<Exclude<EditProviderId, "extra">, string> = { gemini: "Gemini", fal: "fal", openrouter: "OpenRouter", openai: "OpenAI" };

/** What a picture key can do, from the models the product knows for it. */
function pictureSkills(p: EditProviderId, extra: ExtraEditModels | undefined): Skill[] {
  const out: Skill[] = [];
  if (actionAvailability("ask", [p], undefined, extra).ok) out.push("edits");
  if (actionAvailability("cut-out", [p], undefined, extra).ok) out.push("cuts");
  // The Gemini key also answers in words and turns words and pictures into numbers.
  if (p === "gemini") out.push("words", "text-numbers", "picture-numbers");
  // The extras' connection answers in words and reads pictures too; it tags only where the person picked it.
  if (p === "extra") out.push("words", "sees");
  return out;
}

export interface Known {
  tagger?: Tagger | undefined;
  /** Providers with a picture key here, and "extra" while the extras' connection runs. */
  keyed: readonly EditProviderId[];
  /** The extras' picture models; those of this build's extras when left out. */
  extra?: ExtraEditModels | undefined;
  /** The picture provider the person prefers. */
  prefer?: EditProviderId | undefined;
  translator: boolean;
  local?: Partial<Pick<Facts["local"], "pictureModel" | "textModel">>;
  off?: Partial<Facts["off"]>;
  finding?: Facts["choices"]["finding"];
  agreed?: readonly string[];
}

/**
 * The facts, from what the AI settings and this browser say. Pure: the same
 * on a settings page, in the editor and in the background.
 */
export function factsFrom(k: Known): Facts {
  const extra = "extra" in k ? k.extra : extraAi()?.pictures;
  const picked = actionAvailability("ask", k.keyed, k.prefer, extra);
  const first = picked.ok ? picked.model.provider : undefined;
  const keyed = [...k.keyed].sort((a, b) => Number(b === first) - Number(a === first));
  const connections: Connection[] = keyed.map((p) => ({ id: p, name: p === "extra" ? extraAiName() : PICTURE_NAMES[p], skills: pictureSkills(p, extra), stays: false, state: "ready" }));
  const t = k.tagger;
  if (t) {
    const stays = t.id === "local" || t.id === "device";
    // The browser's built-in model tags, but answers no small text jobs.
    const skills: Skill[] = t.id === "device" ? ["sees"] : ["words", "sees"];
    const same = connections.find((c) => c.id === t.id);
    // One card, two keys' worth of jobs: a picture key that is here keeps working while tagging on the same card waits for something.
    if (same) {
      if (t.state === "ready") Object.assign(same, { skills: [...new Set([...same.skills, ...skills])] });
    } else connections.push({ id: t.id, name: t.label, skills, stays, state: t.state });
  }
  const agreed = [...(k.agreed ?? [])];
  // Switching tagging on, with the browser's OK to reach it, is the yes for sending pictures to it.
  if (t?.state === "ready") agreed.push(agreedKey(t.id, "pictures"));
  return {
    off: { ai: false, models: false, ...k.off },
    local: { translator: k.translator, pictureModel: ABSENT, textModel: ABSENT, ...k.local },
    connections,
    choices: { finding: k.finding ?? "auto", picked: { ...(t ? { describe: t.id } : {}), ...(k.prefer ? { "edit-picture": k.prefer, "cut-out": k.prefer } : {}) } },
    agreed,
  };
}
