/**
 * The words for who added a picture to a shelf (Capture.added), in one place
 * for every surface: pages, the in-page picker and its tiles. Small on purpose, so
 * content scripts can take it without the whole glossary (ui/copy.ts,
 * whose TERMS.addedBy is the capitalised form of `addedBy` here).
 */
export const ADDED_WORDS = {
  /** The person reading. */
  you: "you",
  /** Someone the shelf no longer lists. */
  left: "someone who left",
  /** Before a name, mid-sentence: "added by ana". */
  addedBy: "added by",
  /** Before a day, when nobody is named: "added 3 Dec". */
  added: "added",
} as const;

/** ", added by ana" after a shelf's name, or nothing. */
export const addedByTail = (who: string | undefined): string => (who ? `, ${ADDED_WORDS.addedBy} ${who}` : "");
