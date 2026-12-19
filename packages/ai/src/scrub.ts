/**
 * Reply context is other people's words. Before it leaves the device,
 * usernames, @handles, emails and links are replaced. Names written in
 * prose stay.
 */
const IDENTIFIERS = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
  [/\bhttps?:\/\/\S+/gi, "[link]"],
  [/(^|[^\w/])\/?u\/[\w-]{2,}/gi, "$1[user]"],
  [/(^|[^\w@])@[\w.-]{2,}/g, "$1[user]"],
] as const;

/** Usernames, handles, emails and links out, before anything leaves the device. */
export function scrubContext(text: string | undefined, max = 2000): string {
  let out = text ?? "";
  for (const [re, by] of IDENTIFIERS) out = out.replace(re, by);
  return out.slice(0, max);
}
