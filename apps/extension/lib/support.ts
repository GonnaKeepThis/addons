/** The one address for questions, problems and anything else. */
export const SUPPORT_ADDRESS = "support@gonnakeepthis.dev";

/**
 * The longest mailto link handed to the browser. Mail apps and the OS cut or
 * refuse longer ones (some at about 2000 characters), so a longer report goes
 * by the clipboard instead.
 */
export const MAILTO_MAX = 1900;

const SUBJECT = "GonnaKeepThis problem report";
/** The body of the mail when the report itself is too long for a link. */
export const PASTE_BODY = "The full report is on the clipboard. Paste it here.";

const mailto = (body: string) => `mailto:${SUPPORT_ADDRESS}?subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(body)}`;

/**
 * A mail to the support address for the person's own mail app to send. The
 * report is written out in it when the link stays short enough; otherwise the
 * body asks them to paste it, and `whole` is false so the caller copies the
 * report first.
 */
export const reportMail = (text: string): { href: string; whole: boolean } => {
  const full = mailto(text);
  return full.length <= MAILTO_MAX ? { href: full, whole: true } : { href: mailto(PASTE_BODY), whole: false };
};
