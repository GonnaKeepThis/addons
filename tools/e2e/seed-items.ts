/**
 * A small library for checks and review shots of the doors around a picture:
 * three from one post, two look-alikes, shared tags, places on Reddit and X.
 * Ids are item-0 … item-9; item-1 is the one with every door.
 */
/** Runs in the library page: a small library with a shared post, look-alikes, shared tags and places. */
export async function seedItems(): Promise<void> {
  const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const db = await new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open("gonnakeepthis-library");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const draw = async (bg: string, top: string, bottom: string, w = 400, h = 400) => {
    const c = new OffscreenCanvas(w, h);
    const x = c.getContext("2d")!;
    x.fillStyle = bg;
    x.fillRect(0, 0, w, h);
    x.fillStyle = "rgba(255,255,255,.18)";
    x.beginPath();
    x.arc(w / 2, h / 2 - 20, Math.min(w, h) / 4, 0, Math.PI * 2);
    x.fill();
    x.font = "bold 40px Impact, Arial Black, sans-serif";
    x.textAlign = "center";
    x.lineWidth = 6;
    x.strokeStyle = "#000";
    x.fillStyle = "#fff";
    for (const [text, y] of [
      [top, 52],
      [bottom, h - 22],
    ] as const) {
      if (!text) continue;
      x.strokeText(text, w / 2, y, w - 10);
      x.fillText(text, w / 2, y, w - 10);
    }
    return c.convertToBlob({ type: "image/png" });
  };
  type Spec = { bg: string; top?: string; bottom: string; type: string; tags: string[]; post: string; site?: string; sub?: string; title: string; ph?: string; w?: number; h?: number; used?: number };
  const specs: Spec[] = [
    { bg: "#3d6b8f", bottom: "I'M NOT EVEN MAD", type: "image/gif", tags: ["calm", "sarcasm"], post: "a1", sub: "reactiongifs", title: "When they say it's a quick call", ph: "f0f0f0f00f0f0f0f", used: 7 },
    { bg: "#8f3d5b", top: "WHEN THE BUILD", bottom: "FINALLY PASSES", type: "image/gif", tags: ["work", "relief"], post: "b2", sub: "ProgrammerHumor", title: "Green after 40 minutes", ph: "123456789abcdef0", used: 2 },
    { bg: "#8f3d5b", top: "WHEN THE BUILD", bottom: "FINALLY PASSES", type: "image/png", tags: ["work"], post: "b9", sub: "memes", title: "build passes (repost)", ph: "123456789abcdef1", w: 360, h: 360 },
    { bg: "#4a7d3a", bottom: "THIS IS FINE", type: "video/mp4", tags: ["calm", "work"], post: "c3", sub: "ProgrammerHumor", title: "Prod on a Friday", used: 1 },
    { bg: "#7d6a3a", top: "NOBODY:", bottom: "ABSOLUTELY NOBODY", type: "image/webp", tags: ["sarcasm"], post: "b2", sub: "ProgrammerHumor", title: "Green after 40 minutes" },
    { bg: "#555", bottom: "SURE, JAN", type: "image/png", tags: ["sarcasm", "family"], post: "d4", site: "x", title: "family group chat, again", used: 3 },
    { bg: "#2f6f6f", bottom: "WELL THAT ESCALATED", type: "image/gif", tags: ["chaos"], post: "e5", sub: "reactiongifs", title: "Neighbourhood meeting" },
    { bg: "#6a3a7d", top: "ME EXPLAINING", bottom: "THE JOKE", type: "image/gif", tags: ["work", "chaos"], post: "b2", sub: "ProgrammerHumor", title: "Green after 40 minutes" },
    { bg: "#3a5a7d", bottom: "PERFECTLY BALANCED", type: "image/png", tags: ["relief"], post: "f6", sub: "memes", title: "Inbox zero for one second" },
    { bg: "#7d3a3a", bottom: "NOPE", type: "image/gif", tags: ["chaos", "family"], post: "g7", site: "x", title: "Uncle's new business idea" },
  ];
  const now = Date.now();
  for (const [i, s] of specs.entries()) {
    const png = await draw(s.bg, s.top ?? "", s.bottom, s.w, s.h);
    const file = new Blob([await png.arrayBuffer()], { type: s.type === "video/mp4" ? "image/png" : s.type });
    const contentHash = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const at = new Date(now - i * 3_600_000).toISOString();
    const site = s.site ?? "reddit";
    const permalink = site === "x" ? `https://x.com/someone/status/${s.post}` : `https://www.reddit.com/r/${s.sub}/comments/${s.post}/x/`;
    const capture = {
      schemaVersion: 1,
      id: `item-${i}`,
      contentHash,
      createdAt: at,
      updatedAt: at,
      ...(s.ph ? { perceptualHash: s.ph } : {}),
      media: { mimeType: s.type, byteSize: file.size + 180_000 * (i + 1), width: s.w ?? 400, height: s.h ?? 400, animated: s.type !== "image/png", ...(s.type === "video/mp4" ? { durationMs: 4200 } : {}) },
      source: { site, permalink, originalMediaUrl: `https://media.example/${i}`, ...(s.sub ? { community: s.sub } : {}), nsfw: false },
      context: { postTitle: s.title, replies: [] },
      user: { tags: s.tags, favourite: i === 1 },
      usage: s.used ? { count: s.used, lastUsedAt: at, recent: [{ at }] } : { count: 0 },
    };
    await new Promise<void>((ok, fail) => {
      const tx = db.transaction(["captures", "files"], "readwrite");
      tx.objectStore("captures").put(capture);
      tx.objectStore("files").put({ contentHash, file });
      tx.oncomplete = () => ok();
      tx.onerror = () => fail(tx.error);
    });
  }
  db.close();
}
