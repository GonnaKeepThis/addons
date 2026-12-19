/**
 * What was sent in which conversation lately, so the picker does not offer
 * the same reaction again in the same thread or channel. A conversation is
 * the page (host and path, see conversationKey); only a hash of it is kept,
 * never the address, and entries go after a day. Device-local and not part
 * of the library: it is a short-lived courtesy, not a record.
 */
import { type KeyValueStore, updateValue } from "../platform";

export const SENT_HERE_HOURS = 24;
const KEY = "gonnakeepthis:sent-here";
/** Conversations remembered at most; the oldest go first. */
const MAX_CONVERSATIONS = 200;

export interface SentHere {
  /** Item id -> when it was last sent in this conversation, within the last day. */
  recent(conversation: string, now: Date): Promise<Map<string, string>>;
  add(conversation: string, id: string, now: Date): Promise<void>;
}

/** Item id -> ISO time, per conversation hash. */
type Stored = Record<string, Record<string, string>>;

type Area = Pick<KeyValueStore, "get" | "update">;

export function sentHereStore(area: Area): SentHere {
  const read = async () => ((await area.get(KEY))[KEY] as Stored | undefined) ?? {};
  const fresh = (entries: Record<string, string>, now: Date) =>
    Object.entries(entries).filter(([, at]) => now.getTime() - Date.parse(at) < SENT_HERE_HOURS * 3600e3);
  return {
    async recent(conversation, now) {
      const all = await read();
      return new Map(fresh(all[await hashKey(conversation)] ?? {}, now));
    },
    async add(conversation, id, now) {
      const key = await hashKey(conversation);
      // On what is stored at that moment: two tabs can send at once.
      await updateValue(
        KEY,
        (stored) => {
          const all = (stored as Stored | undefined) ?? {};
          const next: Stored = {};
          // Drop what is past the day, keep the newest conversations.
          const kept = Object.entries(all)
            .map(([k, entries]) => [k, Object.fromEntries(fresh(entries, now))] as const)
            .filter(([k, entries]) => k !== key && Object.keys(entries).length)
            .sort((a, b) => latest(b[1]).localeCompare(latest(a[1])))
            .slice(0, MAX_CONVERSATIONS - 1);
          for (const [k, entries] of kept) next[k] = entries;
          next[key] = { ...Object.fromEntries(fresh(all[key] ?? {}, now)), [id]: now.toISOString() };
          return next;
        },
        area,
      );
    },
  };
}

const latest = (entries: Record<string, string>) => Object.values(entries).sort().at(-1) ?? "";

async function hashKey(conversation: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(conversation));
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The conversation a page is: host and path, without the query or hash.
 * A Reddit comment permalink counts as its post's thread.
 */
export function conversationKey(url: URL): string {
  const host = url.hostname.replace(/^www\.|^old\.|^new\./, "");
  let path = url.pathname.replace(/\/+$/, "");
  if (/(^|\.)reddit\.com$/.test(host)) {
    const thread = /^\/r\/[^/]+\/comments\/[^/]+/.exec(path);
    if (thread) path = thread[0];
  }
  return `${host}${path}`.slice(0, 300);
}

/**
 * Moves what was already sent here behind the rest, keeping each group's
 * order: within each section for the sectioned order, or past the first
 * `keepFirst` places for one list.
 */
export function stepAside<T>(list: readonly T[], isSent: (item: T) => boolean, keepFirst = 0): T[] {
  const head = list.slice(0, keepFirst).filter((x) => !isSent(x));
  const sent = list.filter(isSent);
  const tail = list.slice(keepFirst).filter((x) => !isSent(x));
  if (!sent.length) return [...list];
  // Sent ones from the first places go right after them; the rest stay where they were relative to each other.
  return [...head, ...tail.slice(0, keepFirst - head.length), ...sent, ...tail.slice(Math.max(0, keepFirst - head.length))];
}
