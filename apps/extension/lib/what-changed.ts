/**
 * "What changed" after an update: one quiet line in the library, from the
 * repository's CHANGELOG.md, the one list of changes the store notes and the
 * website are made from. The worker notes the update; the library shows the
 * line until it is closed. Nothing is fetched: the notes ship inside the
 * build, and a build without the file says nothing.
 *
 * CHANGELOG.md: one section per release line, a "## 0.4" heading (anything
 * after the line on that heading, "(unreleased)" or a date, is ignored), then
 * "- " lines, the first one the headline. A fix release of a line (0.4.1) has
 * no line of its own to say: only a new line speaks.
 */

/** The update the worker noticed: the version now running and the one before. */
export const UPDATED_KEY = "gonnakeepthis:updated";
/** The release line whose line was closed. */
export const UPDATED_SEEN_KEY = "gonnakeepthis:updated-seen";

export interface Updated {
  version: string;
  from: string;
  at: string;
}

/** The release line of a version: "0.4" of 0.4.2 or of a daily build's 0.4.0.8266. */
export const lineOf = (version: string): string => version.split(".").slice(0, 2).join(".");

/** The lines of one release line's section, without their bullets. */
export function notesFor(changelog: string, version: string): string[] {
  const lines = changelog.split(/\r?\n/);
  const escaped = lineOf(version).replace(/[.]/g, "\\.");
  const start = lines.findIndex((l) => new RegExp(`^##\\s+\\[?v?${escaped}(\\.\\d+)?\\]?(\\s|\\(|$)`).test(l));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    const bullet = /^\s*[-*]\s+(.*\S)\s*$/.exec(line);
    if (bullet) out.push(bullet[1]!.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`(.+?)`/g, "$1"));
  }
  return out;
}

const parts = (v: string) => lineOf(v).split(".").map((n) => Number.parseInt(n, 10) || 0);

/** Whether an update is worth a line: a newer release line, never a fix release, a daily build or a step back. */
export function isNewRelease(from: string | undefined, to: string): boolean {
  if (!from) return false;
  const [a, b] = [parts(from), parts(to)];
  for (let i = 0; i < 2; i++) if ((b[i] ?? 0) !== (a[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0);
  return false;
}
