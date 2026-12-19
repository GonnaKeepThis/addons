import { describe, expect, it } from "vitest";
import { guessFiles, guessSound, hlsAudio, hlsVariants, packagedFiles, pickVariant, singleFileOf, videoFromPost, vReddItId } from "./video";

describe("v.redd.it", () => {
  it("finds the id in any address", () => {
    expect(vReddItId("https://v.redd.it/abc123")).toBe("abc123");
    expect(vReddItId("https://v.redd.it/abc123/HLSPlaylist.m3u8?a=1")).toBe("abc123");
    expect(vReddItId("https://i.redd.it/abc123.gif")).toBeUndefined();
    // A comment's video plays from the post's link folder; its own id is the asset's.
    expect(vReddItId("https://v.redd.it/link/1y6e209/asset/dcy63cvw624i1/HLSPlaylist.m3u8?f=sd")).toBe("dcy63cvw624i1");
    expect(vReddItId("https://packaged-media.redd.it/xgyd72nue14i1/pb/m2-res_480p.mp4?s=1")).toBe("xgyd72nue14i1");
    expect(vReddItId("https://v.redd.it/link/")).toBeUndefined();
  });

  it("orders a player's packaged MP4s: H.264 up to 720 lines, biggest first, then larger, then other codecs", () => {
    const p = (url: string, videoCodec: string, height: number) => ({ source: { url, videoCodec, dimensions: { height } } });
    const json = JSON.stringify({
      playbackMp4s: {
        permutations: [
          p("https://packaged-media.redd.it/a/pb/m2-vp9-res_720p.mp4", "VP9", 720),
          p("https://packaged-media.redd.it/a/pb/m2-res_360p.mp4", "H264", 360),
          p("https://packaged-media.redd.it/a/pb/m2-res_1080p.mp4", "H264", 1080),
          p("https://packaged-media.redd.it/a/pb/m2-res_720p.mp4", "H264", 720),
          p("https://evil.example.com/x.mp4", "H264", 720),
        ],
      },
    });
    expect(packagedFiles(json)).toEqual([
      "https://packaged-media.redd.it/a/pb/m2-res_720p.mp4",
      "https://packaged-media.redd.it/a/pb/m2-res_360p.mp4",
      "https://packaged-media.redd.it/a/pb/m2-res_1080p.mp4",
      "https://packaged-media.redd.it/a/pb/m2-vp9-res_720p.mp4",
    ]);
    expect(packagedFiles("not json")).toEqual([]);
    expect(packagedFiles(null)).toEqual([]);
  });

  it("reads the post's video, its fallback file first, also through a crosspost", () => {
    const post = {
      secure_media: { reddit_video: { fallback_url: "https://v.redd.it/xyz/CMAF_720.mp4?source=fallback", hls_url: "https://v.redd.it/xyz/HLSPlaylist.m3u8", width: 1280, height: 720 } },
    };
    const v = videoFromPost(post)!;
    expect(v.id).toBe("xyz");
    expect(v.files[0]).toBe("https://v.redd.it/xyz/CMAF_720.mp4?source=fallback");
    expect(v.files).toContain("https://v.redd.it/xyz/DASH_720.mp4");
    expect(v).toMatchObject({ hls: "https://v.redd.it/xyz/HLSPlaylist.m3u8", height: 720 });
    expect(videoFromPost({ crosspost_parent_list: [post] })?.id).toBe("xyz");
    expect(videoFromPost({ url: "https://i.redd.it/a.png" })).toBeUndefined();
  });

  it("guesses 720p names first", () => {
    expect(guessFiles("q").slice(0, 2)).toEqual(["https://v.redd.it/q/CMAF_720.mp4", "https://v.redd.it/q/DASH_720.mp4"]);
  });
});

describe("HLS sound", () => {
  it("names the sound renditions of a master list, best first, and none for a silent video", () => {
    const base = "https://v.redd.it/link/p/asset/xyz/HLSPlaylist.m3u8?f=sd";
    const master = [
      "#EXTM3U",
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="5",NAME="64",URI="HLS_AUDIO_64.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="6",NAME="128",URI="HLS_AUDIO_128.m3u8"',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",URI="wh_ben_en.m3u8"',
      "#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=640x360",
      "HLS_360.m3u8",
    ].join("\n");
    expect(hlsAudio(master, base)).toEqual(["https://v.redd.it/link/p/asset/xyz/HLS_AUDIO_128.m3u8", "https://v.redd.it/link/p/asset/xyz/HLS_AUDIO_64.m3u8"]);
    expect(hlsAudio("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nHLS_360.m3u8", base)).toEqual([]);
    expect(guessSound("q")[0]).toBe("https://v.redd.it/q/CMAF_AUDIO_128.mp4");
  });
});

describe("HLS playlists", () => {
  const base = "https://v.redd.it/xyz/HLSPlaylist.m3u8?f=sd";
  const master = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="HLS_AUDIO_128.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,AUDIO="a"
HLS_360.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO="a"
HLS_1080.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,AUDIO="a"
HLS_720.m3u8?x=1
`;
  it("lists video variants and picks 720p", () => {
    const vs = hlsVariants(master, base);
    expect(vs.map((v) => v.height)).toEqual([1080, 720, 360]);
    expect(pickVariant(vs)?.url).toBe("https://v.redd.it/xyz/HLS_720.m3u8?x=1");
    expect(pickVariant(vs, 200)?.height).toBe(360);
  });

  it("finds the one MP4 behind byte-range segments, and nothing for split segments", () => {
    const cmaf = `#EXTM3U
#EXT-X-MAP:URI="CMAF_720.mp4",BYTERANGE="800@0"
#EXTINF:4.0,
#EXT-X-BYTERANGE:100000@800
CMAF_720.mp4
#EXTINF:4.0,
#EXT-X-BYTERANGE:100000@100800
CMAF_720.mp4
`;
    expect(singleFileOf(cmaf, "https://v.redd.it/xyz/HLS_720.m3u8")).toBe("https://v.redd.it/xyz/CMAF_720.mp4");
    const ts = `#EXTM3U\n#EXTINF:4,\nHLS_720_0.ts\n#EXTINF:4,\nHLS_720_1.ts\n`;
    expect(singleFileOf(ts, "https://v.redd.it/xyz/HLS_720.m3u8")).toBeUndefined();
  });
});
