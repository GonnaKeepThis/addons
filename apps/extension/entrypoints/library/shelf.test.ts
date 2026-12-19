import { describe, expect, it } from "vitest";
import { shelfAddress } from "./shelf";

describe("shelfAddress", () => {
  it("reads the shelf an address names", () => {
    expect(shelfAddress("?shelf=abc")).toEqual({ id: "abc" });
    expect(shelfAddress("")).toEqual({ id: undefined });
    expect(shelfAddress("?q=cats")).toEqual({ id: undefined });
  });

  it("opens the shelf an older address names, never the own library, and writes the address in today's words", () => {
    expect(shelfAddress("?pack=abc")).toEqual({ id: "abc", address: "?shelf=abc" });
    expect(shelfAddress("?id=7&pack=a%20b")).toEqual({ id: "a b", address: "?id=7&shelf=a+b" });
  });

  it("prefers today's word when an address has both", () => {
    expect(shelfAddress("?shelf=new&pack=old")).toEqual({ id: "new", address: "?shelf=new" });
  });
});
