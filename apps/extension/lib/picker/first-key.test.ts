import { describe, expect, it } from "vitest";
import type { SiteModule } from "../sites";
import { firstKeyNote, matchesPattern } from "./first-key";

const discord = { id: "discord", name: "Discord", matches: ["https://discord.com/*"], script: "/content-scripts/sites.js" } as SiteModule;
const x = { id: "x", name: "X", matches: ["*://*.x.com/*"], script: "/content-scripts/sites.js" } as SiteModule;
const youtube = { id: "youtube", name: "YouTube", matches: ["https://www.youtube.com/*"], script: "/content-scripts/video.js" } as SiteModule;

describe("matchesPattern", () => {
  it("reads scheme, host and path", () => {
    expect(matchesPattern("https://discord.com/*", "https://discord.com/channels/1/2")).toBe(true);
    expect(matchesPattern("https://discord.com/*", "http://discord.com/")).toBe(false);
    expect(matchesPattern("https://discord.com/*", "https://discord.example/")).toBe(false);
    expect(matchesPattern("*://*.x.com/*", "https://x.com/home")).toBe(true);
    expect(matchesPattern("*://*.x.com/*", "https://mobile.x.com/home")).toBe(true);
    expect(matchesPattern("*://*.x.com/*", "https://x.com.example/")).toBe(false);
    expect(matchesPattern("https://app.slack.com/client/*", "https://app.slack.com/other")).toBe(false);
    expect(matchesPattern("nonsense", "https://x.com/")).toBe(false);
  });
});

describe("firstKeyNote", () => {
  it("offers to turn the site on where there is one", () => {
    const note = firstKeyNote("https://discord.com/channels/1", [discord, x], "⌥⇧K");
    expect(note.site).toEqual({ id: "discord", name: "Discord" });
    expect(note.text).toContain("Turn Discord on");
  });
  it("offers no site whose script does not hear the keys", () => {
    expect(firstKeyNote("https://www.youtube.com/watch?v=1", [youtube]).site).toBeUndefined();
  });
  it("says how long it lasts elsewhere", () => {
    const note = firstKeyNote("https://example.org/", [discord, x], "⌥⇧K");
    expect(note.site).toBeUndefined();
    expect(note.text).toContain("until it reloads");
  });
});
