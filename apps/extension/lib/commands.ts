/**
 * The command bar's matching: one list of things to do, shown as you type.
 * Every word typed must start a word of the label or its keywords; label
 * hits rank first. Pure, so it is tested on its own.
 */
export interface Command {
  id: string;
  label: string;
  group: "Do" | "Show" | "Settings";
  keywords?: string;
  hint?: string;
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function matchCommands<C extends Command>(commands: readonly C[], query: string): C[] {
  const q = words(query);
  if (!q.length) return [...commands];
  const scored: { c: C; score: number; i: number }[] = [];
  commands.forEach((c, i) => {
    const label = words(c.label);
    const extra = words(c.keywords ?? "");
    let score = 0;
    for (const w of q) {
      if (label.some((l) => l.startsWith(w))) score += 2;
      else if (extra.some((k) => k.startsWith(w))) score += 1;
      else return;
    }
    scored.push({ c, score, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.c);
}
