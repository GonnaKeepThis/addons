/**
 * Scrubs recorded Reddit HTML and thread JSON before they become fixtures:
 * usernames become user1, user2..., account ids and avatars are replaced,
 * scripts, nonces and session tokens are dropped, and in JSON the fields
 * that describe the logged-in viewer (votes, saves) are reset. The structure
 * and media URLs stay as recorded.
 *
 *   tsx tools/live/scrub.ts <in.html|in.json> <out>
 */
import { readFileSync, writeFileSync } from "node:fs";

export function scrubHtml(html: string): string {
  const names = new Map<string, string>();
  const alias = (name: string) => {
    if (/^(user\d+|\[deleted\]|AutoModerator)$/.test(name)) return name;
    if (!names.has(name)) names.set(name, `user${names.size + 1}`);
    return names.get(name)!;
  };
  for (const m of html.matchAll(/\bauthor="([^"]+)"/g)) alias(m[1]!);
  for (const m of html.matchAll(/\/user\/([A-Za-z0-9_-]{3,20})/g)) alias(m[1]!);
  for (const m of html.matchAll(/\bu\/([A-Za-z0-9_-]{3,20})/g)) alias(m[1]!);

  let out = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")
    .replace(/\snonce="[^"]*"/g, "")
    .replace(/\b(author-id|user-id)="t2_[^"]*"/g, '$1="t2_redacted"')
    .replace(/\b(avatar|icon|snoovatar-src|user-avatar)="https:\/\/(?:styles|i)\.redd(?:itmedia\.com|\.it)\/[^"]*"/g, '$1="https://www.redditstatic.com/avatars/defaults/v2/avatar_default_0.png"')
    // Profile pictures point at the user's profile; any of them identifies the account.
    .replace(/https:\/\/[^"\s]*(?:profileIcon|snoovatar)[^"\s]*/g, "https://www.redditstatic.com/avatars/defaults/v2/avatar_default_0.png")
    .replace(/\b(csrf[_-]?token|modhash|session[_-]?id|loid|token)="[^"]*"/gi, '$1="redacted"')
    // Device and session ids inside URLs and JSON attributes.
    .replace(/\b(\w*(?:loid|session_id|token|modhash)\w*)=[^&"\s]+/gi, "$1=redacted")
    .replace(/(\w*(?:loid|session_id|token|modhash)\w*&quot;:&quot;)[^&]+/gi, "$1redacted");
  // Longest names first, so "bob" never eats part of "bobby".
  for (const [name, replacement] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, "g"), replacement);
  }
  return out;
}

/** Fields that describe the viewer, or moderation details, rather than the thread. */
const VIEWER_FIELDS: Record<string, unknown> = {
  likes: null,
  saved: false,
  clicked: false,
  visited: false,
  hidden: false,
  modhash: "",
  author_flair_text: null,
  author_flair_richtext: [],
  author_flair_template_id: null,
  author_flair_css_class: null,
  awarders: [],
  mod_reports: [],
  user_reports: [],
  approved_by: null,
  banned_by: null,
  mod_note: null,
  mod_reason_by: null,
};

export function scrubJson(text: string): string {
  const names = new Map<string, string>();
  const alias = (name: string) => {
    if (/^(user\d+|\[deleted\]|AutoModerator)$/.test(name)) return name;
    if (!names.has(name)) names.set(name, `user${names.size + 1}`);
    return names.get(name)!;
  };
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) {
      if (key in VIEWER_FIELDS) out[key] = VIEWER_FIELDS[key];
      else if (key === "author" && typeof v === "string") out[key] = alias(v);
      else if (key === "author_fullname" && typeof v === "string") out[key] = "t2_redacted";
      else out[key] = walk(v);
    }
    return out;
  };
  let out = JSON.stringify(walk(JSON.parse(text)), null, 1);
  for (const m of out.matchAll(/\bu\/([A-Za-z0-9_-]{3,20})/g)) alias(m[1]!);
  for (const [name, replacement] of [...names].sort((a, b) => b[0].length - a[0].length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, "g"), replacement);
  }
  return `${out}\n`;
}

if (process.argv[1]?.endsWith("scrub.ts")) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: tsx tools/live/scrub.ts <in.html|in.json> <out>");
    process.exit(1);
  }
  const text = readFileSync(input, "utf8");
  writeFileSync(output, input.endsWith(".json") ? scrubJson(text) : scrubHtml(text));
}
