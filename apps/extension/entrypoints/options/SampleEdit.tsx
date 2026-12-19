import {
  CHANGE_CAPTION,
  EDIT_ORIGINS,
  type EditProviderId,
  type AiSettings,
  EditError,
  engineFor,
  estimateEditUsd,
  formatUsd,
  keyedProviders,
  keyFor,
  pickModel,
  planRuns,
} from "@gonnakeepthis/ai";
import { useState } from "react";
import { requestAccess } from "../../lib/permissions";

type Status = { kind: "idle" } | { kind: "busy"; text: string } | { kind: "ok"; text: string } | { kind: "error"; text: string };

/** Only keys of the person's own reach the sample (keyedProviders): the extras' connection never does. */
const PROVIDER_LABEL: Record<EditProviderId, string> = { gemini: "Google Gemini", fal: "fal", openrouter: "OpenRouter", openai: "OpenAI", extra: "AI" };

const SAMPLE_CAPTION = { top: "WHEN THE SAMPLE", bottom: "LOADS" };
const SAMPLE_NEW = "IT ACTUALLY WORKS";

/** A small made-up meme drawn here, so the sample run needs nothing from the library. */
async function drawSample(): Promise<{ blob: Blob; url: string }> {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 480;
  const g = c.getContext("2d")!;
  const sky = g.createLinearGradient(0, 0, 0, 480);
  sky.addColorStop(0, "#8fb4d9");
  sky.addColorStop(1, "#e9d8b8");
  g.fillStyle = sky;
  g.fillRect(0, 0, 640, 480);
  g.fillStyle = "#3b7a4a";
  g.fillRect(0, 360, 640, 120);
  // A cat-ish face.
  g.fillStyle = "#e8a25a";
  g.beginPath();
  g.arc(320, 290, 95, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(240, 230); g.lineTo(255, 150); g.lineTo(300, 205);
  g.moveTo(400, 230); g.lineTo(385, 150); g.lineTo(340, 205);
  g.fill();
  g.fillStyle = "#17131f";
  for (const x of [285, 355]) {
    g.beginPath();
    g.arc(x, 275, 12, 0, Math.PI * 2);
    g.fill();
  }
  g.font = "bold 56px Impact, 'Arial Narrow', sans-serif";
  g.textAlign = "center";
  g.lineWidth = 6;
  g.lineJoin = "round";
  g.strokeStyle = "#000";
  g.fillStyle = "#fff";
  for (const [text, y] of [[SAMPLE_CAPTION.top, 70], [SAMPLE_CAPTION.bottom, 455]] as const) {
    g.strokeText(text, 320, y);
    g.fillText(text, 320, y);
  }
  const blob = await new Promise<Blob>((resolve) => c.toBlob((b) => resolve(b!), "image/png"));
  return { blob, url: URL.createObjectURL(blob) };
}

/**
 * One paid sample edit, on a made-up meme drawn here, so a new picture key
 * can be tried before it is used on anything real. Sends nothing until clicked.
 */
export function SampleEdit({ settings }: { settings: AiSettings }) {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [sample, setSample] = useState<{ before: string; after?: string; cost?: string }>();
  const sampleModel = pickModel(CHANGE_CAPTION.id, keyedProviders(settings), settings.pictures.prefer);
  if (!sampleModel) return null;

  function onSample() {
    if (!sampleModel) return;
    const key = keyFor(sampleModel.provider, settings);
    if (!key) return;
    const origins = sampleModel.provider === "openai" || sampleModel.provider === "extra" ? [] : EDIT_ORIGINS[sampleModel.provider];
    const asked = requestAccess(origins);
    setStatus({ kind: "busy", text: `Sending the sample to ${PROVIDER_LABEL[sampleModel.provider]}…` });
    void asked.then(async (granted) => {
      if (!granted) return setStatus({ kind: "error", text: `The browser did not allow access to ${PROVIDER_LABEL[sampleModel.provider]}.` });
      const pic = await drawSample();
      setSample({ before: pic.url });
      const plan = planRuns(
        CHANGE_CAPTION,
        [{ id: "sample", image: { bytes: new Uint8Array(await pic.blob.arrayBuffer()), mimeType: "image/png", width: 640, height: 480 } }],
        { text: SAMPLE_NEW, oldText: `${SAMPLE_CAPTION.top} / ${SAMPLE_CAPTION.bottom}` },
        sampleModel,
      );
      const started = Date.now();
      try {
        const out = await engineFor(sampleModel.provider, () => sampleModel.falImageField ?? "image_urls").edit(plan.runs[0]!.request, {
          apiKey: key,
          model: sampleModel.model,
          onProgress: (s, pos) => setStatus({ kind: "busy", text: s === "queued" ? `Waiting in ${PROVIDER_LABEL[sampleModel.provider]}'s queue${pos ? ` (${pos} ahead)` : ""}…` : "Editing…" }),
        });
        const first = out.images[0]!;
        const after = URL.createObjectURL(new Blob([first.bytes as BlobPart], { type: first.mimeType }));
        const cost = out.costUsd !== undefined ? formatUsd(out.costUsd) : `about ${formatUsd(estimateEditUsd(sampleModel, 1))}`;
        setSample({ before: pic.url, after, cost });
        setStatus({ kind: "ok", text: `Done in ${Math.round((Date.now() - started) / 1000)} s with ${sampleModel.label}, ${cost}.` });
      } catch (e) {
        const err = e as Error;
        const hint =
          err instanceof EditError && err.kind === "quota" && sampleModel.provider === "gemini"
            ? " Google's picture models need billing turned on for this key's project in Google AI Studio."
            : "";
        setStatus({ kind: "error", text: `${err.message}${hint}` });
      }
    });
  }

  return (
    <div className="sample-edit">
      <button type="button" className="gk-btn small" disabled={status.kind === "busy"} onClick={onSample}>
        {status.kind === "busy" ? "Working…" : `Try a sample edit (about ${formatUsd(estimateEditUsd(sampleModel, 1))})`}
      </button>
      {status.kind !== "idle" && (
        <div className={`status ${status.kind === "error" ? "error" : status.kind === "ok" ? "ok" : ""}`} role="status">
          {status.text}
        </div>
      )}
      {sample && (
        <div className="edit-sample">
          <figure>
            <img src={sample.before} alt="The sample before" />
            <figcaption>Before</figcaption>
          </figure>
          <figure>
            {sample.after ? <img src={sample.after} alt={`The sample with the caption changed to ${SAMPLE_NEW}`} /> : <div className="edit-sample-wait" />}
            <figcaption>{sample.after ? `After: "${SAMPLE_NEW}"` : "Working…"}</figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}
