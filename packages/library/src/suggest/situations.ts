/**
 * What kind of moment a reply answers, read from the text being replied to.
 *
 * Two vocabularies on purpose. A situation describes the comment ("bad
 * news", "a brag"); a stance is what a reaction picture does (the intents in
 * INTENT_VOCABULARY: "this is fine", "unimpressed"). A reaction often inverts
 * its context: the funny reply to "prod is down" is the ironic "this is
 * fine", not "fail". So situations are matched against the comment, stances
 * against the pictures, and the link between them is a prior that the user's
 * own history overrides (see model.ts).
 *
 * v0 is cue phrases, English first with a few Romanian and German ones. It
 * runs on the device and never sees anything but the one comment.
 */

export const SITUATIONS = [
  "bad news",
  "good news",
  "brag",
  "question",
  "hot take",
  "joke",
  "complaint",
  "drama",
  "prediction",
  "wholesome",
  "unbelievable",
  "thanks",
  "greeting",
  "relatable",
  "stress",
  "doubtful claim",
] as const;
export type Situation = (typeof SITUATIONS)[number];

/** A cue is a lowercase word sequence matched on word boundaries, or a symbol/emoji matched anywhere. */
export const SITUATION_CUES: Record<Situation, string[]> = {
  "bad news": [
    "prod is down", "production is down", "it broke", "broke", "broken", "crashed", "outage", "failed", "lost my", "got fired",
    "laid off", "rejected", "didn't make it", "rip", "passed away", "we lost", "bad news", "deleted", "it's over", "ruined",
    "e-ngropat", "s-a stricat", "kaputt", "abgestürzt",
  ],
  "good news": [
    "got the job", "got hired", "passed", "i passed", "engaged", "promoted", "we won", "finally", "good news", "accepted",
    "it worked", "shipped", "graduated", "am reușit", "geschafft", "🎉", "🥳",
  ],
  "brag": [
    "just bought", "my new", "look at my", "i built", "i made", "check out my", "rate my", "proud of my", "personal best",
    "my setup", "flex", "humble brag", "💪",
  ],
  "question": [
    "how do i", "how do you", "what is", "what's the", "why does", "why do", "does anyone", "can someone", "eli5", "any tips",
    "is it just me", "how to", "cum fac", "wie kann", "?",
  ],
  "hot take": [
    "unpopular opinion", "hot take", "change my mind", "controversial", "fight me", "overrated", "underrated", "am i the only one",
    "debate me", "objectively", "i'll say it",
  ],
  "joke": ["lol", "lmao", "lmfao", "haha", "hahaha", "rofl", "joke", "pun", "dad joke", "😂", "🤣", "💀"],
  "complaint": [
    "i hate", "so annoying", "annoying", "ugh", "worst", "why is it", "every time", "sick of", "tired of", "fed up", "rant",
    "can't stand", "mă enervează", "nervt",
  ],
  "drama": [
    "drama", "beef", "fight", "argument", "the comments", "edit:", "update:", "exposed", "called out", "meltdown", "tea", "🍿",
  ],
  "prediction": ["called it", "i told you", "told you", "knew it", "as predicted", "saw it coming", "as expected", "predict"],
  "wholesome": [
    "cute", "adorable", "my dog", "my cat", "grandma", "grandpa", "my son", "my daughter", "faith in humanity", "wholesome",
    "first time", "❤️", "🥹", "🥰",
  ],
  "unbelievable": [
    "can't believe", "no way", "wtf", "insane", "unbelievable", "holy", "what the", "how is this", "this is real", "nu pot să cred",
    "krass", "😱", "🤯",
  ],
  "thanks": ["thanks", "thank you", "appreciate it", "much appreciated", "mersi", "mulțumesc", "danke", "🙏"],
  "greeting": ["hello", "hi everyone", "hey all", "new here", "first post", "goodbye", "i'm leaving", "bye", "salut", "hallo", "👋"],
  "relatable": ["me irl", "me when", "mfw", "when you", "be like", "nobody:", "literally me", "story of my life", "same energy"],
  "stress": [
    "deadline", "exam", "interview", "monday", "no sleep", "burnout", "overtime", "on call", "nervous", "anxious", "panic",
    "examen", "prüfung",
  ],
  "doubtful claim": ["source?", "sauce", "sounds fake", "fake", "citation needed", "trust me", "allegedly", "conspiracy", "sus", "🤔"],
};

/**
 * Which stances usually fit a situation, strongest first. A starting point
 * only: each user's picks reweigh it (model.ts), so a sarcastic user's "good
 * news" can drift to "unimpressed".
 */
export const STANCE_PRIOR: Record<Situation, string[]> = {
  "bad news": ["this is fine", "crying", "sadness", "facepalm", "fail", "defeat", "chaos"],
  "good news": ["celebration", "hype", "applause", "good job", "victory", "wholesome"],
  "brag": ["unimpressed", "flex", "applause", "eye roll", "smug", "good job"],
  "question": ["thinking", "confusion", "facepalm", "speechless"],
  "hot take": ["disagreement", "agreement", "mic drop", "eye roll", "watching drama", "suspicious"],
  "joke": ["laughing", "not funny", "cringe", "applause"],
  "complaint": ["relatable", "agreement", "anger", "calm down", "tired", "eye roll"],
  "drama": ["watching drama", "chaos", "shock", "gotcha"],
  "prediction": ["told you so", "smug", "mic drop", "gotcha"],
  "wholesome": ["love", "wholesome", "crying", "approval"],
  "unbelievable": ["shock", "mind blown", "speechless", "suspicious", "plot twist"],
  "thanks": ["thank you", "wholesome", "good job", "approval"],
  "greeting": ["hello", "goodbye", "wholesome"],
  "relatable": ["relatable", "laughing", "self deprecation", "agreement"],
  "stress": ["nervous", "this is fine", "tired", "fear", "cope"],
  "doubtful claim": ["suspicious", "eye roll", "thinking", "gotcha", "denial"],
};

interface Cue {
  situation: Situation;
  re?: RegExp;
  plain?: string;
  weight: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const wordy = (s: string) => /^[\p{L}\p{N}]/u.test(s) && /[\p{L}\p{N}]$/u.test(s);

/**
 * Compiled on first use, not when the module loads: two hundred Unicode
 * regular expressions took about 45 ms, and the worker loads this module
 * every time it wakes, for a picker that may never open.
 */
let compiled: Cue[] | undefined;
const cues = (): Cue[] =>
  (compiled ??= (Object.entries(SITUATION_CUES) as Array<[Situation, string[]]>).flatMap(([situation, list]) =>
    list.map((c): Cue =>
      wordy(c)
        ? { situation, re: new RegExp(`(^|[^\\p{L}\\p{N}'])${escape(c)}($|[^\\p{L}\\p{N}'])`, "u"), weight: c.includes(" ") ? 1.6 : 1 }
        : // "?" alone is a weak cue: plenty of statements carry one.
          { situation, plain: c, weight: c === "?" ? 0.5 : 1.2 },
    ),
  ));

export type SituationScores = Map<Situation, number>;

/** Situations the text reads as, the strongest scored 1. Empty when no cue fires. */
export function readSituation(text: string): SituationScores {
  const lower = text.toLowerCase();
  const raw = new Map<Situation, number>();
  for (const c of cues()) {
    const hit = c.re ? c.re.test(lower) : lower.includes(c.plain!);
    if (hit) raw.set(c.situation, (raw.get(c.situation) ?? 0) + c.weight);
  }
  if (raw.size === 0) return raw;
  const top = Math.max(...raw.values());
  return new Map([...raw].map(([s, v]) => [s, v / top]));
}
