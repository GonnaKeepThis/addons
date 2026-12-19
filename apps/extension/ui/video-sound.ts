import { platform } from "../lib/platform";

/**
 * Whether a video opened on purpose (the big view, the Peek) plays with its
 * sound. It does unless the person muted one: their last choice is kept on
 * this device and the next one opened follows it. Previews (tiles on hover,
 * the grid, the pane beside it) stay muted always and never touch this.
 */
export const VIDEO_MUTED_KEY = "gonnakeepthis:video-muted";

let muted = false;
let loaded: Promise<void> | undefined;
/** The stored choice, read once per page and followed after (another tab may change it). */
const load = (): Promise<void> => {
  loaded ??= (async () => {
    try {
      const got = await platform().storage.get(VIDEO_MUTED_KEY);
      muted = got[VIDEO_MUTED_KEY] === true;
      platform().storage.watch([VIDEO_MUTED_KEY], (changes) => (muted = changes[VIDEO_MUTED_KEY]?.newValue === true));
    } catch {
      // No extension storage (a plain test page): the choice lives for this page only.
    }
  })();
  return loaded;
};

/**
 * Plays `video` as one opened on purpose: with the player's controls, with
 * sound unless the person's last choice was muted. A browser that refuses
 * sound without a fresh click gets it muted instead (that is not taken as
 * the person's choice). Returns a function that stops listening.
 */
export function openOnPurpose(video: HTMLVideoElement): () => void {
  video.controls = true;
  video.loop = true;
  video.playsInline = true;
  video.muted = muted;
  let ours = true;
  let stopped = false;
  const onVolume = () => {
    if (ours) return;
    muted = video.muted;
    void Promise.resolve()
      .then(() => platform().storage.set({ [VIDEO_MUTED_KEY]: muted }))
      .catch(() => undefined);
  };
  video.addEventListener("volumechange", onVolume);
  // The stored choice first (a fresh page has not read it yet), then play.
  void load()
    .then(() => {
      if (stopped) return;
      video.muted = muted;
      return video.play?.();
    })
    .catch(() => {
      // Autoplay with sound refused: play muted; the person's choice stays as it was.
      video.muted = true;
      return video.play?.();
    })
    .catch(() => undefined)
    .finally(() => {
      // Changes from here on are the person's.
      setTimeout(() => (ours = false), 0);
    });
  return () => {
    stopped = true;
    video.removeEventListener("volumechange", onVolume);
  };
}

/** For tests. */
export const resetVideoSound = (value = false) => {
  muted = value;
  loaded = undefined;
};
