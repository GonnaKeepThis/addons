/** A failure's words, kept as a fragment for logs and reports, shown as a sentence on their own: "The site did not let…". */
export const asSentence = (words: string): string => {
  const t = words.trim();
  if (!t) return t;
  const first = t[0]!.toUpperCase() + t.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};
