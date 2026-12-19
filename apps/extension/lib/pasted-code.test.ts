import { describe, expect, it } from "vitest";
import { readPasted } from "./pasted-code";

describe("pasted codes", () => {
  it("sends a link code to its one place, and nothing else anywhere", () => {
    expect(readPasted("here: gkt-link:AbC_-1 ok")).toMatchObject({ kind: "link", code: "gkt-link:AbC_-1", path: "/options.html#join-sync?code=gkt-link%3AAbC_-1" });
    expect(readPasted("funny cat")).toBeUndefined();
  });
});
