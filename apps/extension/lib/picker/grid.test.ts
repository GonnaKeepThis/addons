import { describe, expect, it } from "vitest";
import { moveSelection } from "./grid";

describe("moveSelection", () => {
  // 10 items, 4 columns:  0 1 2 3 / 4 5 6 7 / 8 9
  it("moves within the grid and stops at the edges", () => {
    expect(moveSelection(0, "ArrowRight", 10, 4)).toBe(1);
    expect(moveSelection(0, "ArrowLeft", 10, 4)).toBe(0);
    expect(moveSelection(1, "ArrowDown", 10, 4)).toBe(5);
    expect(moveSelection(5, "ArrowUp", 10, 4)).toBe(1);
    expect(moveSelection(1, "ArrowUp", 10, 4)).toBe(1);
    expect(moveSelection(9, "ArrowRight", 10, 4)).toBe(9);
  });

  it("drops into a short last row at its last item", () => {
    expect(moveSelection(7, "ArrowDown", 10, 4)).toBe(9);
    expect(moveSelection(9, "ArrowDown", 10, 4)).toBe(9);
  });

  it("handles empty and out-of-range input", () => {
    expect(moveSelection(0, "ArrowDown", 0, 4)).toBe(-1);
    expect(moveSelection(-1, "ArrowRight", 3, 4)).toBe(1);
    expect(moveSelection(0, "PageDown", 30, 4)).toBe(12);
  });

  // Sections start new rows: Recent 0 1 / go-tos 2 3 4 5 / 6 / rest 7 8 9
  it("counts rows per section", () => {
    const starts = [2, 7];
    expect(moveSelection(1, "ArrowDown", 10, 4, starts)).toBe(3);
    expect(moveSelection(3, "ArrowDown", 10, 4, starts)).toBe(6);
    expect(moveSelection(6, "ArrowDown", 10, 4, starts)).toBe(7);
    expect(moveSelection(9, "ArrowUp", 10, 4, starts)).toBe(6);
    expect(moveSelection(5, "ArrowUp", 10, 4, starts)).toBe(1);
    expect(moveSelection(9, "ArrowDown", 10, 4, starts)).toBe(9);
  });
});
