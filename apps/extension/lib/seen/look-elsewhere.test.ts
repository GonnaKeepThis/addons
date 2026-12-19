import { describe, expect, it } from "vitest";
import { type Facts, lookFor, places, sharedLine } from "./look-elsewhere";

const f = (texts: string[], over: Partial<Facts> = {}): Facts => ({ texts, ...over });

describe("lookFor", () => {
  const library = [
    f(["Michael stares at the camera", "when the standup runs long"], { community: "DunderMifflin" }),
    f(["Jim stares at the camera"], { community: "DunderMifflin" }),
    f(["a cat judging you"], { community: "cats" }),
    f(["another cat on the table"], { community: "cats" }),
    f(["the standup that never ends"], { community: "ProgrammerHumor" }),
  ];

  it("takes the words most of the picked share, the rarer the better, and the community most came from", () => {
    const look = lookFor([library[0]!, library[1]!], library);
    expect(look.community).toBe("DunderMifflin");
    expect(look.words).toContain("stares");
    expect(look.words).toContain("camera");
    // "standup" is on one of the two only; a word half of them have still counts.
    expect(look.words.length).toBeLessThanOrEqual(3);
    expect(look.words).not.toContain("the");
  });

  it("puts a shared name and the person's own tags first", () => {
    const picked = [f(["a long title about things"], { name: "Distracted Boyfriend", tags: ["jealous"] })];
    expect(lookFor(picked, library).words.slice(0, 2)).toEqual(["distracted", "boyfriend"]);
    expect(lookFor(picked, library).words).toContain("jealous");
  });

  it("reads through accents and leaves numbers and filler out", () => {
    const look = lookFor([f(["Ceaușescu la balcon în 1989, lol"])], library);
    expect(look.words).toEqual(["ceausescu", "balcon"]);
  });

  it("names no community when the picked come from all over", () => {
    expect(lookFor([library[0]!, library[2]!, library[4]!], library).community).toBeUndefined();
    expect(lookFor([], library)).toEqual({ words: [] });
  });

  it("says what they share", () => {
    const picked = [library[0]!, library[1]!];
    expect(sharedLine(picked, lookFor(picked, library))).toBe("2 of your 2 came from r/DunderMifflin, and most of them share these words.");
    expect(sharedLine([f([])], { words: [] })).toBe("Nothing to go on yet. Type a few words.");
  });
});

describe("places", () => {
  it("writes each site's own search address", () => {
    const list = places({ words: ["nu se poate", "deadpan"], community: "okbuddyromania" });
    expect(list.map((p) => p.id)).toEqual(["reddit-community", "reddit", "giphy", "tenor", "images"]);
    expect(list[0]!.url).toBe("https://www.reddit.com/r/okbuddyromania/search/?q=nu%20se%20poate%20deadpan&restrict_sr=1&type=media");
    expect(list[2]!.url).toBe("https://giphy.com/search/nu-se-poate-deadpan");
    expect(list[3]!.url).toBe("https://tenor.com/search/nu-se-poate-deadpan-gifs");
    expect(list.every((p) => p.url.startsWith("https://"))).toBe(true);
  });

  it("offers nothing without words, and a community's month when that is all there is", () => {
    expect(places({ words: [] })).toEqual([]);
    expect(places({ words: [" "], community: "pics" }).map((p) => p.url)).toEqual(["https://www.reddit.com/r/pics/top/?t=month"]);
  });
});
