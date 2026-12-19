import { describe, expect, it } from "vitest";
import { findKymSlug, isKymPage, KYM_INDEX, kymPageUrl, memeReference, normalizeMemeName } from "./kym";

describe("KnowYourMeme links", () => {
  it("bundles the Wikidata index", () => {
    expect(KYM_INDEX.size).toBeGreaterThan(1000);
    expect(KYM_INDEX.source).toMatch(/CC0/);
  });

  it("normalises names the way models write them", () => {
    expect(normalizeMemeName("The “This Is Fine” Dog meme")).toBe("this is fine dog");
    expect(normalizeMemeName("Pokémon")).toBe("pokemon");
    expect(normalizeMemeName("Me & the boys")).toBe("me and the boys");
  });

  it("resolves well-known memes to their pages", () => {
    expect(findKymSlug("Distracted Boyfriend")).toBe("distracted-boyfriend");
    expect(findKymSlug("this is fine")).toBe("this-is-fine");
    expect(findKymSlug("Hide the Pain Harold meme")).toBe("hide-the-pain-harold");
    expect(findKymSlug("Woman Yelling at a Cat")).toBe("woman-yelling-at-a-cat");
  });

  it("tries the parts of a name with a parenthetical or an alias", () => {
    expect(findKymSlug("Man Looking at Other Woman (Distracted Boyfriend)")).toBe("distracted-boyfriend");
    expect(findKymSlug("Some nonsense / Trollface")).toBe("trollface");
  });

  it("prefers a meme over a person or a thing with the same name", () => {
    // "Doge" is both the meme and an alias of the Dogecoin item.
    expect(findKymSlug("Doge")).toBe("doge");
  });

  it("falls back to a search link it marks as unverified", () => {
    expect(memeReference("Definitely Not A Meme 12345")).toEqual({
      url: "https://knowyourmeme.com/search?q=Definitely%20Not%20A%20Meme%2012345",
      verified: false,
    });
    expect(memeReference("Bad Luck Brian")).toEqual({ url: "https://knowyourmeme.com/memes/bad-luck-brian", verified: true });
  });

  it("keeps slashes in nested slugs", () => {
    expect(kymPageUrl("people/kitboga")).toBe("https://knowyourmeme.com/memes/people/kitboga");
    expect(isKymPage(kymPageUrl("people/kitboga"))).toBe(true);
    expect(isKymPage("https://knowyourmeme.com/search?q=x")).toBe(false);
  });
});
