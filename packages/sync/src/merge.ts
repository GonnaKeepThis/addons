import { type Capture, mergeRecords } from "@gonnakeepthis/core";

export { mergeSet, same } from "@gonnakeepthis/core";

/**
 * Three-way merge of one capture: `base` is the copy both sides had at the
 * last sync, `local` and `remote` are the copies now. Field by field, see
 * mergeRecords in core for the rules.
 */
export function mergeCapture(base: Capture | undefined, local: Capture, remote: Capture): Capture {
  return mergeRecords(base, local, remote);
}
