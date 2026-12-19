import { describe, expect, it } from "vitest";
import { letteringProblem, wantedPhrases, words } from "./lettering";

const line = (text: string, y = 0.8) => ({ text, box: { x: 0.1, y, w: 0.8, h: 0.1 } });

describe("lettering", () => {
  it("takes the quoted words of a request", () => {
    expect(wantedPhrases({ prompt: 'make the sign say "OPEN 24/7" and add a cat' })).toEqual(["OPEN 24/7"]);
    expect(wantedPhrases({ instead: "a sign saying “didn't touch it”" })).toEqual(["didn't touch it"]);
    expect(wantedPhrases({ prompt: "make it darker" })).toEqual([]);
  });
  it("ignores case and punctuation", () => {
    expect(words("AND YOU DIDN'T TOUCH IT!")).toEqual(["and", "you", "didnt", "touch", "it"]);
    expect(letteringProblem([line("AND YOU DIDNT TOUCH IT")], { want: ["and you didn't touch it"] })).toBeUndefined();
  });
  it("says what it read when a word is off", () => {
    expect(letteringProblem([line("WHEN THE BUILD", 0.05), line("AND YOU DIDNT TOUH IT")], { want: ["didn't touch it"] })).toBe(
      'It reads "AND YOU DIDNT TOUH IT", not "didn\'t touch it".',
    );
    // Nothing read, or something unrelated, or an unsure read: no alarm.
    expect(letteringProblem([], { want: ["open"] })).toBeUndefined();
    expect(letteringProblem([line("OCT 14 1995")], { want: ["be kind"] })).toBeUndefined();
    expect(letteringProblem([{ ...line("AND YOU DIDNT TOUH IT"), confidence: 55 }], { want: ["didn't touch it"] })).toBeUndefined();
  });
  it("only reads inside the changed part when there is one", () => {
    const sign = { x: 0.1, y: 0.75, w: 0.8, h: 0.2 };
    expect(letteringProblem([line("OPEM", 0.05)], { want: ["open"] }, [sign])).toBeUndefined();
    expect(letteringProblem([line("OPEM", 0.8)], { want: ["open"] }, [sign])).toBe('It reads "OPEM", not "open".');
  });
  it("finds lettering left behind a clean-up", () => {
    expect(letteringProblem([line("STILL HERE")], { gone: [{ x: 0, y: 0.7, w: 1, h: 0.3 }] })).toBe('Some lettering is still there: "STILL HERE".');
    expect(letteringProblem([line("TOP", 0.05)], { gone: [{ x: 0, y: 0.7, w: 1, h: 0.3 }] })).toBeUndefined();
  });
});
