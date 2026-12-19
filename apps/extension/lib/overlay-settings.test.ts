import { describe, expect, it } from "vitest";
import { overlayShown, parseOverlay, siteForUrl, toggled, withSite } from "./overlay-settings";

describe("overlay settings", () => {
  it("defaults to shown everywhere and survives junk", () => {
    expect(parseOverlay(undefined)).toEqual({ enabled: true, hiddenOn: [] });
    expect(parseOverlay({ enabled: "nope" })).toEqual({ enabled: true, hiddenOn: [] });
    expect(overlayShown(parseOverlay(undefined), "reddit")).toBe(true);
  });

  it("hides per site, and showing a site turns the master switch back on", () => {
    const hidden = withSite(parseOverlay(undefined), "reddit", false);
    expect(overlayShown(hidden, "reddit")).toBe(false);
    expect(overlayShown(hidden, "bluesky")).toBe(true);
    const back = withSite({ enabled: false, hiddenOn: ["reddit"] }, "reddit", true);
    expect(back).toEqual({ enabled: true, hiddenOn: [] });
  });

  it("the shortcut brings hidden buttons back on their site, else flips the master switch", () => {
    expect(toggled({ enabled: true, hiddenOn: ["reddit"] }, "reddit")).toEqual({ enabled: true, hiddenOn: [] });
    expect(toggled({ enabled: false, hiddenOn: [] }, "reddit")).toEqual({ enabled: true, hiddenOn: [] });
    expect(toggled({ enabled: true, hiddenOn: [] }, "reddit")).toEqual({ enabled: false, hiddenOn: [] });
    expect(toggled({ enabled: true, hiddenOn: ["reddit"] }, undefined)).toEqual({ enabled: false, hiddenOn: ["reddit"] });
  });

  it("maps pages to sites", () => {
    expect(siteForUrl("https://www.reddit.com/r/x/")).toBe("reddit");
    expect(siteForUrl("https://old.reddit.com/")).toBe("reddit");
    expect(siteForUrl("https://reddit.com/")).toBe("reddit");
    expect(siteForUrl("https://notreddit.com/")).toBeUndefined();
    expect(siteForUrl("https://bsky.app/profile/a")).toBe("bluesky");
    expect(siteForUrl("https://example.com/")).toBeUndefined();
    expect(siteForUrl(undefined)).toBeUndefined();
  });
});
