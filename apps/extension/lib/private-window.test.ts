import { describe, expect, it } from "vitest";
import { privateHere } from "./private-window";

describe("private windows", () => {
  const worker = (yes: boolean) => async () => yes;
  it("changes nothing in a normal window or in Chrome", async () => {
    expect(await privateHere({ firefox: true, inIncognitoContext: false, workerPrivate: worker(false) })).toBe("normal");
    expect(await privateHere({ firefox: false, inIncognitoContext: true, workerPrivate: worker(false) })).toBe("normal");
  });
  it("knows a Firefox private window's page is apart from the library", async () => {
    expect(await privateHere({ firefox: true, inIncognitoContext: true, workerPrivate: worker(false) })).toBe("apart");
  });
  it("knows when every window is private, the worker's too", async () => {
    expect(await privateHere({ firefox: true, inIncognitoContext: true, workerPrivate: worker(true) })).toBe("always-private");
  });
  it("takes a worker that does not answer for a normal one", async () => {
    expect(await privateHere({ firefox: true, inIncognitoContext: true, workerPrivate: () => Promise.reject(new Error("gone")) })).toBe("apart");
  });
});
