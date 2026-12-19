/**
 * Reddit-hosted videos (v.redd.it) as files the GIF maker can read. The
 * player streams HLS, which a <video> element cannot play everywhere, but
 * Reddit keeps the picture track as one MP4 next to the stream:
 * `fallback_url` in the thread JSON, the file named in the HLS playlist's
 * EXT-X-MAP, or by its conventional names (CMAF_720.mp4, DASH_720.mp4).
 * The picture track has no sound, which a GIF does not need.
 */

const V_REDD_IT = /^https?:\/\/(?:v|packaged-media)\.redd\.it\/(?:link\/[a-z0-9]+\/asset\/)?([a-z0-9]+)(?:[/?#]|$)/i;

/**
 * The video id in any v.redd.it address (the post link, a playlist, a file,
 * Reddit's packaged MP4s). A video in a comment plays from
 * v.redd.it/link/<post>/asset/<id>/: its own id is the asset's.
 */
export function vReddItId(url: string | undefined): string | undefined {
  const id = url ? V_REDD_IT.exec(url)?.[1] : undefined;
  return id && id !== "link" ? id : undefined;
}

/** The one address that stands for a Reddit video, whichever file or stream of it the page shows. */
export const vReddItAddress = (id: string) => `https://v.redd.it/${id}`;

interface PackagedMedia {
  playbackMp4s?: { permutations?: Array<{ source?: { url?: string; videoCodec?: string; dimensions?: { height?: number } } }> };
}

/**
 * The single MP4 files a player offers in its packaged-media-json, best to
 * keep first: H.264 (plays in every browser and app) at the largest size up
 * to 720 lines (plenty for a reaction, and small), then larger ones from the
 * smallest up, then other codecs. Their addresses are signed and expire, so
 * they are read at the moment of keeping and never stored.
 */
export function packagedFiles(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let json: PackagedMedia;
  try {
    json = JSON.parse(raw) as PackagedMedia;
  } catch {
    return [];
  }
  return rankPackaged(json);
}

/** A player's stream list, when it is a Reddit video's: the address to read its picture and sound files from. */
export function playerPlaylist(src: string | null | undefined): string | undefined {
  return src && /\.m3u8(\?|$)/i.test(src) && vReddItId(src) ? src : undefined;
}

function rankPackaged(json: PackagedMedia): string[] {
  const all = (json.playbackMp4s?.permutations ?? []).flatMap((p) => {
    const url = p.source?.url;
    return url && /^https:\/\/[a-z-]+\.redd\.it\//.test(url) ? [{ url, h264: /h\.?264|avc/i.test(p.source?.videoCodec ?? ""), height: p.source?.dimensions?.height ?? 0 }] : [];
  });
  const rank = (f: { h264: boolean; height: number }) => (f.h264 ? 0 : 2) + (f.height > 720 ? 1 : 0);
  return all.sort((a, b) => rank(a) - rank(b) || (a.height > 720 ? a.height - b.height : b.height - a.height)).map((f) => f.url);
}

interface RedditVideoJson {
  fallback_url?: string;
  hls_url?: string;
  dash_url?: string;
  height?: number;
  width?: number;
  duration?: number;
  is_gif?: boolean;
}

interface PostLike {
  url?: string;
  url_overridden_by_dest?: string;
  secure_media?: { reddit_video?: RedditVideoJson } | null;
  media?: { reddit_video?: RedditVideoJson } | null;
  preview?: { reddit_video_preview?: RedditVideoJson };
  crosspost_parent_list?: PostLike[];
}

export interface RedditVideo {
  id?: string;
  /** Picture-only MP4s to try, best first. */
  files: string[];
  /** The HLS playlist, when known. */
  hls?: string;
  width?: number;
  height?: number;
}

/** The video of a post from its thread JSON (also through a crosspost), or undefined. */
export function videoFromPost(post: PostLike | undefined): RedditVideo | undefined {
  if (!post) return undefined;
  const v = post.secure_media?.reddit_video ?? post.media?.reddit_video ?? post.preview?.reddit_video_preview;
  if (!v) return post.crosspost_parent_list?.length ? videoFromPost(post.crosspost_parent_list[0]) : undefined;
  const id = vReddItId(v.fallback_url) ?? vReddItId(v.hls_url) ?? vReddItId(post.url_overridden_by_dest ?? post.url);
  const files = [...new Set([v.fallback_url, ...(id ? guessFiles(id) : [])].filter((u): u is string => !!u))];
  return {
    ...(id ? { id } : {}),
    files,
    ...(v.hls_url ? { hls: v.hls_url } : {}),
    ...(v.width ? { width: v.width } : {}),
    ...(v.height ? { height: v.height } : {}),
  };
}

/** Conventional names of the picture track, 720p first: big enough for any GIF, small to download. */
export function guessFiles(id: string): string[] {
  const out: string[] = [];
  for (const h of [720, 480, 1080, 360, 240]) out.push(`https://v.redd.it/${id}/CMAF_${h}.mp4`, `https://v.redd.it/${id}/DASH_${h}.mp4`);
  // Videos from before 2020 have no extension.
  out.push(`https://v.redd.it/${id}/DASH_720`, `https://v.redd.it/${id}/DASH_480`);
  return out;
}

export interface HlsVariant {
  url: string;
  height?: number;
  bandwidth?: number;
}

/** Video variants of an HLS master playlist, highest first. Audio-only renditions are left out. */
export function hlsVariants(master: string, base: string): HlsVariant[] {
  const lines = master.split(/\r?\n/).map((l) => l.trim());
  const out: HlsVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    const next = lines.slice(i + 1).find((l) => l && !l.startsWith("#"));
    if (!next) continue;
    const res = /RESOLUTION=(\d+)x(\d+)/.exec(line);
    const bw = /[:,]BANDWIDTH=(\d+)/.exec(line);
    out.push({
      url: new URL(next, base).toString(),
      ...(res ? { height: Number(res[2]) } : {}),
      ...(bw ? { bandwidth: Number(bw[1]) } : {}),
    });
  }
  return out.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0));
}

/**
 * The sound of an HLS master playlist: its audio renditions' playlists, best
 * first (Reddit names the bitrate in the file: HLS_AUDIO_128.m3u8). Empty for
 * a video that has no sound at all.
 */
export function hlsAudio(master: string, base: string): string[] {
  const out: Array<{ url: string; rate: number }> = [];
  for (const line of master.split(/\r?\n/)) {
    if (!/^#EXT-X-MEDIA:.*TYPE=AUDIO/.test(line.trim())) continue;
    const uri = /URI="([^"]+)"/.exec(line)?.[1];
    if (!uri) continue;
    out.push({ url: new URL(uri, base).toString(), rate: Number(/(\d+)(?:_v\d+)?\.m3u8/i.exec(uri)?.[1] ?? 0) });
  }
  return out.sort((a, b) => b.rate - a.rate).map((a) => a.url);
}

/** Conventional names of the sound track, for when the stream's list cannot be read. */
export const guessSound = (id: string): string[] => [128, 64].flatMap((r) => [`https://v.redd.it/${id}/CMAF_AUDIO_${r}.mp4`, `https://v.redd.it/${id}/DASH_AUDIO_${r}.mp4`]);

/** The variant to cut from: the largest at or under `maxHeight`, else the smallest. */
export function pickVariant(variants: readonly HlsVariant[], maxHeight = 720): HlsVariant | undefined {
  return variants.find((v) => (v.height ?? 0) <= maxHeight) ?? variants[variants.length - 1];
}

/**
 * The single file behind a variant playlist, when every segment is a byte
 * range of one fragmented MP4 (how Reddit serves CMAF). Undefined for
 * playlists made of separate segment files.
 */
export function singleFileOf(variant: string, base: string): string | undefined {
  const lines = variant.split(/\r?\n/).map((l) => l.trim());
  const map = lines.map((l) => /^#EXT-X-MAP:.*URI="([^"]+)"/.exec(l)?.[1]).find(Boolean);
  const segments = lines.filter((l) => l && !l.startsWith("#"));
  const names = new Set([...(map ? [map] : []), ...segments].map((s) => s.split("?")[0]));
  if (names.size !== 1) return undefined;
  const [only] = [...names];
  return only && /\.mp4$/i.test(only) ? new URL(map ?? segments[0]!, base).toString() : undefined;
}
