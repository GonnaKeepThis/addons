/**
 * The ordered sections, named the same everywhere (library, popup, sidebar),
 * each with its "why is this here" in a few words.
 */
export const SECTION_TEXT = {
  here: { title: "From this page", hint: "kept from the page you are on" },
  recent: { title: "Recent", hint: "what you sent last" },
  new: { title: "Just kept", hint: "new in the last two days" },
  "go-to": { title: "Your go-tos", hint: "what you use most; lately counts more" },
  rest: { title: "Everything else", hint: "newest first" },
  like: { title: "Like this", hint: "the same picture, kept as another file" },
  page: { title: "From the same post", hint: "kept from the same post or page" },
  place: { title: "From the same place", hint: "the same community or site" },
  tags: { title: "Shares a tag", hint: "most shared tags first" },
} as const;
