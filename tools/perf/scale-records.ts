/**
 * The records of a large made-up library, the same every run: a mix of
 * stills, GIFs and videos as a heavy keeper would have after importing a
 * hoard and using the picker for a year. Plain data, no imports, so the same
 * function runs in Node (unit-speed benchmarks) and inside an extension page
 * (seeding IndexedDB). The files themselves are drawn by the seeder.
 */

/** What kind of file record `i` stands for: about 65% stills, 25% GIFs, 10% videos. */
export function scaleKind(i: number): "still" | "gif" | "video" {
  const r = (i * 37) % 20;
  return r < 13 ? "still" : r < 18 ? "gif" : "video";
}

/** A stored record in the current shape (`schemaVersion`), for picture `i` of `n`. `now` in ms. */
export function scaleRecord(i: number, n: number, now: number, schemaVersion: number, media: { contentHash: string; mimeType: string; byteSize: number; width: number; height: number }) {
  const words = "sarcasm facepalm disbelief smug wholesome cringe chaos denial applause confusion celebration doubt fail irony agreement eye-roll shock panic deadpan relief side-eye victory".split(" ");
  const subs = ["funny", "gifs", "pics", "ProgrammerHumor", "AskReddit", "europe", "aww", "memes", "reactiongifs", "dankmemes"];
  const sites = ["reddit", "reddit", "reddit", "reddit", "x.com", "discord.com", "web.whatsapp.com"];
  const pick = <T>(a: readonly T[], k: number) => a[Math.abs(k) % a.length]!;
  // Kept over two years, newest first; a quarter came in one import afternoon.
  const imported = i % 4 === 3;
  const createdAt = new Date(imported ? now - 200 * 864e5 - i * 1000 : now - (i / n) * 730 * 864e5).toISOString();
  const kind = scaleKind(i);
  const site = imported ? "file" : pick(sites, i * 7);
  const sub = pick(subs, i * 3);
  // About one in eight was ever sent, a few of them often and lately.
  const used = i % 8 === 0;
  const count = used ? 1 + ((i * 13) % (i < 200 ? 30 : 4)) : 0;
  const recent = used
    ? Array.from({ length: Math.min(count, 20) }, (_, k) => ({
        at: new Date(now - ((i % 90) + k * 3) * 864e5 - (i % 1440) * 6e4).toISOString(),
        site: pick(sites, i + k),
        ...(k % 2 ? { replyTo: `when someone says ${pick(words, i + k)} about ${pick(words, i * k)}` } : {}),
      })).sort((a, b) => a.at.localeCompare(b.at))
    : [];
  const permalink = site === "file" ? `https://files.invalid/hoard/${i}` : `https://www.reddit.com/r/${sub}/comments/${i.toString(36)}/x/`;
  return {
    schemaVersion,
    id: `scale-${i}`,
    contentHash: media.contentHash,
    // As after the background's derive pass: a seeded library is at rest, not catching up.
    perceptualHash: ((i * 2654435761) >>> 0).toString(16).padStart(8, "0") + ((i * 40503) >>> 0).toString(16).padStart(8, "0"),
    createdAt,
    updatedAt: createdAt,
    media: {
      mimeType: media.mimeType,
      byteSize: media.byteSize,
      width: media.width,
      height: media.height,
      animated: kind !== "still",
      ...(kind === "video" ? { durationMs: 2000 + (i % 7) * 1000 } : {}),
      stored: "file",
    },
    source: {
      site,
      permalink,
      originalMediaUrl: site === "file" ? permalink : `https://i.redd.it/${i.toString(36)}.${kind === "gif" ? "gif" : kind === "video" ? "mp4" : "png"}`,
      ...(site === "file" ? {} : { community: sub, author: `user${i % 300}` }),
      nsfw: i % 97 === 0,
    },
    context: imported
      ? { postTitle: `IMG_${String(i).padStart(5, "0")}`, replies: [] }
      : {
          postTitle: `${pick(words, i * 7)} when the ${pick(words, i * 3)} hits ${i}`,
          ...(i % 3 ? { caption: `me after the ${pick(words, i)} meeting` } : {}),
          parentText: `someone said something ${pick(words, i * 5)} in thread ${i}`,
          replies: [`reply ${pick(words, i * 11)}`, `another ${pick(words, i * 13)}`, `lol ${pick(words, i * 29)}`],
          score: (i * 31) % 997,
        },
    sightings:
      i % 25 === 0
        ? [{ source: { site: "reddit", permalink: `https://www.reddit.com/r/${pick(subs, i + 1)}/comments/r${i}/y/`, originalMediaUrl: `https://i.redd.it/r${i}.png`, community: pick(subs, i + 1), nsfw: false }, context: { postTitle: `repost of ${pick(words, i)}`, replies: [] }, seenAt: createdAt }]
        : [],
    user: {
      tags: i % 3 === 0 ? [] : [pick(words, i), ...(i % 2 ? [pick(words, i * 17)] : [])],
      favourite: i % 40 === 0,
      ...(i % 50 === 0 ? { notes: `for when ${pick(words, i * 41)} happens` } : {}),
    },
    ...(i % 2 === 0
      ? { ai: { intents: [pick(words, i * 19)], tags: [pick(words, i * 23), pick(words, i * 43)], description: `a ${kind} of someone looking ${pick(words, i * 31)}`, ...(i % 6 === 0 ? { imageText: `WHEN THE ${pick(words, i).toUpperCase()}` } : {}), provider: "gemini", model: "perf", promptVersion: "tag-v2", enrichedAt: createdAt } }
      : {}),
    usage: { count, ...(recent.length ? { lastUsedAt: recent.at(-1)!.at } : {}), recent },
    // Words read off the picture (schema 14), newest first: the oldest few are still waiting, so the
    // background reader is busy while the numbers are taken, as it is for weeks after a big import.
    ...(i < n - 250 ? { pictureText: { text: i % 3 ? `${pick(words, i * 53).toUpperCase()} WHEN THE ${pick(words, i * 59).toUpperCase()} HITS` : "", reader: "letters-1-eng" } } : {}),
    ...(i % 4 === 1 ? { clock: { tags: createdAt } } : {}),
  };
}
