import type { DiaryEntry } from "@gonnakeepthis/library";

/**
 * The diary message content scripts send (the picker's sessions and
 * problems). Kept apart from lib/diary.ts so page scripts do not bundle the
 * diary's database code.
 */
export const DIARY_MESSAGE = "gonnakeepthis/diary";

/** The worker validates it and records it if the diary is on. */
export function sendDiary(send: (message: unknown) => Promise<unknown>, entry: DiaryEntry): void {
  void send({ type: DIARY_MESSAGE, event: entry }).catch(() => undefined);
}
