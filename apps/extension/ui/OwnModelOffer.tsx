import { downloadChromeBuiltin } from "@gonnakeepthis/ai";
import { useEffect, useState } from "react";
import { aiWatch, loadAiSettings, updateAiSettings } from "../lib/ai-settings";
import { MODEL_SIZE, OFFER_KEY, offerable, OWN_MODEL_CHECK_MESSAGE, OWN_MODEL_KEY, type OwnModel, reusable } from "../lib/own-model";
import { platform } from "../lib/platform";
import { Leaves } from "./components";

type Step = { kind: "ask" } | { kind: "getting"; fraction: number } | { kind: "done" } | { kind: "failed"; why: string };
type Offer = "download" | "use";

/**
 * The offer of the browser's own model. On a device that can run it but does
 * not have it yet: what it does, that nothing leaves, how big the download
 * is, and one button. On a device that has it while the person turned
 * tagging off: one button to use it again (AI sheet only). A device that
 * cannot run it is never offered anything. `once`: the library asks one time
 * on this device and remembers the answer; the AI sheet offers it whenever
 * it is open.
 */
export function OwnModelOffer({ once = false }: { once?: boolean }) {
  const [offer, setOffer] = useState<Offer>();
  const [step, setStep] = useState<Step>({ kind: "ask" });

  useEffect(() => {
    const p = platform();
    const read = async () => {
      const got = await p.storage.get([OWN_MODEL_KEY, OFFER_KEY]);
      const own = got[OWN_MODEL_KEY] as OwnModel | undefined;
      const stored = await loadAiSettings();
      const now: Offer | undefined = offerable(stored, own)
        ? once && got[OFFER_KEY] !== undefined
          ? undefined
          : "download"
        : !once && reusable(stored, own)
          ? "use"
          : undefined;
      // A shown offer stays while it downloads, so its progress and answer can be read.
      setOffer((was) => (was === "download" ? was : now));
    };
    void read().catch(() => undefined);
    return p.storage.watch([OWN_MODEL_KEY, ...aiWatch()], () => void read().catch(() => undefined));
  }, [once]);

  if (!offer) return null;
  const answer = (yes: boolean) => void platform().storage.set({ [OFFER_KEY]: yes ? "yes" : "no" }).catch(() => undefined);

  const get = () => {
    // Inside the click, before anything is awaited: Chrome fetches its model only on the person's gesture.
    const fetching = downloadChromeBuiltin((fraction) => setStep({ kind: "getting", fraction }));
    setStep({ kind: "getting", fraction: 0 });
    answer(true);
    void fetching
      .then(async () => {
        await platform().messages.send({ type: OWN_MODEL_CHECK_MESSAGE }).catch(() => undefined);
        setStep({ kind: "done" });
      })
      .catch((error: unknown) => setStep({ kind: "failed", why: error instanceof Error ? error.message : String(error) }));
  };
  const notNow = () => {
    answer(false);
    setOffer(undefined);
  };
  const use = () => void updateAiSettings((cur) => ({ ...cur, ownModel: true }));

  if (offer === "use")
    return (
      <div className="banner offer own-model-offer" role="status" data-testid="own-model-offer">
        <p>
          <b>Chrome's own AI model is on this device.</b> It can tag what you keep, for free.
        </p>
        <Leaves>every picture it reads.</Leaves>
        <div className="banner-actions">
          <button type="button" className="gk-btn small primary" onClick={use}>
            Tag with it
          </button>
        </div>
      </div>
    );

  return (
    <div className="banner offer own-model-offer" role="status" data-testid="own-model-offer">
      <p>
        <b>AI that runs on this device.</b> Chrome has its own AI model. It can read each picture you keep and add the words search
        finds it by. It costs nothing.
      </p>
      <Leaves>every picture it reads.</Leaves>
      {step.kind === "ask" && (
        <div className="banner-actions">
          <button type="button" className="gk-btn small primary" onClick={get}>
            Download it · {MODEL_SIZE}
          </button>
          {once && (
            <button type="button" className="gk-btn small ghost" onClick={notNow}>
              Not now
            </button>
          )}
        </div>
      )}
      {step.kind === "getting" && (
        <p className="offer-line">
          Chrome is downloading it: {Math.round(step.fraction * 100)}%. You can close this page; Chrome carries on, and tagging starts once
          it is here.
        </p>
      )}
      {step.kind === "done" && <p className="offer-line">It is here. New keeps are read as you keep them, and older ones a few at a time.</p>}
      {step.kind === "failed" && <p className="offer-line">Chrome could not download it: {step.why}</p>}
    </div>
  );
}
