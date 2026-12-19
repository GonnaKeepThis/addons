import { platform } from "./platform";

/**
 * Access to a user-chosen endpoint (an AI provider, a storage bucket).
 *
 * Firefox also asks for consent to send website content off the device
 * (`data_collection_permissions` in the manifest, Firefox 140+). Everything
 * that leaves the browser is website content: saved images and the comment
 * text captured with them. Chrome has no such prompt; its disclosure lives in
 * the store listing and the privacy policy. The platform layer asks for both
 * (lib/platform/web-extension.ts).
 */

/**
 * Asks for access. Call it synchronously inside a click handler: an `await`
 * before it drops the user gesture and the browser refuses. When access is
 * already granted the browser answers true without a prompt.
 */
export function requestAccess(origins: string[], more: readonly string[] = []): Promise<boolean> {
  // `more`: Firefox's data categories sent besides website content (an extras' target may name some).
  return platform().permissions.request({ origins, dataConsent: more.length ? ["websiteContent", ...more] : true });
}

export async function hasAccess(origins: string[]): Promise<boolean> {
  if (!(await platform().permissions.has({ origins }))) return false;
  return hasDataConsent();
}

/** True outside Firefox, and on Firefox versions without the consent API. */
export function hasDataConsent(): Promise<boolean> {
  return platform().permissions.hasDataConsent();
}
