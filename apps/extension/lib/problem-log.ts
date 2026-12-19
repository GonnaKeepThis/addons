import { z } from "zod";
import { type KeyValueStore, platform } from "./platform";

/**
 * Problems this device noticed, kept on this device only, so a problem
 * report can say what went wrong even when nothing showed on screen.
 *
 * Never synced, never exported, never sent by itself: it leaves only inside
 * a report the person reads and sends from the Control Center, Help. Each
 * line is scrubbed before it is written (no addresses, paths, emails, keys)
 * and names a site only by its common name ("WhatsApp"), never its address.
 */
export const PROBLEM_LOG_KEY = "gonnakeepthis:problems";
export const MAX_PROBLEMS = 30;
export const MAX_DAYS = 7;
const DAY_MS = 86_400_000;

/**
 * Where it happened: a part of the add-on, or a name a build's extras log
 * under (lower-case words and dashes; entries they logged earlier read back
 * the same way).
 */
export const Where = z.union([
  z.enum(["background", "page", "keep", "picker", "library", "folder", "sync", "ai", "make", "import", "shortcut"]),
  z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
]);
export type Where = z.infer<typeof Where>;

const Problem = z.object({
  /** ISO time of the latest occurrence. */
  at: z.string(),
  where: Where,
  site: z.string().max(40).optional(),
  text: z.string().max(200),
  /** How many times it happened; repeats fold into one line. */
  n: z.number().int().positive().default(1),
});
export type NoticedProblem = z.infer<typeof Problem>;

/** Hosts people will recognise, by the name they know. Anything else is "a site". */
const SITE_NAMES: Array<[RegExp, string]> = [
  [/(^|\.)reddit\.com$|^redd\.it$|^reddit$/, "Reddit"],
  [/(^|\.)whatsapp\.com$/, "WhatsApp"],
  [/(^|\.)discord(app)?\.com$/, "Discord"],
  [/(^|\.)slack\.com$/, "Slack"],
  [/(^|\.)(x|twitter)\.com$/, "X"],
  [/(^|\.)telegram\.org$/, "Telegram"],
  [/(^|\.)bsky\.app$|^bluesky$/, "Bluesky"],
  [/(^|\.)github\.com$/, "GitHub"],
  [/(^|\.)(facebook|messenger)\.com$/, "Messenger"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)mail\.google\.com$/, "Gmail"],
  [/^import$/, "your files"],
  [/^extension$/, "GonnaKeepThis"],
];

/** "web.whatsapp.com" -> "WhatsApp"; an unknown host -> "a site". */
export function siteLabel(hostOrSite: string | undefined): string | undefined {
  if (!hostOrSite) return undefined;
  const h = hostOrSite.toLowerCase().replace(/^www\./, "");
  return SITE_NAMES.find(([re]) => re.test(h))?.[1] ?? "a site";
}

/**
 * Takes out what could name a person, a place or a secret: addresses,
 * emails, file paths, long tokens and keys, multi-part host names.
 * `secrets` are exact strings known to be private (a folder's name, a
 * bucket, an endpoint), each replaced by what it is.
 */
export function scrub(text: string, secrets: Array<[string, string]> = []): string {
  let out = text;
  for (const [secret, name] of secrets) if (secret && secret.length >= 3) out = out.split(secret).join(name);
  return out
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<address>")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/(?:[A-Za-z]:\\|~\/|\/(?:Users|home|private|var|tmp|mnt|Volumes)\/)[^\s"')]*/g, "<path>")
    .replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+){2,}\.[a-z]{2,}\b/gi, "<host>")
    .replace(/\b(?:sk|pk|rk|AIza|AQ|gkt|ya29)[-_.][\w.-]{8,}/g, "<key>")
    .replace(/[A-Za-z0-9_+/=-]{24,}/g, "<token>")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseProblems(value: unknown, now = Date.now()): NoticedProblem[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((p) => Problem.safeParse(p))
    .flatMap((r) => (r.success ? [r.data] : []))
    .filter((p) => now - Date.parse(p.at) < MAX_DAYS * DAY_MS);
}

/** Adds one problem to a list: a repeat of the latest same line folds into it. Newest first, capped. */
export function addProblem(list: NoticedProblem[], p: { where: Where; site?: string | undefined; text: string }, now = new Date()): NoticedProblem[] {
  const text = scrub(p.text).slice(0, 200);
  if (!text) return list;
  const site = siteLabel(p.site);
  const same = list.findIndex((q) => q.where === p.where && q.text === text && q.site === site);
  const entry: NoticedProblem = { at: now.toISOString(), where: p.where, ...(site ? { site } : {}), text, n: same >= 0 ? list[same]!.n + 1 : 1 };
  const rest = same >= 0 ? list.filter((_, i) => i !== same) : list;
  return [entry, ...rest].slice(0, MAX_PROBLEMS);
}

type Area = Pick<KeyValueStore, "get" | "update">;
const area = (): Area => platform().storage;

export async function loadProblems(storage: Area = area(), now = Date.now()): Promise<NoticedProblem[]> {
  return parseProblems((await storage.get([PROBLEM_LOG_KEY]))[PROBLEM_LOG_KEY], now);
}

/** Notes a problem. Never throws, never blocks what failed; added to what is stored at that moment, so two at once both stay. */
export function noteProblem(p: { where: Where; site?: string | undefined; text: string }, storage: Area = area()): Promise<void> {
  return storage
    .update(PROBLEM_LOG_KEY, (got) => ({ [PROBLEM_LOG_KEY]: addProblem(parseProblems(got[PROBLEM_LOG_KEY]), p) }))
    .then(
      () => undefined,
      () => undefined,
    );
}

/** Uncaught errors and rejections of an extension page or the worker. Never a web page's own. */
export function watchUncaught(where: "background" | "page", target: { addEventListener: typeof globalThis.addEventListener } = globalThis): void {
  const short = (e: unknown) => {
    const err = e instanceof Error ? e : undefined;
    const file = err?.stack?.match(/\/([\w.-]+\.js):\d+/)?.[1];
    const msg = err ? `${err.name}: ${err.message}` : String(e);
    return file ? `${msg} (${file})` : msg;
  };
  target.addEventListener("error", (ev) => void noteProblem({ where, text: short((ev as ErrorEvent).error ?? (ev as ErrorEvent).message) }));
  target.addEventListener("unhandledrejection", (ev) => void noteProblem({ where, text: short((ev as PromiseRejectionEvent).reason) }));
}
