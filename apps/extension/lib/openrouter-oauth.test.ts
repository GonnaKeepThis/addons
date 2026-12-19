import { describe, expect, it } from "vitest";
import { authUrl, connectOpenRouter, pkcePair } from "./openrouter-oauth";

describe("OpenRouter connect", () => {
  it("makes an S256 challenge from the verifier", async () => {
    const { verifier, challenge } = await pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(authUrl("https://x.chromiumapp.org/openrouter", challenge)).toContain("code_challenge_method=S256");
  });
  it("trades the returned code for a key", async () => {
    let sent: { code?: string; code_verifier?: string } = {};
    const identity = {
      getRedirectURL: (p?: string) => `https://abc.chromiumapp.org/${p}`,
      launchWebAuthFlow: async ({ url }: { url: string }) => {
        expect(url).toContain(encodeURIComponent("https://abc.chromiumapp.org/openrouter"));
        return "https://abc.chromiumapp.org/openrouter?code=xyz";
      },
    };
    const key = await connectOpenRouter(identity, (async (_u: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ key: "sk-or-v1-new" }));
    }) as unknown as typeof fetch);
    expect(key).toBe("sk-or-v1-new");
    expect(sent.code).toBe("xyz");
    expect(sent.code_verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it("explains a closed window", async () => {
    const identity = { getRedirectURL: () => "https://r/", launchWebAuthFlow: async () => Promise.reject(new Error("The user did not approve access.")) };
    await expect(connectOpenRouter(identity)).rejects.toThrow(/closed before connecting/);
  });
});
