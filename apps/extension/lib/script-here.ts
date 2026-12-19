/**
 * "Is this script running here, from this copy of the add-on?" The worker
 * asks before putting a script into an open tab (lib/reinject.ts). Only a
 * live copy can answer: one an update cut off no longer hears the worker.
 */
export const SCRIPT_HERE_MESSAGE = "gonnakeepthis/script-here";

interface Runtime {
  onMessage: {
    addListener(cb: (message: unknown) => Promise<unknown> | undefined): void;
    removeListener(cb: (message: unknown) => Promise<unknown> | undefined): void;
  };
}

/** Answers for `script` (its built path, "/content-scripts/reddit.js"). Returns the way to stop. */
export function answerHere(runtime: Runtime, script: string): () => void {
  const onMessage = (message: unknown) => {
    const m = message as { type?: unknown; script?: unknown } | null;
    return m?.type === SCRIPT_HERE_MESSAGE && m.script === script ? Promise.resolve(true) : undefined;
  };
  runtime.onMessage.addListener(onMessage);
  return () => runtime.onMessage.removeListener(onMessage);
}
