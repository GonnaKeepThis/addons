/**
 * "Connect OpenRouter": OpenRouter's PKCE flow for apps. The user logs in on
 * openrouter.ai and approves; OpenRouter hands back a code that becomes an
 * API key for this browser. No key to find, copy or paste.
 * https://openrouter.ai/docs/use-cases/oauth-pkce
 */

export const OPENROUTER_ORIGIN = "https://openrouter.ai/*";

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export function authUrl(callback: string, challenge: string): string {
  return `https://openrouter.ai/auth?callback_url=${encodeURIComponent(callback)}&code_challenge=${challenge}&code_challenge_method=S256`;
}

export interface IdentityApi {
  getRedirectURL(path?: string): string;
  launchWebAuthFlow(details: { url: string; interactive: boolean }): Promise<string | undefined>;
}

/** Runs the flow and returns the new key. Throws with a sentence the settings page can show. */
export async function connectOpenRouter(identity: IdentityApi | undefined, fetchFn: typeof fetch = fetch): Promise<string> {
  if (!identity?.launchWebAuthFlow) throw new Error("Your browser cannot open OpenRouter's sign-in from an extension. Paste a key instead.");
  const { verifier, challenge } = await pkcePair();
  const redirect = identity.getRedirectURL("openrouter");
  let back: string | undefined;
  try {
    back = await identity.launchWebAuthFlow({ url: authUrl(redirect, challenge), interactive: true });
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    throw new Error(/cancel|closed|not approve|did not/i.test(text) ? "The OpenRouter window was closed before connecting." : `OpenRouter sign-in failed: ${text}`);
  }
  const code = back ? new URL(back).searchParams.get("code") : null;
  if (!code) throw new Error("OpenRouter did not send a code back. Try again, or paste a key instead.");
  const response = await fetchFn("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
  });
  if (!response.ok) throw new Error(`OpenRouter refused the code (HTTP ${response.status}). Try again.`);
  const key = ((await response.json()) as { key?: string }).key;
  if (!key) throw new Error("OpenRouter answered without a key. Try again, or paste a key instead.");
  return key;
}
