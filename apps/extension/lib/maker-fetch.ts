import { readThread, threadJsonUrl, videoFromPost, vReddItId, type ThreadJson } from "@gonnakeepthis/adapter-reddit";
import type { CaptureContext, CaptureSource } from "@gonnakeepthis/core";
import { downloadMedia, redditVideoFile } from "./save";

/** A video (or GIF) for the GIF maker, with where it came from. */
export interface MakerInput {
  file: Blob;
  source: CaptureSource;
  context: CaptureContext;
  /** A short name for the editor's title bar. */
  title?: string;
}

export type Fetched = { ok: true; input: MakerInput } | { ok: false; error: string; needsAccess?: string };

const REDDIT_POST = /^https?:\/\/(?:[a-z]+\.)?reddit\.com\/(?:r\/[^/]+\/)?comments\/[a-z0-9]+/i;
const REDDIT_SHARE = /^https?:\/\/(?:www\.)?reddit\.com\/r\/[^/]+\/s\/[a-z0-9]+/i;
const looksLikeVideo = (b: Blob) => !b.type.startsWith("text/") && b.size > 0;

/**
 * A Reddit post's video: the thread JSON (with the user's Reddit cookies, as
 * logged-out JSON is refused) gives the file and the conversation; a bare
 * v.redd.it address goes straight to the files.
 */
export async function fetchRedditVideo(address: string, fetchFn: typeof fetch = fetch): Promise<Fetched> {
  let id = vReddItId(address);
  let files: string[] = [];
  let source: CaptureSource | undefined;
  let context: CaptureContext = { replies: [] };
  let title: string | undefined;
  if (!id) {
    try {
      const response = await fetchFn(threadJsonUrl(address), { credentials: "include" });
      if (!response.ok) return { ok: false, error: `Reddit answered ${response.status} for that post. Open it in a tab and try from the GIF button there.` };
      const target = readThread((await response.json()) as ThreadJson);
      const video = videoFromPost(target?.post as never);
      if (!target || !video) return { ok: false, error: "That post has no Reddit video." };
      id = video.id;
      files = video.files;
      title = target.post.title;
      context = target.context;
      source = {
        site: "reddit",
        permalink: target.permalink,
        originalMediaUrl: video.files[0] ?? address,
        ...(target.post.subreddit ? { community: target.post.subreddit } : {}),
        ...(target.post.author ? { author: target.post.author } : {}),
        nsfw: target.nsfw,
        ...(target.closed === undefined ? {} : { closed: target.closed }),
      };
    } catch (e) {
      return { ok: false, error: `Could not read that post: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  if (!id) return { ok: false, error: "That post has no Reddit video." };
  // A GIF has no sound: the picture file alone.
  const got = await redditVideoFile(id, files, fetchFn, { sound: false });
  if (!("file" in got)) return { ok: false, error: "Reddit did not hand over a file for this video." };
  return {
    ok: true,
    input: {
      file: got.file,
      source: source ?? { site: "reddit", permalink: `https://v.redd.it/${id}`, originalMediaUrl: got.url, nsfw: false },
      context,
      ...(title ? { title } : {}),
    },
  };
}

/** Which origin a direct link needs access to, as a match pattern. */
export const originPattern = (address: string) => {
  const u = new URL(address);
  return `${u.protocol}//${u.hostname}/*`;
};

/**
 * Any address: a Reddit post or v.redd.it link, or a direct video/GIF file.
 * `page` is the page the video was found on, kept as the item's permalink.
 */
export async function fetchForMaker(address: string, page?: string, fetchFn: typeof fetch = fetch): Promise<Fetched> {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return { ok: false, error: "That is not a web address." };
  }
  const href = url.toString();
  if (REDDIT_SHARE.test(href)) {
    // Share links (reddit.com/r/x/s/abc) redirect to the post.
    const landed = await fetchFn(href, { credentials: "include" }).then((r) => r.url).catch(() => "");
    return REDDIT_POST.test(landed) ? fetchRedditVideo(landed, fetchFn) : { ok: false, error: "Could not open that share link. Paste the post's own address." };
  }
  if (vReddItId(href) || REDDIT_POST.test(href)) return fetchRedditVideo(href, fetchFn);
  const got = await downloadMedia(href, fetchFn);
  if (!got.ok) return got.blocked ? { ok: false, error: got.error, needsAccess: originPattern(href) } : { ok: false, error: got.error };
  if (!looksLikeVideo(got.file)) return { ok: false, error: "That address is a web page, not a video. Right-click the video itself instead." };
  const permalink = page && /^https?:/.test(page) ? page : href;
  return {
    ok: true,
    input: {
      file: got.file,
      source: { site: "web", permalink, originalMediaUrl: href, community: new URL(permalink).hostname.replace(/^www\./, ""), nsfw: false },
      context: { replies: [] },
      title: decodeURIComponent(url.pathname.split("/").pop() ?? "") || url.hostname,
    },
  };
}
