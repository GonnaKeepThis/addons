import { describe, expect, it } from "vitest";
import { accessionLabel } from "./accession";

describe("catalogue numbers", () => {
  it("come from the content hash: same picture, same number", () => {
    expect(accessionLabel("7f3a" + "0".repeat(60))).toBe("No. 7F3A");
  });
});
