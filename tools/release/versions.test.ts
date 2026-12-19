import { describe, expect, it } from "vitest";
import { compareVersions, dailyVersion, isThreePart, lineOfBranch, nextStoreVersion, signedVersions } from "./versions";

describe("outgoing versions", () => {
  it("counts store uploads plainly: the line's .0 first, then the next patch", () => {
    expect(nextStoreVersion("0.1.0", [])).toBe("0.1.0");
    expect(nextStoreVersion("0.1.0", ["0.1.0"])).toBe("0.1.1");
    expect(nextStoreVersion("0.1.1", ["0.1.0", "0.1.1"])).toBe("0.1.2");
    // Another line's uploads don't count.
    expect(nextStoreVersion("0.2.0", ["0.1.0", "0.1.4"])).toBe("0.2.0");
    expect(nextStoreVersion("0.1.0", ["0.1.9", "0.1.10"])).toBe("0.1.11");
  });

  it("puts a daily signed build between uploads, never on a number an upload needs", () => {
    const now = Date.UTC(2026, 11, 19, 10);
    const hour = 8458;
    expect(dailyVersion([], [], now)).toBe(`0.0.0.${hour}`);
    expect(compareVersions(dailyVersion([], [], now), "0.1.0")).toBeLessThan(0);
    const after = dailyVersion(["0.1.0"], [], now);
    expect(after).toBe(`0.1.0.${hour}`);
    expect(compareVersions(after, "0.1.0")).toBeGreaterThan(0);
    expect(compareVersions(after, nextStoreVersion("0.1.0", ["0.1.0"]))).toBeLessThan(0);
  });

  it("never repeats a daily version, even within the hour", () => {
    const now = Date.UTC(2026, 11, 19, 10);
    expect(dailyVersion(["0.1.0"], ["0.1.0.8458"], now)).toBe("0.1.0.8459");
    expect(dailyVersion(["0.1.0"], ["0.1.0.8510", "0.0.0.9999"], now)).toBe("0.1.0.8511");
  });

  it("takes three whole numbers only for the stores", () => {
    expect(isThreePart("0.1.0")).toBe(true);
    expect(isThreePart("0.1.0.8217")).toBe(false);
    expect(isThreePart("0.3")).toBe(false);
    expect(isThreePart("0.03.1")).toBe(false);
    expect(isThreePart("1.0a1")).toBe(false);
  });

  it("compares part by part", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
    expect(compareVersions("0.3", "0.3.0")).toBe(0);
    expect(compareVersions("0.1.0.1", "0.1.0")).toBeGreaterThan(0);
  });

  it("finds nothing signed in a folder that is not there", () => {
    expect(signedVersions("/nonexistent/signed")).toEqual([]);
  });

  it("reads the line from a release branch's name", () => {
    expect(lineOfBranch("release/0.1")).toBe("0.1");
    expect(lineOfBranch("release/0.1-fix")).toBeUndefined();
    expect(lineOfBranch("main")).toBeUndefined();
  });
});
