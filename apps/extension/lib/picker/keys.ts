/**
 * One key handler for every picker (in-page, popup, sidebar): arrows move the
 * selection through the sectioned grid, the rest comes from the key map
 * (ui/keymap.ts). Each picker only says what it can do where it is open.
 */
import { type ItemAction, actionFor } from "../../ui/keymap";
import { moveSelection } from "./grid";
import type { PickerPlace } from "./tile";

export type PickerKey = { move: number } | { act: Exclude<ItemAction, "favourite" | "unkeep"> };

interface KeyEventLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
}

interface Grid {
  /** The selected index, -1 for none. */
  selected: number;
  count: number;
  columns: number;
  /** Indexes where a section starts on a new row. */
  starts: readonly number[];
}

const MOVES = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"]);

/**
 * What a key press in a picker asks for, or undefined to leave it to the
 * search box (typing, the caret, and ⌘/Ctrl+C on selected words). Arrows
 * always move through the tiles, as in a chat app's GIF or emoji picker.
 */
export function pickerKey(e: KeyEventLike, grid: Grid, place: Pick<PickerPlace, "opens" | "file">, field?: { selectionStart: number | null; selectionEnd: number | null }): PickerKey | undefined {
  if (e.isComposing || grid.count <= 0) return undefined;
  if (MOVES.has(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
    return { move: moveSelection(grid.selected, e.key, grid.count, grid.columns, grid.starts) };
  }
  // ⌘/Ctrl+C with words selected in the search box copies those words, as anywhere else.
  if (e.key.toLowerCase() === "c" && field && field.selectionStart !== field.selectionEnd) return undefined;
  const action = actionFor("picker", e);
  if (!action || action === "favourite" || action === "unkeep") return undefined;
  if ((action === "open" && !place.opens) || (action === "file" && !place.file)) return undefined;
  return { act: action };
}
