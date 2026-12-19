import { describe, expect, it } from "vitest";
import { aiKindOf, detectAiKey, explainAiError, extractAiKey, parseBucketKeys } from "./credentials";

describe("parseBucketKeys", () => {
  it("reads Cloudflare R2's token page as pasted", () => {
    const page = `Account API token created
Token value
abcDEFtoken_value_not_needed
Use this token for authenticating against the Cloudflare API:
Access Key ID
3f9a1c0e7b2d4e6f8a9b0c1d2e3f4a5b
Secret Access Key
9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d
Use jurisdiction-specific endpoints for S3 clients:
Default
https://4b2c9e1f0a7d6c5b4a3f2e1d0c9b8a7f.r2.cloudflarestorage.com`;
    expect(parseBucketKeys(page)).toEqual({
      accessKeyId: "3f9a1c0e7b2d4e6f8a9b0c1d2e3f4a5b",
      secretAccessKey: "9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d",
      endpoint: "https://4b2c9e1f0a7d6c5b4a3f2e1d0c9b8a7f.r2.cloudflarestorage.com",
      region: "auto",
      preset: "r2",
    });
  });

  it("reads Backblaze's new key box and the bucket's endpoint", () => {
    const text = `Success! Your new application key has been created.
keyID:
0051a2b3c4d5e6f0000000003
keyName:
memes
applicationKey:
K005abcdefghijklmnopqrstuvwxyz1
Endpoint: s3.eu-central-003.backblazeb2.com`;
    expect(parseBucketKeys(text)).toMatchObject({
      accessKeyId: "0051a2b3c4d5e6f0000000003",
      secretAccessKey: "K005abcdefghijklmnopqrstuvwxyz1",
      endpoint: "https://s3.eu-central-003.backblazeb2.com",
      region: "eu-central-003",
      preset: "b2",
    });
  });

  it("reads an AWS credentials file and a bucket URL", () => {
    const text = `aws_access_key_id = AKIAIOSFODNN7EXAMPLE
aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
https://s3.eu-central-1.amazonaws.com/my-memes`;
    expect(parseBucketKeys(text)).toEqual({
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      endpoint: "https://s3.eu-central-1.amazonaws.com",
      bucket: "my-memes",
      region: "eu-central-1",
      preset: "aws",
    });
  });

  it("finds nothing in unrelated text", () => {
    expect(parseBucketKeys("hello there")).toEqual({});
  });
});

describe("AI keys", () => {
  it("tells providers apart by prefix", () => {
    expect(detectAiKey("sk-ant-api03-abcdefghijklmnopqrstuvwxyz")).toBe("anthropic");
    expect(detectAiKey(" sk-or-v1-0123456789abcdef0123456789 ")).toBe("openrouter");
    expect(detectAiKey("sk-proj-abcdefghijklmnopqrstuvwxyz012345")).toBe("openai");
    expect(detectAiKey("hunter2")).toBeUndefined();
    expect(detectAiKey("AIzaSyA0123456789abcdefghijklmnopqrstu")).toBe("gemini");
    expect(detectAiKey("AQ.Ab8RN6Jx0123456789abcdefghijklmnopqrstuvwxyz_-")).toBe("gemini");
    expect(detectAiKey("totally-not-a-known-key-0123456789")).toBeUndefined();
    expect(detectAiKey("1a2b3c4d-1111-2222-3333-444455556666:0123456789abcdef0123456789abcdef")).toBeUndefined(); // fal is no longer offered: its keys are asked about
    expect(extractAiKey("GEMINI_API_KEY=AIzaSyA0123456789abcdefghijklmnopqrstu")).toBe("AIzaSyA0123456789abcdefghijklmnopqrstu");
    expect(extractAiKey("key: AQ.Ab8RN6Jx0123456789abcdefghij")).toBe("AQ.Ab8RN6Jx0123456789abcdefghij");
  });
  it("pulls a key out of a pasted line", () => {
    expect(extractAiKey("API key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz (keep it secret)")).toBe("sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
  });
  it("says what to do about common errors", () => {
    expect(explainAiError("the API key was rejected", "openrouter")).toMatch(/OpenRouter did not accept this key/);
    expect(explainAiError("Anthropic rejected the request: 400 Your credit balance is too low", "anthropic")).toMatch(/no credit/);
  });
  it("says a refusal as a refusal, and that asking again will not help", () => {
    expect(explainAiError("the model declined to describe this item", "anthropic")).toBe("Anthropic declined to read this picture, under its own content rules. Asking again won't change that.");
    expect(explainAiError("the model declined: the provider's content rules stopped it", "gemini")).toMatch(/^Google declined to read this picture/);
    expect(explainAiError("HTTP 400 from https://x: PROHIBITED_CONTENT", "other")).toMatch(/^The provider declined/);
  });
  it("says a slow answer, a missing file, and leaves our own sentences alone", () => {
    expect(explainAiError("describe took longer than 60 s", "gemini")).toMatch(/Google took too long/);
    expect(explainAiError("the media file is missing", "gemini")).toMatch(/not on this device/);
    const ours = "You marked this one not for AI. Lift the mark first.";
    expect(explainAiError(ours, "gemini")).toBe(ours);
  });
  it("names whose words an error is in", () => {
    expect(aiKindOf({ provider: "gemini", openaiCompatible: { preset: "openrouter" } })).toBe("gemini");
    expect(aiKindOf({ provider: "openai-compatible", openaiCompatible: { preset: "openrouter" } })).toBe("openrouter");
    expect(aiKindOf({ provider: "openai-compatible", openaiCompatible: { preset: "ollama" } })).toBe("other");
  });
});
