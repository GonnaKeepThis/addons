/**
 * Where the selection goes for an arrow key in a grid of `count` items,
 * `columns` wide. `starts`: indexes where a section begins on a new row
 * (the picker's Recent, go-tos...), so rows are counted per section.
 */
export function moveSelection(index: number, key: string, count: number, columns: number, starts: readonly number[] = []): number {
  if (count <= 0) return -1;
  const last = count - 1;
  const at = Math.min(Math.max(index, 0), last);
  if (key === "ArrowRight") return Math.min(at + 1, last);
  if (key === "ArrowLeft") return Math.max(at - 1, 0);
  const rows = layoutRows(count, columns, starts);
  const row = rows.findIndex((r) => at >= r.from && at < r.from + r.length);
  const col = at - rows[row]!.from;
  const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : key === "PageDown" ? 3 : key === "PageUp" ? -3 : 0;
  if (!step) return at;
  const target = rows[Math.min(Math.max(row + step, 0), rows.length - 1)]!;
  if (target === rows[row]) {
    // From the last row, down goes to the last item rather than nowhere.
    return step > 0 ? last : at;
  }
  // A shorter row: its last item.
  return target.from + Math.min(col, target.length - 1);
}

/** The grid's rows: each section starts a new one. */
function layoutRows(count: number, columns: number, starts: readonly number[]): Array<{ from: number; length: number }> {
  const edges = [...new Set([0, ...starts.filter((s) => s > 0 && s < count), count])].sort((a, b) => a - b);
  const rows: Array<{ from: number; length: number }> = [];
  for (let s = 0; s < edges.length - 1; s++) {
    for (let from = edges[s]!; from < edges[s + 1]!; from += columns) rows.push({ from, length: Math.min(columns, edges[s + 1]! - from) });
  }
  return rows;
}
