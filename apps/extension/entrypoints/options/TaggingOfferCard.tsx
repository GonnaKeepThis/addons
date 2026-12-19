import { type AiSettings, createProvider, INTENT_VOCABULARY } from "@gonnakeepthis/ai";
import { useState } from "react";
import { acceptOffer, type TaggingOffer } from "../../lib/ai-features";
import { loadAiSettings, updateAiSettings } from "../../lib/ai-settings";
import { explainAiError } from "../../lib/credentials";
import { requestAccess } from "../../lib/permissions";
import { Leaves } from "../../ui/components";
import { StatusLine } from "./StatusLine";

/**
 * "Your Gemini key can tag too": a key the user already has, offered for
 * tagging in one tap where tagging isn't set up. Nothing is sent before the
 * tap; then one tiny test call, and tagging is on. Shown in Settings, AI
 * tagging and in the Your AI sheet, with the same words in both.
 */
export function TaggingOfferCard({ offer, onTaken }: { offer: TaggingOffer; onTaken?: (next: AiSettings) => void }) {
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; text: string; detail?: string }>({ kind: "idle" });
  const take = () => {
    // Inside the click, before any await, or the browser refuses.
    const granted = requestAccess(offer.origins);
    setState({ kind: "busy" });
    void (async () => {
      if (!(await granted)) return setState({ kind: "error", text: "Without access to Google the extension cannot reach Gemini. Nothing was changed." });
      const next = acceptOffer(await loadAiSettings(), offer);
      const provider = createProvider(next);
      if (!provider) return setState({ kind: "error", text: "The Gemini key isn't on this device any more. Nothing was changed." });
      try {
        // One small text-only call, so a refused key shows here and not on the first picture.
        await provider.enrich({
          frames: [],
          media: { mimeType: "image/png", animated: false },
          source: { site: "reddit", community: "ProgrammerHumor" },
          context: { postTitle: "My code compiled on the first try", parentText: "Did you run the tests though?", replies: ["the tests:"], score: 4200 },
          intentVocabulary: INTENT_VOCABULARY,
        });
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        return setState({ kind: "error", text: `${explainAiError(raw, "gemini")} Nothing was changed.`, detail: raw });
      }
      const taken = await updateAiSettings((cur) => acceptOffer(cur, offer));
      setState({ kind: "idle" });
      onTaken?.(taken);
    })();
  };
  const price = offer.perItem !== undefined ? ` About $${offer.perItem.toFixed(3)} a picture, on your Google bill.` : "";
  return (
    <div className="ai-offer" data-testid="tagging-offer">
      <p>
        <b>
          Your {offer.keyName} (····{offer.last4}) can tag what you keep too.
        </b>{" "}
        It names the meme, reads its text and adds when-to-post-it tags, so search finds it later.
      </p>
      <Leaves to={offer.to}>each picture you keep from Reddit, its caption and a few lines of the thread around it, once per picture.{price}</Leaves>
      <p className="gk-muted small">Not from chats, your files or other sites until you switch them on. A keep you mark not for AI is never sent.</p>
      <p className="ai-offer-go">
        <button type="button" className="gk-btn primary" disabled={state.kind === "busy"} onClick={take}>
          {state.kind === "busy" ? "Checking the key…" : "Use it for tagging"}
        </button>
        <span className="gk-muted small">New pictures are read as you keep them; older ones when you say so.</span>
      </p>
      {state.kind === "error" && (
        <StatusLine state="error" detail={state.detail}>
          {state.text}
        </StatusLine>
      )}
    </div>
  );
}
