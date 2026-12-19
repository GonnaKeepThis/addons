/**
 * The pictures in the store film and screenshots. Every one is drawn here,
 * on a canvas, so nothing in the listing is anyone else's picture, and every
 * caption is in our own words (no famous lines, no film or TV quotes).
 * Six of them move: a store film about GIFs needs GIFs that move.
 *
 * drawPictures() paints them in a page of the given browser and returns the
 * files: PNG for stills, GIF for the animated ones (encoded with the same
 * writer the GIF maker uses).
 */
import type { Page } from "playwright";
import type { DemoSpec } from "../../packages/library/src/seed";
import { createRequire } from "node:module";

// gifenc ships CommonJS only, so node's ESM loader cannot name its exports.
const gifenc = createRequire(import.meta.url)("../../packages/gifmaker/node_modules/gifenc") as {
  GIFEncoder(): { writeFrame(index: Uint8Array, w: number, h: number, o: object): void; finish(): void; bytes(): Uint8Array };
  quantize(rgba: Uint8ClampedArray, colors: number): number[][];
  applyPalette(rgba: Uint8ClampedArray, palette: number[][]): Uint8Array;
};

export type Subject = "ship" | "clap" | "mug" | "cat" | "duck" | "nod" | "trophy" | "calendar" | "snail" | "thumbs" | "what" | "rack" | "grin" | "flat";

export interface PictureSpec extends DemoSpec {
  subject: Subject;
  /** Drawn as a looping GIF. */
  animated?: boolean;
}

/**
 * The library the film starts with. The first one is not in it: the film
 * keeps it on the thread page, and then finds it in the picker.
 */
export const HERO: PictureSpec = {
  label: "ship it",
  subject: "ship",
  animated: true,
  colour: "#7ad1ff",
  community: "devops",
  postTitle: "Deploying at 16:50 on a Friday",
  parentText: "the migration is merged, monitoring is green",
  replies: ["what could go wrong"],
  tags: ["friday", "deploy", "yolo"],
};

export const LIBRARY: readonly PictureSpec[] = [
  { label: "slow clap", subject: "clap", animated: true, colour: "#ffd23f", community: "AskReddit", postTitle: "What's the dumbest thing you've done at work?", parentText: "I replied-all to the whole company", replies: ["legend"], tags: ["applause", "sarcasm"], uses: 6 },
  { label: "all under control", subject: "mug", animated: true, colour: "#ff8a3d", community: "ProgrammerHumor", postTitle: "The dashboard is green, prod is not", parentText: "it's probably the cache", replies: ["every sprint"], tags: ["denial", "chaos", "calm"], uses: 12 },
  { label: "unimpressed", subject: "cat", animated: true, colour: "#b4f0a8", community: "cats", postTitle: "Bought her a 60 euro bed. She sleeps in the box.", parentText: "classic", replies: ["the box is superior"], tags: ["meh", "bored", "unimpressed"], uses: 4, favourite: true },
  { label: "debugging", subject: "duck", animated: true, colour: "#5b8cff", community: "learnprogramming", postTitle: "Explained my bug to a rubber duck and found it", parentText: "works every time", replies: ["quack"], tags: ["thinking", "code"], uses: 2 },
  { label: "sure, buddy", subject: "nod", animated: true, colour: "#ff5c66", community: "funny", postTitle: "I'm going to the gym every day this year", parentText: "starting monday", replies: ["the confidence"], tags: ["disbelief", "sarcasm"], uses: 7, favourite: true },
  { label: "nailed it", subject: "trophy", colour: "#c5f82a", community: "Wellthatsucks", postTitle: "Tried to bake a birthday cake", parentText: "it looked nothing like the picture", replies: ["10/10 would eat"], tags: ["win", "irony"], uses: 3 },
  { label: "monday again", subject: "calendar", colour: "#9b6bff", community: "mildlyinfuriating", postTitle: "Alarm didn't go off, of course", parentText: "and the coffee machine is broken", replies: ["pain"], tags: ["tired", "monday"] },
  { label: "any minute now", subject: "snail", colour: "#2ec4b6", community: "talesfromtechsupport", postTitle: "The build has been running for 40 minutes", parentText: "it's at 99%", replies: ["it's always 99%"], tags: ["waiting", "slow"] },
  { label: "love that for you", subject: "thumbs", colour: "#ffb3c7", community: "aww", postTitle: "Finally adopted a dog after ten years of waiting", parentText: "congrats!!", replies: ["best day"], tags: ["support", "wholesome"], uses: 1 },
  { label: "wait, what", subject: "what", colour: "#7ad1ff", community: "todayilearned", postTitle: "TIL octopuses have three hearts", parentText: "and blue blood", replies: ["nature is weird"], tags: ["confusion", "surprise"] },
  { label: "it's up!", subject: "rack", colour: "#ffd23f", community: "sysadmin", postTitle: "Server back after a 6 hour outage", parentText: "nobody knows what fixed it", replies: ["don't touch it"], tags: ["celebration", "relief"], uses: 2 },
  { label: "big if true", subject: "grin", colour: "#ff8a3d", community: "technology", postTitle: "New phone battery lasts a month, says company", parentText: "source: the company", replies: ["sure"], tags: ["hype", "doubt"] },
  { label: "noted", subject: "flat", colour: "#e9e1cb", community: "AskEurope", postTitle: "Trains are on time today, apparently", parentText: "told you so", replies: ["screenshot or it didn't happen"], tags: ["ok", "dry"] },
];

const STILL = 480;
const MOVING = 360;
const FRAMES = 12;
const DELAY_MS = 90;

/** Paints one frame. Runs in the page, so it uses nothing from outside. */
function paint({ subject, colour, label, t, size }: { subject: Subject; colour: string; label: string; t: number; size: number }): string {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const ink = "#17131f";
  const s = size / 480;
  g.scale(s, s);
  const W = 480;
  const tau = Math.PI * 2;
  const wave = Math.sin(t * tau);
  g.fillStyle = colour;
  g.fillRect(0, 0, W, W);
  g.fillStyle = "rgba(23,19,31,0.09)";
  for (let y = 0; y < W; y += 16) for (let x = (y / 16) % 2 ? 8 : 0; x < W; x += 16) {
    g.beginPath();
    g.arc(x, y, 2.4, 0, tau);
    g.fill();
  }
  g.lineJoin = "round";
  g.lineCap = "round";
  g.strokeStyle = ink;
  g.lineWidth = 8;
  /** A filled shape with an ink edge and a hard offset shadow. */
  const solid = (path: () => void, fill: string, shadow = 8) => {
    g.save();
    g.translate(shadow, shadow);
    g.fillStyle = ink;
    g.beginPath();
    path();
    g.fill();
    g.restore();
    g.fillStyle = fill;
    g.beginPath();
    path();
    g.fill();
    g.stroke();
  };
  const round = (x: number, y: number, w: number, h: number, r: number) => g.roundRect(x, y, w, h, r);
  const dot = (x: number, y: number, r: number) => {
    g.fillStyle = ink;
    g.beginPath();
    g.arc(x, y, r, 0, tau);
    g.fill();
  };
  const face = (cx: number, cy: number, r: number, mood: "grin" | "flat" | "doubt") => {
    solid(() => g.arc(cx, cy, r, 0, tau), "#fff3c4");
    dot(cx - r * 0.36, cy - r * 0.18, r * 0.09);
    dot(cx + r * 0.36, cy - r * 0.18, r * 0.09);
    g.lineWidth = r * 0.09;
    g.beginPath();
    if (mood === "grin") {
      g.moveTo(cx - r * 0.45, cy + r * 0.15);
      g.arc(cx, cy + r * 0.15, r * 0.45, 0, Math.PI);
      g.closePath();
      g.fillStyle = ink;
      g.fill();
    } else if (mood === "flat") {
      g.moveTo(cx - r * 0.35, cy + r * 0.38);
      g.lineTo(cx + r * 0.35, cy + r * 0.38);
    } else {
      g.moveTo(cx - r * 0.38, cy + r * 0.44);
      g.quadraticCurveTo(cx, cy + r * 0.3, cx + r * 0.38, cy + r * 0.22);
      // One raised eyebrow.
      g.moveTo(cx + r * 0.2, cy - r * 0.46);
      g.lineTo(cx + r * 0.52, cy - r * 0.56);
    }
    g.stroke();
    g.lineWidth = 8;
  };

  const cx = 240;
  const cy = 200;
  switch (subject) {
    case "ship": {
      // Waves roll left, the paper boat bobs.
      g.lineWidth = 8;
      for (let row = 0; row < 3; row++) {
        g.beginPath();
        for (let x = -40; x <= W + 40; x += 4) {
          const y = 270 + row * 34 + Math.sin((x / 70) + t * tau + row) * 9;
          x === -40 ? g.moveTo(x, y) : g.lineTo(x, y);
        }
        g.strokeStyle = row === 0 ? ink : "rgba(23,19,31,0.45)";
        g.stroke();
      }
      g.strokeStyle = ink;
      g.save();
      g.translate(cx, 226 + wave * 10);
      g.rotate(Math.cos(t * tau) * 0.08);
      solid(() => {
        g.moveTo(-130, -10);
        g.lineTo(130, -10);
        g.lineTo(90, 40);
        g.lineTo(-90, 40);
        g.closePath();
      }, "#fffdf6");
      solid(() => {
        g.moveTo(-10, -18);
        g.lineTo(-10, -150);
        g.lineTo(80, -30);
        g.closePath();
      }, "#ff3d8b", 6);
      g.restore();
      break;
    }
    case "clap": {
      // Two palms meet, with a burst when they touch.
      const gap = Math.abs(Math.sin(t * Math.PI)) * 60;
      for (const side of [-1, 1]) {
        g.save();
        g.translate(cx + side * (34 + gap), cy + 10);
        g.rotate(side * 0.18);
        solid(() => round(-36, -90, 72, 170, 34), "#ffe0b8");
        g.beginPath();
        g.moveTo(side * -10, 20);
        g.lineTo(side * -10, -60);
        g.stroke();
        g.restore();
      }
      if (gap < 12) {
        g.lineWidth = 7;
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * tau;
          g.beginPath();
          g.moveTo(cx + Math.cos(a) * 120, cy + 10 + Math.sin(a) * 120);
          g.lineTo(cx + Math.cos(a) * 160, cy + 10 + Math.sin(a) * 160);
          g.stroke();
        }
      }
      break;
    }
    case "mug": {
      // A calm mug, its coffee on fire.
      for (let i = 0; i < 3; i++) {
        const f = 1 + Math.sin(t * tau + i * 2.1) * 0.18;
        const x = cx - 60 + i * 60;
        g.save();
        g.translate(x, 150);
        g.scale(1, f);
        solid(() => {
          g.moveTo(0, -80);
          g.bezierCurveTo(40, -20, 36, 30, 0, 30);
          g.bezierCurveTo(-36, 30, -40, -20, 0, -80);
        }, i === 1 ? "#ffd23f" : "#ff3d1f", 5);
        g.restore();
      }
      solid(() => round(cx - 100, 170, 200, 170, 26), "#fffdf6");
      g.beginPath();
      g.arc(cx + 112, 250, 40, -Math.PI / 2, Math.PI / 2);
      g.stroke();
      face(cx, 255, 52, "flat");
      break;
    }
    case "cat": {
      // A slow blink.
      const lid = Math.max(0, 1 - Math.abs(t - 0.5) * 5);
      solid(() => {
        g.moveTo(cx - 140, cy - 40);
        g.lineTo(cx - 110, cy - 160);
        g.lineTo(cx - 40, cy - 100);
        g.lineTo(cx + 40, cy - 100);
        g.lineTo(cx + 110, cy - 160);
        g.lineTo(cx + 140, cy - 40);
        g.bezierCurveTo(cx + 160, cy + 120, cx - 160, cy + 120, cx - 140, cy - 40);
      }, "#4f493a");
      for (const side of [-1, 1]) {
        g.fillStyle = "#c5f82a";
        g.beginPath();
        g.ellipse(cx + side * 56, cy - 10, 30, 20 * (1 - lid) + 2, 0, 0, tau);
        g.fill();
        g.stroke();
        g.beginPath();
        g.moveTo(cx + side * 56 - 30, cy - 18);
        g.lineTo(cx + side * 56 + 30, cy - 18);
        g.stroke();
      }
      g.fillStyle = "#ffb3c7";
      g.beginPath();
      g.moveTo(cx - 14, cy + 30);
      g.lineTo(cx + 14, cy + 30);
      g.lineTo(cx, cy + 44);
      g.closePath();
      g.fill();
      break;
    }
    case "duck": {
      g.save();
      g.translate(cx, cy + 40);
      g.rotate(wave * 0.12);
      solid(() => g.ellipse(0, 40, 140, 80, 0, 0, tau), "#ffd23f");
      solid(() => g.arc(60, -60, 64, 0, tau), "#ffd23f");
      solid(() => {
        g.moveTo(110, -60);
        g.lineTo(170, -44);
        g.lineTo(110, -30);
        g.closePath();
      }, "#ff8a3d", 4);
      dot(76, -76, 9);
      g.restore();
      break;
    }
    case "nod": {
      g.save();
      g.translate(0, Math.abs(wave) * 18);
      face(cx, cy, 120, "doubt");
      g.restore();
      break;
    }
    case "grin":
      face(cx, cy, 120, "grin");
      break;
    case "flat":
      face(cx, cy, 120, "flat");
      break;
    case "trophy": {
      solid(() => {
        g.moveTo(cx - 110, 80);
        g.lineTo(cx + 110, 80);
        g.bezierCurveTo(cx + 110, 230, cx + 30, 260, cx, 260);
        g.bezierCurveTo(cx - 30, 260, cx - 110, 230, cx - 110, 80);
      }, "#ffd23f");
      solid(() => round(cx - 70, 290, 140, 40, 8), "#4f493a");
      g.beginPath();
      g.moveTo(cx, 260);
      g.lineTo(cx, 290);
      g.stroke();
      // A crack, because the cake was not that good.
      g.beginPath();
      g.moveTo(cx - 30, 100);
      g.lineTo(cx - 10, 150);
      g.lineTo(cx - 34, 180);
      g.lineTo(cx - 6, 230);
      g.stroke();
      break;
    }
    case "calendar": {
      solid(() => round(cx - 120, 70, 240, 260, 18), "#fffdf6");
      g.fillStyle = "#b3261e";
      g.fillRect(cx - 116, 74, 232, 70);
      g.font = "64px GKAnton";
      g.textAlign = "center";
      g.fillStyle = "#fffdf6";
      g.fillText("MON", cx, 134);
      g.fillStyle = ink;
      g.font = "140px GKAnton";
      g.fillText("7", cx, 300);
      break;
    }
    case "snail": {
      solid(() => {
        g.moveTo(cx - 170, 310);
        g.lineTo(cx + 130, 310);
        g.bezierCurveTo(cx + 170, 310, cx + 170, 240, cx + 130, 230);
        g.lineTo(cx - 150, 280);
        g.closePath();
      }, "#ffe0b8");
      solid(() => g.arc(cx - 10, 200, 100, 0, tau), "#ff8a3d");
      g.beginPath();
      for (let a = 0; a < tau * 2.4; a += 0.1) {
        const r = 8 + a * 11;
        const x = cx - 10 + Math.cos(a) * r;
        const y = 200 + Math.sin(a) * r;
        a === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
      g.beginPath();
      g.moveTo(cx + 140, 236);
      g.lineTo(cx + 160, 170);
      g.moveTo(cx + 120, 236);
      g.lineTo(cx + 126, 176);
      g.stroke();
      dot(cx + 160, 166, 9);
      dot(cx + 126, 172, 9);
      break;
    }
    case "thumbs": {
      solid(() => round(cx - 90, 160, 160, 150, 30), "#ffe0b8");
      solid(() => round(cx - 60, 40, 60, 160, 30), "#ffe0b8");
      g.lineWidth = 6;
      for (let i = 1; i < 4; i++) {
        g.beginPath();
        g.moveTo(cx + 10, 160 + i * 36);
        g.lineTo(cx + 70, 160 + i * 36);
        g.stroke();
      }
      g.lineWidth = 8;
      solid(() => round(cx - 110, 150, 40, 170, 10), "#5b8cff", 4);
      break;
    }
    case "what": {
      g.textAlign = "center";
      g.font = "220px GKAnton";
      g.fillStyle = ink;
      g.fillText("?", cx - 92, 310);
      g.fillText("?", cx + 92, 300);
      g.fillStyle = "#fffdf6";
      g.fillText("?", cx - 100, 302);
      g.fillText("?", cx + 84, 292);
      g.lineWidth = 6;
      g.strokeText("?", cx - 100, 302);
      g.strokeText("?", cx + 84, 292);
      g.lineWidth = 8;
      break;
    }
    case "rack": {
      for (let i = 0; i < 3; i++) {
        solid(() => round(cx - 120, 130 + i * 66, 240, 54, 8), "#4f493a", 6);
        for (let k = 0; k < 4; k++) {
          g.fillStyle = k === 0 ? "#c5f82a" : "#fffdf6";
          g.beginPath();
          g.arc(cx - 90 + k * 26, 157 + i * 66, 7, 0, tau);
          g.fill();
        }
      }
      solid(() => {
        g.moveTo(cx - 50, 128);
        g.lineTo(cx + 50, 128);
        g.lineTo(cx + 6, 30);
        g.closePath();
      }, "#ff3d8b", 5);
      dot(cx + 6, 26, 12);
      break;
    }
  }

  // The caption, meme style: white, black edge, bottom.
  g.font = "58px GKAnton";
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const text = label.toUpperCase();
  let px = 58;
  while (g.measureText(text).width > W - 40 && px > 30) g.font = `${(px -= 2)}px GKAnton`;
  g.lineWidth = 10;
  g.strokeStyle = "#000";
  g.fillStyle = "#fff";
  g.strokeText(text, cx, W - 34);
  g.fillText(text, cx, W - 34);

  if (size === 480) return c.toDataURL("image/png");
  // Raw pixels as base64: a plain number array is far slower to bring back.
  const raw = g.getImageData(0, 0, size, size).data;
  let bin = "";
  for (let i = 0; i < raw.length; i += 0x8000) bin += String.fromCharCode(...raw.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Loads the caption font into the page, from the extension build. */
export async function prepareCanvas(page: Page, antonWoff2: Buffer): Promise<void> {
  await page.setContent("<html><body></body></html>");
  await page.evaluate(async (b64) => {
    const face = new FontFace("GKAnton", `url(data:font/woff2;base64,${b64})`);
    document.fonts.add(await face.load());
  }, antonWoff2.toString("base64"));
}

export async function drawPicture(page: Page, spec: PictureSpec): Promise<Blob> {
  if (!spec.animated) {
    const url = await page.evaluate(paint, { subject: spec.subject, colour: spec.colour, label: spec.label, t: 0, size: STILL });
    return new Blob([Buffer.from(url.split(",")[1]!, "base64")], { type: "image/png" });
  }
  const frames: Uint8ClampedArray[] = [];
  for (let i = 0; i < FRAMES; i++) {
    const data = await page.evaluate(paint, { subject: spec.subject, colour: spec.colour, label: spec.label, t: i / FRAMES, size: MOVING });
    frames.push(new Uint8ClampedArray(Buffer.from(data, "base64")));
  }
  // One palette for every frame, so flat fields don't shimmer.
  const all = new Uint8ClampedArray(frames.reduce((n, f) => n + f.length, 0));
  frames.reduce((at, f) => (all.set(f, at), at + f.length), 0);
  const palette = gifenc.quantize(all, 64);
  const gif = gifenc.GIFEncoder();
  for (const [i, f] of frames.entries())
    gif.writeFrame(gifenc.applyPalette(f, palette), MOVING, MOVING, { palette: i ? undefined : palette, delay: DELAY_MS, repeat: 0 });
  gif.finish();
  return new Blob([new Uint8Array(gif.bytes())], { type: "image/gif" });
}
