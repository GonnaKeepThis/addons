import { isParked } from "./parked";
import { noteProblem, Where } from "./problem-log";
import type { Capture, CaptureContext, CaptureSource } from "@gonnakeepthis/core";
import { cleanProblem, DiaryEvent, type DiaryEntry, type KeepVia, mediaKind } from "@gonnakeepthis/library";
import { DiaryStore } from "@gonnakeepthis/storage-local";
import { z } from "zod";
import { type KeyValueStore, platform } from "./platform";

/**
 * The usage diary (packages/library/src/diary): kept on this device, shown,
 * exported and wiped from Settings > Usage diary. Never synced, never sent.
 *
 * Off by default for store installs. A developer install (loaded unpacked or
 * as a temporary add-on) starts with it on, since that is someone trying the
 * extension out on purpose; the switch says so either way.
 */
export const DiarySettings = z.object({
  /** Unset: on for developer installs, off otherwise. */
  enabled: z.boolean().optional(),
  /** Keep the words of your own searches too. Off unless turned on. */
  searchWords: z.boolean().default(false),
});
export type DiarySettings = z.infer<typeof DiarySettings>;

export const DIARY_KEY = "gonnakeepthis:diary";
export { DIARY_MESSAGE } from "./diary-send";

type Area = Pick<KeyValueStore, "get" | "set">;
const area = (): Area => platform().storage;

export async function loadDiarySettings(storage: Area = area()): Promise<DiarySettings> {
  const parsed = DiarySettings.safeParse((await storage.get(DIARY_KEY))[DIARY_KEY] ?? {});
  return parsed.success ? parsed.data : DiarySettings.parse({});
}

export async function saveDiarySettings(settings: DiarySettings, storage: Area = area()): Promise<void> {
  await storage.set({ [DIARY_KEY]: DiarySettings.parse(settings) });
}

/** "development" for an unpacked or temporary install, "normal" from a store or a signed file. */
export const installType = (): Promise<string | undefined> => platform().system.installType();

export const isOn = (settings: DiarySettings, install: string | undefined) => settings.enabled ?? install === "development";

let store: DiaryStore | undefined;
export const diaryStore = () => (store ??= new DiaryStore());

let state: Promise<{ on: boolean; searchWords: boolean }> | undefined;
let watching = false;

/** Cached; follows the switch live in every extension context. */
function current() {
  if (!watching) {
    watching = true;
    platform().storage.watch([DIARY_KEY], () => {
      state = undefined;
    });
  }
  state ??= Promise.all([loadDiarySettings(), installType()]).then(async ([s, install]) => {
    // On by default for a developer install: written down, so a store or signed
    // build of the same add-on, which shares this storage, keeps recording too.
    if (s.enabled === undefined && isOn(s, install)) await saveDiarySettings({ ...s, enabled: true }).catch(() => undefined);
    // Parked (lib/parked.ts): records nothing, and what it holds stays as it is.
    return { on: !isParked("diary") && isOn(s, install), searchWords: s.searchWords };
  });
  return state;
}

/** Whether the user allowed their own search words in the diary. */
export const diaryKeepsWords = async () => (await current()).searchWords;

/**
 * Writes one event when the diary is on. Never throws and never blocks the
 * thing being recorded: a diary that breaks the tool would measure itself.
 */
export async function record(entry: DiaryEntry, now = new Date()): Promise<void> {
  // Problems go to the problem log whether or not the diary is on (lib/problem-log.ts).
  const problem = problemOf(entry);
  if (problem) void noteProblem(problem);
  try {
    if (!(await current()).on) return;
    const parsed = DiaryEvent.safeParse({ at: now.toISOString(), ...entry });
    if (!parsed.success) {
      console.warn("GonnaKeepThis: diary event dropped", entry.kind, parsed.error.issues[0]);
      return;
    }
    await diaryStore().add(parsed.data);
  } catch (error) {
    console.warn("GonnaKeepThis: diary", error);
  }
}

/** The keep event for a save that just finished (lib/save.ts, lib/keep.ts). */
export function keepEntry(
  via: KeepVia,
  draft: { source: CaptureSource; context: CaptureContext },
  outcome: { ok: true; status: "saved" | "duplicate"; newContext?: boolean } | { ok: false; error: string },
  capture?: Capture,
): DiaryEntry {
  const c = draft.context;
  return {
    kind: "keep",
    via,
    site: draft.source.site.slice(0, 80),
    from: c.parentText ? "comment" : c.postTitle ? "post" : "page",
    ...(draft.source.community ? { community: draft.source.community.slice(0, 80) } : {}),
    ...(capture ? { media: mediaKind(capture.media), stored: capture.media.stored } : {}),
    result: outcome.ok ? outcome.status : "failed",
    ...(outcome.ok && outcome.newContext ? { newContext: true } : {}),
    context: { title: !!c.postTitle, caption: !!c.caption, parent: !!c.parentText, replies: c.replies.length },
    ...(outcome.ok ? {} : { problem: cleanProblem(outcome.error) }),
  };
}

/** The problem in a diary entry, if it holds one: a "problem" event or anything that failed with a reason. */
export function problemOf(entry: DiaryEntry): { where: Where; site?: string; text: string } | undefined {
  const e = entry as { kind: string; where?: string; what?: string; result?: string; problem?: string; site?: string; host?: string };
  const where = (w: string | undefined): Where => {
    const parsed = Where.safeParse(w === "editor" ? "make" : w);
    return parsed.success ? parsed.data : "page";
  };
  const site = e.host ?? e.site;
  if (e.kind === "problem" && e.what) return { where: where(e.where), ...(site ? { site } : {}), text: e.what };
  if (e.result === "failed" && e.problem) return { where: where(e.kind), ...(site ? { site } : {}), text: e.problem };
  return undefined;
}
