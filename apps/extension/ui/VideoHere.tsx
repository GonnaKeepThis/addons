import { useEffect, useState } from "react";
import { videoInTab } from "../lib/video-inject";
import { VIDEO_ACT_MESSAGE, type VideoAct, type VideoHere as Here, videoTakesOffered } from "../lib/video-take";
import { Icon } from "./icons";

/**
 * On a page with a video playing, the toolbar popup offers to keep the frame
 * on screen or cut a few seconds into a GIF (lib/video-take.ts). Opening the
 * popup gives the add-on that one tab (activeTab), so no site access is asked
 * for before someone wants it; YouTube's own buttons come later, from Sites.
 */
export function VideoHere() {
  const [here, setHere] = useState<{ tab: number; video: Here }>();
  useEffect(() => {
    if (!videoTakesOffered()) return;
    void (async () => {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      const video = await videoInTab(browser as never, tab);
      if (video?.video && tab?.id !== undefined) setHere({ tab: tab.id, video });
    })().catch(() => undefined);
  }, []);
  if (!here) return null;
  const act = (what: VideoAct) => {
    void browser.tabs
      .sendMessage(here.tab, { type: VIDEO_ACT_MESSAGE, act: what })
      .catch(() => undefined)
      .finally(() => window.close());
  };
  if (here.video.locked)
    return (
      <div className="follow-here video-here" role="status">
        <Icon name="film" />
        <span>This video is protected, so nothing can be taken from it.</span>
      </div>
    );
  return (
    <div className="follow-here video-here" role="group" aria-label="The video in this tab">
      <Icon name="film" />
      <span>
        <b>A video is playing here.</b> Keep the frame on screen, or cut a few seconds into a GIF.
      </span>
      <span className="video-here-acts">
        <button type="button" className="gk-btn small" onClick={() => act("frame")}>
          Keep the frame
        </button>
        <button type="button" className="gk-btn small primary" onClick={() => act("cut")}>
          <Icon name="scissors" /> Cut from this video
        </button>
      </span>
    </div>
  );
}
