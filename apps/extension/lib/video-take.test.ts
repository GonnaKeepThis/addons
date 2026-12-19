import { describe, expect, it } from "vitest";
import { blobFromDataUrl, clock, defaultMark, frameRecipe, MAX_CUT_MS, MIN_CUT_MS, momentUrl, moveMark, stripView, takeSource, VideoClipSchema, VideoFrameSchema, videoSite, youtubeId } from "./video-take";
import { MadeRecipe } from "@gonnakeepthis/core";

describe("youtubeId", () => {
  it("reads every kind of YouTube address", () => {
    expect(youtubeId("https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=62s")).toBe("aqz-KE-bpKQ");
    expect(youtubeId("https://youtu.be/aqz-KE-bpKQ?si=x")).toBe("aqz-KE-bpKQ");
    expect(youtubeId("https://m.youtube.com/shorts/aqz-KE-bpKQ")).toBe("aqz-KE-bpKQ");
    expect(youtubeId("https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ")).toBe("aqz-KE-bpKQ");
    expect(youtubeId("https://www.youtube.com/")).toBeUndefined();
    expect(youtubeId("https://example.com/watch?v=aqz-KE-bpKQ")).toBeUndefined();
    expect(youtubeId("not a url")).toBeUndefined();
  });
});

describe("where a take came from", () => {
  it("is the video at its second, without what the site adds", () => {
    expect(momentUrl("https://www.youtube.com/watch?v=aqz-KE-bpKQ&list=PL1&pp=x", 62_400)).toBe("https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=62s");
    expect(momentUrl("https://www.youtube.com/watch?v=aqz-KE-bpKQ", 400)).toBe("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
    expect(momentUrl("https://vimeo.com/123#x", 5000)).toBe("https://vimeo.com/123#t=5");
    expect(videoSite("https://youtu.be/aqz-KE-bpKQ")).toBe("youtube");
    expect(videoSite("https://www.vimeo.com/1")).toBe("vimeo.com");
  });
  it("carries the title and the channel", () => {
    const t = takeSource({ page: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", title: " Big Buck Bunny ", channel: "Blender" }, 57_000);
    expect(t.source).toEqual({ site: "youtube", permalink: "https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=57s", originalMediaUrl: "https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=57s", nsfw: false, author: "Blender" });
    expect(t.context).toEqual({ replies: [], postTitle: "Big Buck Bunny" });
  });
  it("keeps a frame as a made still the stored shape accepts", () => {
    expect(MadeRecipe.parse(frameRecipe(57_000, 1280))).toMatchObject({ format: "image", startMs: 57_000, endMs: 57_000, width: 1280 });
  });
});

describe("the mark", () => {
  it("starts on the last five seconds before the pause", () => {
    expect(defaultMark(62_000, 600_000)).toEqual({ startMs: 57_000, endMs: 62_000 });
    expect(defaultMark(1_000, 600_000)).toEqual({ startMs: 0, endMs: 5_000 });
    expect(defaultMark(3_000, 2_000)).toEqual({ startMs: 0, endMs: 2_000 });
  });
  it("shows 30 seconds around the pause, inside the video", () => {
    expect(stripView(62_000, 600_000)).toEqual({ fromMs: 42_000, toMs: 72_000 });
    expect(stripView(5_000, 600_000)).toEqual({ fromMs: 0, toMs: 30_000 });
    expect(stripView(595_000, 600_000)).toEqual({ fromMs: 570_000, toMs: 600_000 });
    expect(stripView(5_000, 12_000)).toEqual({ fromMs: 0, toMs: 12_000 });
  });
  it("never grows past the longest cut or shrinks below the shortest", () => {
    const m = { startMs: 57_000, endMs: 62_000 };
    expect(moveMark(m, "end", 90_000, 600_000)).toEqual({ startMs: 57_000, endMs: 57_000 + MAX_CUT_MS });
    expect(moveMark(m, "start", 10_000, 600_000)).toEqual({ startMs: 62_000 - MAX_CUT_MS, endMs: 62_000 });
    expect(moveMark(m, "start", 61_900, 600_000)).toEqual({ startMs: 62_000 - MIN_CUT_MS, endMs: 62_000 });
    expect(moveMark(m, "end", 57_100, 600_000)).toEqual({ startMs: 57_000, endMs: 57_000 + MIN_CUT_MS });
    expect(moveMark(m, "both", 598_000, 600_000)).toEqual({ startMs: 595_000, endMs: 600_000 });
    expect(moveMark(m, "both", -4_000, 600_000)).toEqual({ startMs: 0, endMs: 5_000 });
  });
  it("tells times like the player does", () => {
    expect(clock(62_900)).toBe("1:02");
    expect(clock(3_725_000)).toBe("1:02:05");
  });
});

describe("messages from the page", () => {
  const about = { page: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", title: "t" };
  it("take a frame picture and a recorded clip, nothing else", () => {
    expect(VideoFrameSchema.safeParse({ type: "gonnakeepthis/video-frame", ...about, atMs: 1, width: 10, data: "data:image/jpeg;base64,AAAA" }).success).toBe(true);
    expect(VideoFrameSchema.safeParse({ type: "gonnakeepthis/video-frame", ...about, atMs: 1, width: 10, data: "data:text/html;base64,AAAA" }).success).toBe(false);
    expect(VideoClipSchema.safeParse({ type: "gonnakeepthis/video-clip", ...about, startMs: 0, endMs: 5000, data: "data:video/webm;base64,AAAA" }).success).toBe(true);
    expect(VideoClipSchema.safeParse({ type: "gonnakeepthis/video-clip", ...about, page: "javascript:alert(1)", startMs: 0, endMs: 5000, data: "data:video/webm;base64,AAAA" }).success).toBe(false);
  });
  it("turn back into bytes", async () => {
    const blob = blobFromDataUrl("data:video/mp4;base64,AAEC");
    expect(blob.type).toBe("video/mp4");
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 1, 2]);
  });
});
