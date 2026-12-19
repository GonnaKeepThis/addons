import { type Capture, type StorageProvider, saveDraft } from "@gonnakeepthis/core";
import { withTags } from "./edit";

/** A fake capture for development and tests; nothing here comes from Reddit. */
export interface DemoSpec {
  label: string;
  colour: string;
  community: string;
  postTitle: string;
  parentText: string;
  replies: string[];
  tags: string[];
  nsfw?: boolean;
  favourite?: boolean;
  uses?: number;
}

export const DEMO_SPECS: readonly DemoSpec[] = [
  { label: "sure jan", colour: "#c0392b", community: "funny", postTitle: "My cat thinks she runs the house", parentText: "I'm totally going to the gym tomorrow", replies: ["the accuracy", "saving this"], tags: ["disbelief", "sarcasm"], uses: 7, favourite: true },
  { label: "this is fine", colour: "#e67e22", community: "ProgrammerHumor", postTitle: "Deploying on a Friday", parentText: "prod is down but the dashboard is green", replies: ["every sprint"], tags: ["denial", "chaos"], uses: 12 },
  { label: "slow clap", colour: "#16a085", community: "AskReddit", postTitle: "What's the dumbest thing you've done at work?", parentText: "I replied-all to the whole company", replies: ["legend"], tags: ["sarcastic applause"], uses: 3 },
  { label: "wait what", colour: "#2980b9", community: "todayilearned", postTitle: "TIL octopuses have three hearts", parentText: "and blue blood", replies: ["nature is weird"], tags: ["confusion", "surprise"] },
  { label: "nailed it", colour: "#8e44ad", community: "Wellthatsucks", postTitle: "Tried to bake a birthday cake", parentText: "it looked nothing like the picture", replies: ["10/10 would eat"], tags: ["fail", "irony"], uses: 1 },
  { label: "escalated", colour: "#2c3e50", community: "TikTokCringe", postTitle: "Neighbour dispute over a hedge", parentText: "then the police arrived", replies: ["that escalated quickly"], tags: ["this escalated"] },
  { label: "cringe", colour: "#d35400", community: "cringe", postTitle: "Proposal at a football match", parentText: "she said no", replies: ["oof", "second-hand embarrassment"], tags: ["cringe"], nsfw: true },
  { label: "party", colour: "#27ae60", community: "aww", postTitle: "Finally adopted a dog after 10 years of waiting", parentText: "congrats!!", replies: ["best day"], tags: ["celebration", "wholesome"], favourite: true, uses: 4 },
  { label: "smug", colour: "#7f8c8d", community: "europe", postTitle: "Trains in Germany are on time, apparently", parentText: "told you so", replies: ["source?"], tags: ["smug agreement"] },
  { label: "hmm", colour: "#34495e", community: "explainlikeimfive", postTitle: "ELI5 how do magnets work", parentText: "nobody actually knows", replies: ["physicists hate this"], tags: ["thinking", "doubt"] },
];

/** 1x1 PNG, for environments without a canvas. */
export const TINY_PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

/**
 * Saves the demo set through the real pipeline. `render` turns a spec into
 * file bytes; each must differ, because captures are keyed by content hash.
 */
export async function seedLibrary(
  storage: StorageProvider,
  render: (spec: DemoSpec, index: number) => Promise<Blob>,
  specs: readonly DemoSpec[] = DEMO_SPECS,
  now = Date.now(),
): Promise<Capture[]> {
  const out: Capture[] = [];
  for (const [i, spec] of specs.entries()) {
    const created = new Date(now - i * 36e5 * 7);
    const slug = spec.label.replace(/\W+/g, "-");
    const result = await saveDraft(
      {
        file: await render(spec, i),
        source: {
          site: "reddit",
          permalink: `https://www.reddit.com/r/${spec.community}/comments/demo${i}/${slug}/`,
          originalMediaUrl: `https://i.redd.it/demo-${slug}.png`,
          community: spec.community,
          author: `demo_user_${i}`,
          nsfw: spec.nsfw ?? false,
        },
        context: { postTitle: spec.postTitle, parentText: spec.parentText, replies: spec.replies, score: 100 * (i + 1) },
      },
      storage,
      { now: () => created },
    );
    let capture = withTags(result.capture, spec.tags, created);
    capture = {
      ...capture,
      user: { ...capture.user, favourite: spec.favourite ?? false },
      usage: spec.uses ? { count: spec.uses, lastUsedAt: created.toISOString(), recent: [] } : capture.usage,
    };
    await storage.putCapture(capture);
    out.push(capture);
  }
  return out;
}
