import { extras } from "#gk-extras";
import type { ExtraAi, ExtraAiHere } from "./extras/types";
import { platform } from "./platform";

/**
 * The AI connection a build's extras bring beside the person's own keys
 * (lib/extras/types.ts ExtraAi), or undefined in a build without one. Read
 * when asked, never while modules load.
 */
export const extraAi = (): ExtraAi | undefined => extras.ai?.connection;

/** The stored keys it is judged from; none without it. */
export const extraAiKeys = (): readonly string[] => extraAi()?.keys ?? [];

/** Where it stands on this device, read from what this device keeps; undefined without it, or where it doesn't show. */
export async function extraAiHere(): Promise<ExtraAiHere | undefined> {
  const x = extraAi();
  if (!x) return undefined;
  return x.here(await platform().storage.get([...x.keys]));
}

/** Its name, for lines that name a connection. */
export const extraAiName = (): string => extraAi()?.name ?? "The other AI";

/** Tells it a call to it failed; nothing without it, and never throws. */
export async function extraAiFailed(error: unknown): Promise<void> {
  await extraAi()
    ?.failed?.(error)
    .catch(() => undefined);
}
