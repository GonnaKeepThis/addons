import { extras } from "#gk-extras";
import type { PastedCode } from "./extras/types";
import { findLink, joinHash } from "./device-link";

/**
 * Codes people paste: a browser link code, or one a build's extras know
 * (lib/extras/types.ts UiExtras.pasted). Wherever one is pasted (the command
 * bar, the Control Center), it goes to the one place that uses it, so nobody
 * has to find that place first. `path` is an extension page with its address.
 */
export type Pasted = PastedCode;

export function readPasted(text: string): Pasted | undefined {
  const link = findLink(text);
  if (link) return { kind: "link", code: link, label: "Link this device with this code", path: `/options.html#${joinHash(link)}` };
  return extras.ui?.pasted?.(text);
}
