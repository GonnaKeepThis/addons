import { useEffect, useRef, useState } from "react";
import { getStorage } from "../../lib/storage";
import type { SaveResponse } from "../../lib/messages";
import { createPicker, type Picker } from "../../lib/picker/overlay";
import { installPickerKey } from "../../lib/picker/page-key";
import { PICKER_START_MESSAGE } from "../../lib/picker/messages";
import { platform } from "../../lib/platform";
import { isSample, PAGE_PICKER_MESSAGE, type PagePickerMessage, SAMPLE_COMMENT, SAMPLE_PATH, SAMPLE_TITLE, sampleKeep, welcomeSite } from "../../lib/welcome-try";
import { moment } from "../../ui/copy";
import { useShownTheme } from "../../ui/components";
import { Icon } from "../../ui/icons";
import { PickerShortcut } from "../../ui/PickerShortcut";

type Stage = "keep" | "keeping" | "reply" | "in-box" | "sent";

/** How long after the page itself opened the picker a request from the worker is the same key press. */
const SAME_PRESS_MS = 1000;

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((ok, fail) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * A pretend post with a drawn picture: Keep keeps it for real, into the
 * library. Under it, a reply box where the picker opens with the shortcut
 * (or the button) and Enter sends the picture into the box, as on any site.
 */
export function TryIt() {
  const theme = useShownTheme();
  const [stage, setStage] = useState<Stage>("keep");
  const [error, setError] = useState<string>();
  const [inBox, setInBox] = useState<string>();
  const [sent, setSent] = useState<string>();
  const box = useRef<HTMLDivElement>(null);
  const picker = useRef<Picker | undefined>(undefined);
  // Read by the picker's box, which lives outside React's render.
  const stageNow = useRef<Stage>(stage);
  stageNow.current = stage;
  const urls = useRef<string[]>([]);
  const objectUrl = (file: Blob) => {
    const url = URL.createObjectURL(file);
    urls.current.push(url);
    return url;
  };
  const mediaUrl = browser.runtime.getURL(SAMPLE_PATH as "/welcome.html");

  // Kept on an earlier visit (and still there): straight to the reply.
  useEffect(() => {
    void getStorage()
      .listCaptures()
      .then((all) => {
        if (all.some(isSample)) setStage((s) => (s === "keep" ? "reply" : s));
      })
      .catch(() => undefined);
  }, [mediaUrl]);

  // The picker lives in this page: the worker cannot put its script into an extension page.
  const pickerHere = () =>
    (picker.current ??= createPicker({
      adapter: welcomeSite(
        () => box.current,
        (file) => {
          setInBox(objectUrl(file));
          setStage("in-box");
        },
        () => stageNow.current !== "keep" && stageNow.current !== "keeping",
      ),
      send: (request) => browser.runtime.sendMessage(request),
      goTo: (where) => void browser.runtime.sendMessage({ type: PICKER_START_MESSAGE, where }).catch(() => undefined),
    }));

  // The shortcut: heard here where the browser lets the page see it (Firefox on a Mac types a
  // character otherwise), and passed on by the worker where the browser takes it first.
  useEffect(() => {
    let pressedAt = 0;
    const toggle = () => {
      pressedAt = Date.now();
      box.current?.focus();
      pickerHere().toggle();
    };
    const stopKey = installPickerKey(browser as never, toggle);
    let tabId: number | undefined;
    void browser.tabs.getCurrent().then((tab) => (tabId = tab?.id));
    const onMessage = (message: unknown) => {
      const m = message as Partial<PagePickerMessage> | undefined;
      if (m?.type !== PAGE_PICKER_MESSAGE || m.tabId !== tabId) return undefined;
      // The same press the page already heard (Firefox): one toggle, not two.
      if (Date.now() - pressedAt > SAME_PRESS_MS) {
        box.current?.focus();
        pickerHere().toggle();
      }
      return Promise.resolve({ ok: true });
    };
    browser.runtime.onMessage.addListener(onMessage);
    return () => {
      stopKey();
      browser.runtime.onMessage.removeListener(onMessage);
      picker.current?.destroy();
      picker.current = undefined;
      for (const url of urls.current.splice(0)) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const keep = async () => {
    if (stage !== "keep") return;
    setStage("keeping");
    setError(undefined);
    try {
      const file = await fetch(mediaUrl).then((r) => r.blob());
      const reply = (await platform().messages.send(sampleKeep(await blobToDataUrl(file), location.href.split("#")[0]!, mediaUrl))) as SaveResponse | undefined;
      if (!reply?.ok) throw new Error(reply?.error ?? "no answer");
      setStage("reply");
    } catch (e) {
      setError(`That keep did not happen: ${e instanceof Error ? e.message : String(e)}.`);
      setStage("keep");
    }
  };

  const openPicker = () => {
    box.current?.focus();
    const p = pickerHere();
    if (!p.isOpen) p.open();
  };

  const send = () => {
    if (!inBox) return;
    setSent(inBox);
    setInBox(undefined);
    setStage("sent");
  };

  const kept = stage !== "keep" && stage !== "keeping";
  return (
    <figure className="tryit" aria-label="Try it here">
      <div className="post">
        <div className="post-head">
          <span className="avatar" />
          <b>r/reactiongifs</b>
          <span className="gk-muted">· 3h</span>
        </div>
        <p className="post-title">{SAMPLE_TITLE}</p>
        <div className="post-media">
          <img src={mediaUrl} alt="A face squinting sideways over the word Suspicious." />
          <button
            type="button"
            className={`fake-keep${kept ? " kept" : ""}`}
            onClick={() => void keep()}
            aria-disabled={kept || stage === "keeping"}
          >
            <Icon name={kept ? "check" : "star"} filled={!kept} />
            {kept ? moment("kept", theme) : "Keep"}
          </button>
        </div>
        <div className="comment">
          <span className="avatar small" />
          <span>
            <b>u/friday_deploys</b> <span className="gk-muted">· 2h</span>
            <span className="comment-text">{SAMPLE_COMMENT}</span>
          </span>
        </div>
        {sent && (
          <div className="reply-sent">
            <span className="avatar small you" />
            <span>
              <b>you</b> <span className="gk-muted">· now</span>
              <img src={sent} alt="Your reply: the picture you kept." />
            </span>
          </div>
        )}
        <div className={`reply${kept ? "" : " waiting"}`}>
          {/* Takes pictures from the picker only: typing here would go nowhere. */}
          <div
            ref={box}
            className="reply-box"
            role="textbox"
            aria-readonly="true"
            aria-disabled={!kept}
            aria-label="Reply to u/friday_deploys"
            tabIndex={kept ? 0 : -1}
            onClick={() => kept && stage !== "in-box" && openPicker()}
            data-empty={inBox ? undefined : "true"}
          >
            {inBox && <img src={inBox} alt="The picture, in the reply box." />}
          </div>
          <div className="reply-actions">
            {stage === "in-box" ? (
              <button type="button" className="gk-btn primary small" onClick={send}>
                Reply
              </button>
            ) : (
              <button type="button" className="gk-btn small" onClick={openPicker} disabled={!kept}>
                Open the picker
              </button>
            )}
          </div>
        </div>
      </div>
      <figcaption aria-live="polite">
        {error ? (
          <span className="welcome-error">{error}</span>
        ) : stage === "keep" || stage === "keeping" ? (
          "Go on, press Keep."
        ) : stage === "reply" ? (
          <>
            Now answer the comment with it: in the reply box press <PickerShortcut />, type <b>sus</b> and press <kbd className="gk-kbd">↵</kbd>.
          </>
        ) : stage === "in-box" ? (
          "In the box, like on any site. Reply when ready."
        ) : (
          "That's the whole move. Now do it for real on Reddit."
        )}
      </figcaption>
    </figure>
  );
}
