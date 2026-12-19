/**
 * Checks a model's lettering by reading the result on the device: the words
 * the user put in quotes should be there, and erased text should be gone.
 */

interface Line {
  text: string;
  /** How sure the reader was, 0..100. */
  confidence?: number;
  box: { x: number; y: number; w: number; h: number };
}

/** The words in double quotes ("…", “…”, „…“, «…») of a request. */
export function wantedPhrases(fields: Record<string, string>): string[] {
  const text = [fields.prompt, fields.instead].filter(Boolean).join("\n");
  return [...text.matchAll(/["“„«]([^"“”„«»\n]{1,80})["”“»]/g)].map((m) => m[1]!.trim()).filter((p) => words(p).length > 0);
}

/** Lowercase words without accents or punctuation, so DIDN'T matches didnt. */
export function words(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter(Boolean);
}

const overlaps = (a: Line["box"], b: Line["box"]) => Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y);

/**
 * What is wrong with the lettering, said plainly, or undefined when it reads right.
 * `areas`: where the change was asked for (shares); "all" reads the whole picture.
 */
export function letteringProblem(
  lines: readonly Line[],
  check: { want: readonly string[] } | { gone: ReadonlyArray<Line["box"]> },
  areas: ReadonlyArray<Line["box"]> | "all" = "all",
): string | undefined {
  if ("gone" in check) {
    const left = lines.find((l) => check.gone.some((g) => overlaps(g, l.box)) && words(l.text).some((w) => w.length > 2));
    return left ? `Some lettering is still there: "${left.text}".` : undefined;
  }
  const near = areas === "all" ? lines : lines.filter((l) => areas.some((a) => overlaps(a, l.box)));
  const read = new Set(near.flatMap((l) => words(l.text)));
  for (const phrase of check.want) {
    const want = words(phrase);
    if (want.every((w) => read.has(w))) continue;
    // The line that shares most words with the phrase is what the model wrote instead.
    // Only a line that is plainly a try at the phrase counts as a misspelling. Reading
    // nothing proves nothing: signs, neon and slanted letters often don't read on the device.
    const best = [...near].sort((a, b) => score(b.text, want) - score(a.text, want))[0];
    if (best && score(best.text, want) * 2 >= want.length && (best.confidence ?? 100) >= 70) return `It reads "${best.text}", not "${phrase}".`;
  }
  return undefined;
}

function score(text: string, want: readonly string[]): number {
  const got = words(text);
  return want.filter((w) => got.some((g) => g === w || (g.length > 2 && (g.startsWith(w.slice(0, 3)) || w.startsWith(g.slice(0, 3)))))).length;
}
