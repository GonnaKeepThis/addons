// @vitest-environment happy-dom
import { describe as suite, expect, it } from "vitest";
import { describe, findMediaElement, hostLabel, knownOriginal, placeLabel, webAdapter } from "./index";

const PAGE = "https://www.example.com/blog/post-1";

function page(html: string, head = "") {
  document.head.innerHTML = head;
  document.body.innerHTML = html;
}

suite("generic web adapter", () => {
  it("finds the clicked picture by src, currentSrc or srcset", () => {
    page(`
      <img id="a" src="/pics/a.png">
      <img id="b" src="/pics/b-small.jpg" srcset="/pics/b-small.jpg 1x, https://cdn.example.com/b-big.jpg 2x">
      <picture id="p"><source srcset="/pics/c.webp"><img id="c" src="/pics/c.jpg"></picture>`);
    const base = document.baseURI;
    expect(findMediaElement(document, new URL("/pics/a.png", base).toString())?.id).toBe("a");
    expect(findMediaElement(document, "https://cdn.example.com/b-big.jpg")?.id).toBe("b");
    expect(findMediaElement(document, new URL("/pics/c.webp", base).toString())?.id).toBe("c");
    expect(findMediaElement(document, "https://nowhere.test/x.png")).toBeUndefined();
  });

  it("reads the title, alt text and caption around the picture", () => {
    page(
      `<article><h1>Big news</h1><figure><img id="m" src="https://cdn.example.com/m.gif" alt="cat shrugging"><figcaption>When the deploy works on Friday</figcaption></figure></article>`,
      `<meta property="og:title" content="Friday deploys"><meta name="author" content="Ana">`,
    );
    const element = document.getElementById("m")!;
    const r = describe(document, { pageUrl: PAGE, srcUrl: "https://cdn.example.com/m.gif", element });
    expect(r.source).toEqual({
      site: "web",
      permalink: PAGE,
      originalMediaUrl: "https://cdn.example.com/m.gif",
      community: "example.com",
      author: "Ana",
      nsfw: false,
    });
    expect(r.context).toEqual({
      postTitle: "Friday deploys",
      caption: "When the deploy works on Friday",
      mediaText: "cat shrugging",
      replies: [],
    });
  });

  it("prefers the full-size file a thumbnail links to", () => {
    page(`<p>look at this one</p><a href="https://i.example.com/full.png"><img id="t" src="https://i.example.com/thumb.jpg"></a>`);
    const element = document.getElementById("t")!;
    const r = describe(document, { pageUrl: PAGE, srcUrl: "https://i.example.com/thumb.jpg", element });
    expect(r.source.originalMediaUrl).toBe("https://i.example.com/full.png");
  });

  // URLs as the hosts' pages showed them on 2026-11-27.
  it.each([
    [
      "https://media2.giphy.com/media/v1.Y2lkPTc5MGI3NjExZHI1aWR6ZWFk/5av4Cpef3wf7cly3mM/giphy.webp",
      "https://i.giphy.com/5av4Cpef3wf7cly3mM.gif",
    ],
    ["https://media.giphy.com/media/5av4Cpef3wf7cly3mM/200w.webp", "https://i.giphy.com/5av4Cpef3wf7cly3mM.gif"],
    ["https://media.tenor.com/NaQeX8jTS_cAAAAM/silly-ahh-dog.gif", "https://media.tenor.com/NaQeX8jTS_cAAAAC/silly-ahh-dog.gif"],
    ["https://i.imgur.com/zDY1OJo_d.webp?maxwidth=520&shape=thumb&fidelity=high", "https://i.imgur.com/zDY1OJo.gif"],
    ["https://i.imgur.com/zDY1OJob.jpg", "https://i.imgur.com/zDY1OJo.gif"],
    ["https://i.imgur.com/zDY1OJo.png", "https://i.imgur.com/zDY1OJo.gif"],
  ])("maps the rendition %s to the original", (rendition, original) => {
    expect(knownOriginal(rendition)).toBe(original);
  });

  it("leaves other hosts alone and applies the mapping when describing", () => {
    expect(knownOriginal("https://i.example.com/thumb_d.jpg")).toBeUndefined();
    expect(knownOriginal("https://media.tenor.com/favicon.ico")).toBeUndefined();
    page(`<img id="g" src="https://media.tenor.com/NaQeX8jTS_cAAAAM/silly-ahh-dog.gif" alt="a dog">`);
    const element = document.getElementById("g")!;
    const r = describe(document, { pageUrl: "https://tenor.com/search/dog-gifs", srcUrl: element.getAttribute("src")!, element });
    expect(r.source.originalMediaUrl).toBe("https://media.tenor.com/NaQeX8jTS_cAAAAC/silly-ahh-dog.gif");
  });

  it("does not take the whole page as a caption, and flags adult pages", () => {
    page(`<div><img id="x" src="https://cdn.example.com/x.png"></div><main>${"words ".repeat(600)}</main>`, `<meta name="rating" content="adult">`);
    document.title = "A page";
    const element = document.getElementById("x")!;
    const r = describe(document, { pageUrl: PAGE, srcUrl: "https://cdn.example.com/x.png", element });
    expect(r.context.caption).toBeUndefined();
    expect(r.context.postTitle).toBe("A page");
    expect(r.source.nsfw).toBe(true);
  });

  it("works without the element, from the click alone", () => {
    page("");
    document.title = "Gallery";
    const r = describe(document, { pageUrl: PAGE, srcUrl: "https://cdn.example.com/y.png" });
    expect(r.source.originalMediaUrl).toBe("https://cdn.example.com/y.png");
    expect(r.context).toEqual({ postTitle: "Gallery", replies: [] });
  });

  it("describes a picture link by its text", () => {
    page(`<p>my favourite: <a href="https://i.example.com/yes.gif">the yes gif</a></p>`);
    const r = describe(document, { pageUrl: PAGE, srcUrl: "https://i.example.com/yes.gif" });
    expect(r.context.mediaText).toBe("the yes gif");
    expect(r.context.caption).toBe("my favourite: the yes gif");
  });

  it("is a SiteAdapter for images and videos", () => {
    page(`<img id="i" src="https://cdn.example.com/i.png"><span id="s">x</span>`);
    expect(webAdapter.candidateFor(document.getElementById("i")!)?.url).toBe("https://cdn.example.com/i.png");
    expect(webAdapter.candidateFor(document.getElementById("s")!)).toBeUndefined();
    expect(hostLabel("https://www.imgur.com/a")).toBe("imgur.com");
    // A subreddit page says which subreddit, not just reddit.com.
    expect(placeLabel("https://www.reddit.com/r/pics/comments/abc/x/")).toBe("r/pics");
    expect(placeLabel("https://old.reddit.com/r/me_irl/")).toBe("r/me_irl");
    expect(placeLabel("https://www.reddit.com/media?url=x")).toBe("reddit.com");
  });
});
