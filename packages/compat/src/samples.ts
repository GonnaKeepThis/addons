/**
 * The richest records each kind of item can hold, in today's shape. The
 * fixture maker cuts each one down to what an older schema could store
 * (by parsing it with that version's own schema, taken from git) and saves
 * the result as that version's saved library. When the record gains a
 * field, add it here too, so the next version's fixtures carry it.
 *
 * Every value is something the extension could really have written: real
 * hashes of the files in fixtures/files, ISO times, shares between 0 and 1.
 */

/** Tiny real files. Their SHA-256 is each record's contentHash. */
export const FILES = {
  // A 1x1 GIF.
  gif: { mime: "image/gif", base64: "R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" },
  // A 1x1 PNG.
  png: { mime: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" },
  // Not a playable video: the library never decodes a file to open it, only checks its hash.
  mp4: { mime: "video/mp4", base64: "AAAAGGZ0eXBtcDQyAAAAAG1wNDJpc29tAAAACGZyZWU=" },
  // A second GIF, for a made picture (different bytes, different hash).
  gif2: { mime: "image/gif", base64: "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" },
} as const;
export type FileId = keyof typeof FILES;

export interface Sample {
  /** Fixture file name part: v<NN>-<kind>.json */
  kind: string;
  /** First schema version that could hold this kind of item. */
  since: number;
  file: FileId;
  /** Record in today's shape (schemaVersion is set per version). */
  record: (hashes: Record<FileId, string>) => Record<string, unknown>;
}

const T0 = "2026-11-27T10:00:00.000Z";
const T1 = "2026-11-27T12:30:00.000Z";
const T2 = "2026-11-28T09:15:00.000Z";

const redditSource = {
  site: "reddit",
  permalink: "https://www.reddit.com/r/reactiongifs/comments/abc123/when_the_build_passes/kx1/",
  originalMediaUrl: "https://i.redd.it/abc123.gif",
  author: "someone",
  community: "reactiongifs",
  nsfw: false,
};

const redditContext = {
  postTitle: "When the build passes on the first try",
  caption: "me every time",
  mediaText: "man nodding slowly",
  parentText: "Did you test it?",
  above: ["Shipping on a Friday, bold move", "Release thread"],
  postText: "Post your deploy stories",
  flair: "Humor",
  replies: ["lmao", "this is the one"],
  score: 1234,
};

const fullAi = {
  intents: ["approval", "smug"],
  tags: ["nodding", "satisfied"],
  description: "A man nodding slowly with a satisfied look.",
  imageText: "",
  meme: { name: "Satisfied nod", confidence: 0.8, referenceUrl: "https://knowyourmeme.com/memes/satisfied-nod" },
  provider: "anthropic",
  model: "claude-haiku",
  promptVersion: "3",
  enrichedAt: T1,
};

const usage = {
  count: 3,
  lastUsedAt: T2,
  recent: [
    { at: T1, site: "reddit", replyTo: "Did you test it?", query: "nodding guy" },
    { at: T2, site: "web.whatsapp.com" },
  ],
};

const sighting = {
  source: { ...redditSource, permalink: "https://www.reddit.com/r/memes/comments/def456/same_gif/", community: "memes" },
  context: { postTitle: "Same gif, other place", replies: [] },
  seenAt: T1,
};

export const SAMPLES: Sample[] = [
  {
    kind: "minimal",
    since: 1,
    file: "png",
    record: (h) => ({
      id: "fx-minimal",
      contentHash: h.png,
      createdAt: T0,
      updatedAt: T0,
      media: { mimeType: "image/png", byteSize: 70, animated: false },
      source: { site: "reddit", permalink: "https://www.reddit.com/r/pics/comments/min/", originalMediaUrl: "https://i.redd.it/min.png" },
      context: {},
      user: {},
      usage: {},
    }),
  },
  {
    kind: "reddit-gif",
    since: 1,
    file: "gif",
    record: (h) => ({
      id: "fx-reddit-gif",
      contentHash: h.gif,
      perceptualHash: "f0e1d2c3b4a59687",
      pictureText: { text: "WHEN THE BUILD PASSES", reader: "letters-1-eng" },
      createdAt: T0,
      updatedAt: T2,
      media: { mimeType: "image/gif", byteSize: 43, width: 1, height: 1, durationMs: 1200, animated: true, stored: "file", originalFoundAt: T1 },
      source: redditSource,
      context: redditContext,
      sightings: [sighting],
      user: { tags: ["yes", "build"], favourite: true, notes: "the good one", notForAi: true },
      ai: fullAi,
      usage,
      clock: { favourite: T1, notes: T1, notForAi: T2, ai: T1, file: T1, source: T0, context: T0, perceptualHash: T0, pictureText: T1, tags: T1 },
      added: { by: "user-fixture-1", at: T1 },
    }),
  },
  {
    kind: "link-only",
    since: 4,
    file: "mp4",
    record: (h) => ({
      id: "fx-link-only",
      contentHash: h.mp4,
      createdAt: T0,
      updatedAt: T1,
      media: { mimeType: "video/mp4", byteSize: 32, width: 640, height: 360, durationMs: 4000, animated: true, stored: "link", sourceGoneAt: T2 },
      source: { site: "web", permalink: "https://example.com/post/1", originalMediaUrl: "https://example.com/media/1.mp4", community: "example.com", nsfw: true },
      context: { mediaText: "a clip" },
      user: { tags: ["clip"] },
      usage: { count: 0 },
    }),
  },
  {
    kind: "import",
    since: 1,
    file: "png",
    record: (h) => ({
      id: "fx-import",
      contentHash: h.png,
      createdAt: T1,
      updatedAt: T1,
      media: { mimeType: "image/png", byteSize: 70, width: 1, height: 1, animated: false },
      source: { site: "import", permalink: "file:///Memes/reactions/nope.png", originalMediaUrl: "file:///Memes/reactions/nope.png", community: "Memes/reactions" },
      context: { postTitle: "nope" },
      pictureText: { text: "", reader: "letters-1-eng" },
      user: { tags: ["reactions"] },
      usage: { count: 1, lastUsedAt: T2 },
    }),
  },
  {
    kind: "made-gif",
    since: 6,
    file: "gif2",
    record: (h) => ({
      id: "fx-made-gif",
      contentHash: h.gif2,
      createdAt: T2,
      updatedAt: T2,
      media: { mimeType: "image/gif", byteSize: 43, width: 1, height: 1, durationMs: 800, animated: true },
      source: redditSource,
      context: { postTitle: "When the build passes on the first try" },
      user: { tags: ["cut"] },
      usage: {},
      made: {
        fromId: "fx-reddit-gif",
        madeAt: T2,
        recipe: {
          startMs: 100,
          endMs: 900,
          fps: 15,
          width: 320,
          speed: 1,
          direction: "boomerang",
          plays: 0,
          colors: 128,
          dither: true,
          crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
          cropKeys: [
            { atMs: 100, x: 0.1, y: 0.1, w: 0.5, h: 0.5, ease: "glide" },
            { atMs: 900, x: 0.4, y: 0.4, w: 0.5, h: 0.5, ease: "cut", tracked: true },
          ],
          captions: [
            { text: "SHIP IT", position: "bottom", size: 0.12, style: "meme", startMs: 100, endMs: 900 },
            { text: "lifted", position: "top", y: 0.2, x: 0.3, size: 0.08, style: "plain", color: "#112233" },
          ],
          erase: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.1, ink: "light" }],
          stickers: [{ emoji: "🔥", x: 0.5, y: 0.5, size: 0.2, startMs: 200, endMs: 600 }],
          areas: [{ x: 0.6, y: 0.6, w: 0.2, h: 0.2, effect: "pixelate", startMs: 0, endMs: 500 }],
          format: "video",
        },
      },
      clock: { made: T2, tags: T2 },
    }),
  },
  {
    kind: "made-still",
    since: 9,
    file: "png",
    record: (h) => ({
      id: "fx-made-still",
      contentHash: h.png,
      createdAt: T2,
      updatedAt: T2,
      media: { mimeType: "image/png", byteSize: 70, width: 1, height: 1, animated: false },
      source: redditSource,
      context: {},
      user: {},
      usage: {},
      made: {
        fromId: "fx-reddit-gif",
        madeAt: T2,
        recipe: { startMs: 0, endMs: 0, fps: 1, width: 1, speed: 1, direction: "forward", plays: 1, colors: 256, dither: false, captions: [], stickers: [], format: "image" },
      },
    }),
  },
  {
    kind: "ai-edited",
    since: 8,
    file: "gif2",
    record: (h) => ({
      id: "fx-ai-edited",
      contentHash: h.gif2,
      createdAt: T2,
      updatedAt: T2,
      media: { mimeType: "image/gif", byteSize: 43, width: 1, height: 1, animated: false },
      source: redditSource,
      context: {},
      user: { tags: ["edited"], favourite: false },
      usage: {},
      edited: {
        fromIds: ["fx-reddit-gif", "fx-import"],
        names: ["boss", ""],
        mode: "together",
        marks: [{ input: 0, letter: "A", x: 0.1, y: 0.2, w: 0.3, h: 0.4 }],
        action: "change-caption",
        fields: { caption: "new words" },
        template: "Put @1 into @2 with {{caption}}",
        prompt: "Put picture 1 into picture 2 with new words",
        provider: "gemini",
        model: "gemini-2.5-flash-image",
        params: { aspectRatio: "1:1", seed: 7, fast: true },
        costUsd: 0.039,
        editedAt: T2,
      },
      clock: { edited: T2 },
    }),
  },
];
