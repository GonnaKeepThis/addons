import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createRouter, route } from "./router";

const options = { extensionId: "ext", extensionUrl: "chrome-extension://ext/" };
const page = { id: "ext", url: "chrome-extension://ext/library.html" };
const content = { id: "ext", url: "https://www.reddit.com/r/x", tab: { id: 1 } };

describe("createRouter", () => {
  const handle = vi.fn(async (req: { n: number }) => ({ ok: true, n: req.n * 2 }));
  const dispatch = createRouter(
    {
      "t/double": route({ from: ["content-script", "extension-page"], parse: (m) => z.object({ n: z.number() }).parse(m), handle }),
      "t/admin": route({ from: ["extension-page"], handle: () => ({ ok: true }) }),
    },
    options,
  );

  it("routes, validates and answers", async () => {
    expect(await dispatch({ type: "t/double", n: 2 }, content)).toEqual({ ok: true, n: 4 });
    expect(await dispatch({ type: "t/double", n: "2" }, content)).toEqual({ ok: false, error: "invalid request" });
  });

  it("enforces who may send what", async () => {
    expect(await dispatch({ type: "t/admin" }, page)).toEqual({ ok: true });
    expect(await dispatch({ type: "t/admin" }, content)).toEqual({ ok: false, error: "not allowed" });
    expect(await dispatch({ type: "t/double", n: 1 }, { ...content, id: "other" })).toEqual({ ok: false, error: "not allowed" });
  });

  it("leaves unknown messages to other listeners", () => {
    expect(dispatch({ type: "t/unknown" }, page)).toBeUndefined();
    expect(dispatch("junk", page)).toBeUndefined();
  });
});
