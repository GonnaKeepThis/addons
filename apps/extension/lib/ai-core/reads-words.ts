import { extraAi } from "../extra-ai";
import type { Capture } from "@gonnakeepthis/core";
import { judge, type ReadSource, type Verdict } from "./reads";

/**
 * The words for what an AI did or did not read, the same on the picture
 * card, in a keep's AI panel, in the library's Show entries and under the
 * tools in Make. Only ever shown while an AI that is somewhere else is
 * connected: with none, there is nothing to say and nothing is drawn.
 */

/** The connected AI that reads keeps somewhere else, and the sources switched on for it. */
export interface ReadingAi {
  /** As the person knows it: "Gemini Flash". */
  name: string;
  reads: readonly string[];
}

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Claude",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  openai: "OpenAI",
  ollama: "Ollama",
  "chrome-builtin": "This device",
};

/** Who read a keep, by the provider id stored with the reading; the extras' connection by its own. */
export const readerName = (provider: string): string => {
  const x = extraAi();
  return x?.reader === provider ? x.name : (PROVIDER_NAMES[provider] ?? "AI");
};

/** "3 Dec", with the year when it is not this one. */
export function shortDate(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** "chats are off", "forum.example is off". */
const isOff = (s: ReadSource): string => (s.id === "chats" ? "chats are off" : s.id === "files" ? "your files are off" : `${s.name} is off`);
/** "a chat", "one of your files", "forum.example". */
const fromWhere = (s: ReadSource): string => (s.id === "chats" ? "from a chat" : s.id === "files" ? "one of your files" : `from ${s.name}`);
const thatOff = (s: ReadSource): string => (s.id === "chats" ? "chats are off" : s.id === "files" ? "your files are off" : s.id.startsWith("site:") ? "that source is off" : `${s.name} is off`);

/** The picture card's AI row: who read this, or why nobody did. */
export function aiFact(c: Capture, ai: ReadingAi | undefined, now = Date.now()): string | undefined {
  if (!ai) return undefined;
  // A reading from before the mark is still said: the mark stops what comes after, it takes nothing back.
  if (c.user.notForAi) return c.ai ? `not for AI · ${readerName(c.ai.provider)} read it ${shortDate(c.ai.enrichedAt, now)}` : "not for AI · you marked it";
  if (c.ai) return `${readerName(c.ai.provider)} read it · ${shortDate(c.ai.enrichedAt, now)}`;
  const v = judge(c, ai.reads);
  if (v.read) return "not read yet";
  return v.why === "closed" ? "not read · from a private place" : `not read · ${isOff(v.source)}`;
}

/** What the AI panel of a keep says under its tags, in a sentence. */
export function aiLine(c: Capture, ai: ReadingAi | undefined, now = Date.now()): { text: string; verdict: Verdict } | undefined {
  if (!ai) return undefined;
  const verdict = judge(c, ai.reads);
  if (!verdict.read && verdict.why === "marked") {
    const at = c.clock?.notForAi;
    const before = c.ai ? ` ${readerName(c.ai.provider)} read it on ${shortDate(c.ai.enrichedAt, now)}, before that.` : "";
    return { text: `You marked it not for AI${at ? ` on ${shortDate(at, now)}` : ""}. Nothing about it is sent.${before}`, verdict };
  }
  if (c.ai) return { text: `Read by ${readerName(c.ai.provider)} on ${shortDate(c.ai.enrichedAt, now)}.`, verdict };
  if (verdict.read) return { text: "Not read yet.", verdict };
  if (verdict.why === "closed") return { text: "Not read. It is from a place only invited people can see.", verdict };
  return { text: `Not read. It is ${fromWhere(verdict.source)}, and ${thatOff(verdict.source)}.`, verdict };
}

/** The toolbar window's line on a site kept from whose source is off: "Gemini doesn't read your 30 keeps from forum.example." */
export function notReadHere(name: string, count: number, source: ReadSource): string {
  const where = source.id === "chats" ? "chats" : source.name;
  return `${name} doesn't read your ${count === 1 ? "one keep" : `${count.toLocaleString("en")} keeps`} from ${where}.`;
}

/** After an import whose source is off: "Gemini doesn't read these: your files are off." */
export const notReadThese = (name: string, source: ReadSource): string => `${name} doesn't read these: ${isOff(source)}.`;

/** "Reddit", "Reddit and Bluesky", "Reddit, Bluesky and 2 more". */
export function namesLine(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" and ");
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** The first level of the reading list, as one line: what is read, and how much is not. */
export function readsLine(rows: readonly { name: string; on: boolean }[]): string {
  const on = rows.filter((r) => r.on).map((r) => r.name);
  const off = rows.length - on.length;
  const reads = on.length ? `Reads keeps from ${namesLine(on)}` : "Reads no keeps by itself";
  return off ? `${reads} · ${off} ${off === 1 ? "source" : "sources"} off` : reads;
}

/** "about 2 cents", "about $1.60"; undefined when the model's price is not known. */
export function aboutCost(usd: number | undefined): string | undefined {
  if (usd === undefined || !Number.isFinite(usd)) return undefined;
  if (usd < 0.005) return "under a cent";
  if (usd < 1) {
    const cents = Math.max(1, Math.round(usd * 100));
    return `about ${cents} ${cents === 1 ? "cent" : "cents"}`;
  }
  return `about $${usd.toFixed(2)}`;
}

/** The library's Show entries about reading; `waiting` are the keeps queued to be read. */
export type ReadShow = "marked" | "waiting" | "unread" | `read:${string}`;

export function showLabel(show: ReadShow): string {
  if (show === "marked") return "Not for AI";
  if (show === "waiting") return "Waiting to be read";
  if (show === "unread") return "Not read by AI";
  return `Read by ${readerName(show.slice(5))}`;
}

/** Whether a keep belongs to a Show entry. */
export function inShow(c: Capture, show: ReadShow, waiting: ReadonlySet<string>): boolean {
  if (show === "marked") return c.user.notForAi === true;
  if (show === "waiting") return waiting.has(c.id) && !c.user.notForAi;
  if (show === "unread") return !c.ai && !c.user.notForAi;
  return c.ai?.provider === show.slice(5);
}

/** The Show entries there is something for: what was marked, what waits, what was never read, and one per provider that read something. */
export function showEntries(captures: readonly Capture[], waiting: ReadonlySet<string>): ReadShow[] {
  const providers = [...new Set(captures.map((c) => c.ai?.provider).filter((p): p is string => !!p))].sort();
  const all: ReadShow[] = ["marked", "waiting", "unread", ...providers.map((p) => `read:${p}` as const)];
  return all.filter((s) => captures.some((c) => inShow(c, s, waiting)));
}
