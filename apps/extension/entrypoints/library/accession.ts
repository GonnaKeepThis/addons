/**
 * Catalogue numbers, as on a museum's index cards: "No. 7F3A". Read from the
 * picture's content hash, never stored, so the same picture carries the same
 * number on every device, for good, whatever else is kept or unkept.
 */
export const accessionLabel = (contentHash: string) => `No. ${contentHash.slice(0, 4).toUpperCase()}`;
