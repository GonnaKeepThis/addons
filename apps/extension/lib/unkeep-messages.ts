/** The unkeep messages, apart from lib/unkeep.ts so content scripts do not bundle the library code. */
export const UNKEEP_MESSAGE = "gonnakeepthis/unkeep";
export const UNKEEP_UNDO_MESSAGE = "gonnakeepthis/unkeep-undo";

export type UnkeepResponse = { ok: true } | { ok: false; error: string };
