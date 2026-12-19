import { describe, expect, it } from "vitest";
import { codeFromHash, decodeLink, encodeLink, findLink, joinHash, LinkError, randomPhrase } from "./device-link";

const settings = {
  preset: "r2" as const,
  endpoint: "https://acct.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "memes",
  prefix: "gonnakeepthis/",
  pathStyle: true,
  accessKeyId: "id",
  secretAccessKey: "secret",
  autoSyncMinutes: 15,
  encrypt: true,
  from: "Firefox on Mac",
};

describe("device link", () => {
  it("round-trips with the phrase, even through a chat that wrapped it", async () => {
    const code = await encodeLink(settings, "mango-tractor-velvet-42");
    const wrapped = `here you go: ${code.slice(0, 40)}\n${code.slice(40)} cheers`;
    expect(findLink(wrapped)).toBe(code);
    expect(await decodeLink(wrapped, "mango-tractor-velvet-42")).toEqual(settings);
  });
  it("refuses a wrong phrase and junk", async () => {
    const code = await encodeLink(settings, "right");
    await expect(decodeLink(code, "wrong")).rejects.toBeInstanceOf(LinkError);
    await expect(decodeLink("gkt-other:abc", "x")).rejects.toThrow(/not a link code/);
  });
  it("makes phrases of words", () => {
    expect(randomPhrase()).toMatch(/^[a-z]+(-[a-z]+){5}$/);
  });
});

describe("join hash", () => {
  it("carries a pasted code to the settings page and back", () => {
    const code = "gkt-link:AbC_-123";
    expect(joinHash()).toBe("join-sync");
    expect(codeFromHash(`#${joinHash(code)}`)).toBe(code);
    expect(codeFromHash("#join-sync")).toBeUndefined();
    expect(codeFromHash("#connect-sync?code=gkt-link:x")).toBeUndefined();
  });
});
