/**
 * Reading what a provider's dashboard shows, so setup is "copy the page,
 * paste it here" instead of nine fields: S3-style bucket keys (Cloudflare R2,
 * AWS, Backblaze B2, others) and AI API keys.
 */

import { extraAi } from "./extra-ai";

export interface FoundBucketKeys {
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  preset?: "aws" | "r2" | "b2" | "minio" | "custom";
}

const LABELS: Array<[keyof FoundBucketKeys, RegExp]> = [
  ["accessKeyId", /^(access[\s_-]*key[\s_-]*id|aws_access_key_id|key\s*id|keyid)\b/i],
  ["secretAccessKey", /^(secret[\s_-]*access[\s_-]*key|aws_secret_access_key|secret|application\s*key|applicationkey)\b/i],
  ["bucket", /^(bucket(\s*name)?|bucketname)\b/i],
  ["endpoint", /^(endpoint|s3\s*endpoint|s3\s*api)\b/i],
  ["region", /^(region)\b/i],
];

const clean = (v: string) => v.trim().replace(/^["'`]|["'`,;]$/g, "").trim();

/** A value after "Label:" on the same line, or the next non-empty line. */
function labelled(lines: string[]): Partial<FoundBucketKeys> {
  const out: Partial<FoundBucketKeys> = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    for (const [field, re] of LABELS) {
      if (out[field] || !re.test(line)) continue;
      const rest = line.replace(re, "").replace(/^[\s:=]+/, "");
      const value = rest ? rest : lines.slice(i + 1).find((l) => l.trim())?.trim();
      if (value && !LABELS.some(([, r]) => r.test(value))) (out as Record<string, string>)[field] = clean(value.split(/\s+/)[0]!);
    }
  }
  return out;
}

export function parseBucketKeys(text: string): FoundBucketKeys {
  const lines = text.split(/\r?\n/);
  const found: FoundBucketKeys = { ...labelled(lines) };
  const tokens = text.split(/[\s,;"'`]+/).map(clean).filter(Boolean);

  // Endpoints, with or without https://.
  const urls = tokens.filter((t) => /^(https?:\/\/)?[a-z0-9.-]+\.(r2\.cloudflarestorage\.com|amazonaws\.com|backblazeb2\.com)(\/.*)?$/i.test(t) || /^https?:\/\//i.test(t));
  if (found.endpoint && !/^https?:\/\//i.test(found.endpoint) && /\./.test(found.endpoint)) found.endpoint = `https://${found.endpoint}`;
  if (!found.endpoint || !/^https?:\/\//i.test(found.endpoint)) {
    const url = urls.find((u) => /cloudflarestorage|amazonaws|backblazeb2/i.test(u)) ?? urls.find((u) => /^https?:\/\//i.test(u) && !/dash\.cloudflare|console\.|docs\./i.test(u));
    if (url) found.endpoint = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  }
  if (found.endpoint) {
    // Just the origin: a bucket in the path becomes the bucket name.
    try {
      const u = new URL(found.endpoint);
      const firstPath = u.pathname.split("/").filter(Boolean)[0];
      if (firstPath && !found.bucket) found.bucket = firstPath;
      found.endpoint = u.origin;
    } catch {
      delete found.endpoint;
    }
  }

  // Keys without labels, by shape.
  if (!found.accessKeyId) found.accessKeyId = tokens.find((t) => /^(AKIA|ASIA)[0-9A-Z]{16}$/.test(t)) ?? tokens.find((t) => /^[0-9a-f]{32}$/.test(t) && !found.endpoint?.includes(t));
  if (!found.secretAccessKey)
    found.secretAccessKey = tokens.find((t) => /^[0-9a-f]{64}$/.test(t)) ?? tokens.find((t) => /^[A-Za-z0-9/+]{40}$/.test(t) && t !== found.accessKeyId);

  // Which provider, and the region its endpoint implies.
  const host = found.endpoint ? new URL(found.endpoint).hostname : "";
  if (/\.r2\.cloudflarestorage\.com$/.test(host)) {
    found.preset = "r2";
    found.region = "auto";
  } else if (/backblazeb2\.com$/.test(host)) {
    found.preset = "b2";
    found.region ??= host.match(/^s3\.([a-z0-9-]+)\.backblazeb2\.com$/)?.[1];
  } else if (/amazonaws\.com$/.test(host)) {
    found.preset = "aws";
    found.region ??= host.match(/s3[.-]([a-z0-9-]+)\.amazonaws\.com$/)?.[1];
  } else if (host) found.preset = /^(localhost|127\.)/.test(host) ? "minio" : "custom";
  else if (found.accessKeyId && /^(AKIA|ASIA)/.test(found.accessKeyId)) found.preset = "aws";

  for (const k of Object.keys(found) as Array<keyof FoundBucketKeys>) if (!found[k]) delete found[k];
  return found;
}

/** R2's endpoint from the account id (the long hex in the dashboard's address). */
export const r2Endpoint = (account: string) => `https://${account.trim().toLowerCase()}.r2.cloudflarestorage.com`;

export type AiKeyKind = "anthropic" | "openrouter" | "openai" | "gemini" | "fal";
/** Keys for tagging (read pictures and threads); the others are for picture editing. */
export const TAGGING_KEYS: readonly AiKeyKind[] = ["anthropic", "openrouter", "openai"];

/**
 * The provider an API key probably belongs to, from its prefix. Only a guess to
 * save a click: an unknown shape is asked about, and the provider's own check decides.
 */
export function detectAiKey(key: string): AiKeyKind | undefined {
  const k = key.trim();
  if (/^sk-ant-/.test(k)) return "anthropic";
  if (/^sk-or-/.test(k)) return "openrouter";
  if (/^sk-(proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}$/.test(k)) return "openai";
  // Google's older "standard" keys, and the "auth" keys AI Studio has made since mid-2026.
  if (/^AIza[0-9A-Za-z_-]{30,}$/.test(k) || /^AQ\.[0-9A-Za-z_.-]{20,}$/.test(k)) return "gemini";
  return undefined;
}

/** Pulls a key out of pasted text (a line like "API key: sk-..."). */
export function extractAiKey(text: string): string {
  const match = text.match(/sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|\bAQ\.[0-9A-Za-z_.-]{20,}/i);
  return match ? match[0] : text.trim();
}

/** Whose words a tagging error is in, for explainAiError: the provider the AI settings name. */
export function aiKindOf(s: { provider: string; openaiCompatible: { preset: string } }): AiKeyKind | "other" {
  if (s.provider === "anthropic" || s.provider === "gemini") return s.provider;
  if (s.provider === "openai-compatible" && (s.openaiCompatible.preset === "openrouter" || s.openaiCompatible.preset === "openai")) return s.openaiCompatible.preset;
  return "other";
}

/** A provider error, said so the user knows what to do. */
export function explainAiError(message: string, provider: AiKeyKind | "other"): string {
  const where = { anthropic: "Anthropic", openrouter: "OpenRouter", openai: "OpenAI", gemini: "Google", fal: "fal", other: "The provider" }[provider];
  // Sentences of ours that already say what to do stay as they are.
  if (/^(Reddit didn't say|You marked this one)/.test(message)) return message;
  // The extras' connection says what happened in words of its own, whoever the settings name.
  const theirs = extraAi()?.says?.(message);
  if (theirs) return theirs;
  if (/declined|refus|content rules|content[_ ]filter|safety|prohibited|blocked/i.test(message)) return `${where} declined to read this picture, under its own content rules. Asking again won't change that.`;
  if (/took longer than/i.test(message)) return `${where} took too long to answer, so the call was stopped. It is tried again by itself.`;
  if (/media file is missing/i.test(message)) return "The picture's file is not on this device, so there was nothing to send.";
  if (/credit|balance|billing|402|insufficient|quota/i.test(message)) return `${where} says the account has no credit left. Add some, then try again.`;
  if (/401|403|authenticat|invalid.*key|api[_ -]?key/i.test(message)) return `${where} did not accept this key. Check it was copied whole, or make a new one.`;
  if (/429|rate|overload|529/i.test(message)) return `${where} is busy right now. Try again in a minute.`;
  if (/could not reach|failed to fetch|networkerror|load failed/i.test(message)) return `Could not reach ${where}. Check the connection, or whether something blocks it.`;
  if (/model/i.test(message) && /not.*found|does not exist|unknown/i.test(message)) return `${where} does not offer that model to this key. Pick another one.`;
  return message;
}
