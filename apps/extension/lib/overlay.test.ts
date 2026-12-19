// @vitest-environment happy-dom
import { redditAdapter } from "@gonnakeepthis/adapter-reddit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mountOverlay } from "./overlay";
import { OVERLAY_KEY } from "./overlay-settings";
import { moment } from "../ui/copy";

type Listener = (changes: Record<string, { newValue?: unknown; oldValue?: unknown }>, area: string) => void;

function fakeApi(initial?: unknown) {
  const store: Record<string, unknown> = initial === undefined ? {} : { [OVERLAY_KEY]: initial };
  const listeners = new Set<Listener>();
  const messageListeners = new Set<(m: unknown) => Promise<unknown> | undefined>();
  return {
    store,
    storage: {
      local: {
        get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
        set: async (items: Record<string, unknown>) => {
          const changes = Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { oldValue: store[k], newValue: v }]));
          Object.assign(store, items);
          for (const l of listeners) l(changes, "local");
        },
      },
      onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
    },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string }): Promise<unknown> =>
        m.type === "gonnakeepthis/shortcuts" ? { keep: "Alt+Shift+S" } : { ok: true, status: "saved", id: "x" },
      ),
      onMessage: {
        addListener: (l: (m: unknown) => Promise<unknown> | undefined) => messageListeners.add(l),
        removeListener: (l: (m: unknown) => Promise<unknown> | undefined) => messageListeners.delete(l),
      },
    },
    /** What the worker's shortcut would get back from the tab. */
    shortcut: () => [...messageListeners].map((l) => l({ type: "gonnakeepthis/keep-focused" })).find(Boolean),
  };
}

const host = () => document.querySelector("gonnakeepthis-save");
const toast = () => document.querySelector("gonnakeepthis-toast")?.shadowRoot?.querySelector(".toast");

let unmount: () => void = () => {};
afterEach(() => {
  unmount();
  document.querySelector("gonnakeepthis-toast")?.remove();
});

describe("mountOverlay", () => {
  it("shows the button by default and follows the switch without a reload", async () => {
    const api = fakeApi();
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await vi.waitFor(() => expect(host()).not.toBeNull());
    await api.storage.local.set({ [OVERLAY_KEY]: { enabled: false, hiddenOn: [] } });
    expect(host()).toBeNull();
    expect(toast()?.querySelector(".title")?.textContent).toBe("Keep buttons off everywhere");
    await api.storage.local.set({ [OVERLAY_KEY]: { enabled: true, hiddenOn: [] } });
    expect(host()).not.toBeNull();
  });

  it("stays hidden on a site the user hid it on", async () => {
    const api = fakeApi({ enabled: true, hiddenOn: ["reddit"] });
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await new Promise((r) => setTimeout(r, 10));
    expect(host()).toBeNull();
  });

  it("has no x on a picture that is not kept: the x never hides the buttons", async () => {
    document.body.innerHTML = `<shreddit-post permalink="/r/a/comments/p1/x/"><img id="media" src="https://preview.redd.it/a.png?width=300" width="300" height="200"></shreddit-post>`;
    const api = fakeApi();
    api.runtime.sendMessage.mockImplementation(async (m: { type: string }) => (m.type === "gonnakeepthis/kept" ? {} : { keep: "" }));
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await vi.waitFor(() => expect(host()).not.toBeNull());
    document.getElementById("media")!.dispatchEvent(new Event("pointerover", { bubbles: true, composed: true }));
    await new Promise((r) => setTimeout(r, 10));
    const wrap = host()!.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
    expect(wrap.style.display).toBe("block");
    expect(wrap.hasAttribute("data-kept")).toBe(false);
    expect(host()!.shadowRoot!.querySelector("button.hide")).toBeNull();
  });

  it("the x on a Kept sticker takes it out of the library, and Undo puts it back", async () => {
    document.body.innerHTML = `<shreddit-post permalink="/r/a/comments/p1/x/"><img id="media" src="https://preview.redd.it/a.png?width=300" width="300" height="200"></shreddit-post>`;
    const api = fakeApi();
    let inLibrary = true;
    api.runtime.sendMessage.mockImplementation(async (m: { type: string; id?: string }) => {
      if (m.type === "gonnakeepthis/kept") return inLibrary ? { id: "abc" } : {};
      if (m.type === "gonnakeepthis/unkeep") return (inLibrary = false), { ok: true };
      if (m.type === "gonnakeepthis/unkeep-undo") return (inLibrary = true), { ok: true };
      return { keep: "" };
    });
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await vi.waitFor(() => expect(host()).not.toBeNull());
    document.getElementById("media")!.dispatchEvent(new Event("pointerover", { bubbles: true, composed: true }));
    const root = host()!.shadowRoot!;
    const keep = root.querySelector<HTMLButtonElement>("button.keep")!;
    await vi.waitFor(() => expect(keep.textContent).toBe("Kept"));
    const x = root.querySelector<HTMLButtonElement>("button.unkeep")!;
    expect(x.title).toBe("Unkeep");
    expect(root.querySelector(".wrap")!.hasAttribute("data-kept")).toBe(true);
    x.click();
    await vi.waitFor(() => expect(keep.textContent).toBe("Keep"));
    expect(api.runtime.sendMessage).toHaveBeenCalledWith({ type: "gonnakeepthis/unkeep", id: "abc" });
    expect(root.querySelector(".wrap")!.hasAttribute("data-kept")).toBe(false);
    expect(toast()?.querySelector(".title")?.textContent).toBe(moment("unkept"));
    expect(api.store[OVERLAY_KEY]).toBeUndefined();
    toast()!.querySelector<HTMLButtonElement>(".act")!.click();
    await vi.waitFor(() => expect(keep.textContent).toBe("Kept"));
    expect(api.runtime.sendMessage).toHaveBeenCalledWith({ type: "gonnakeepthis/unkeep-undo", id: "abc" });
  });
});

describe("keyboard keep", () => {
  const post = () => {
    document.body.innerHTML = `
      <shreddit-post permalink="/r/a/comments/p1/x/">
        <a id="link" href="/r/a/comments/p1/x/"><img id="media" src="https://preview.redd.it/a.png?width=300" width="300" height="200"></a>
      </shreddit-post>
      <a id="plain" href="/elsewhere">text</a>`;
  };
  const keep = () => host()?.shadowRoot?.querySelector<HTMLButtonElement>("button.keep");
  // happy-dom has no :focus-visible; keyboard focus is what the page would report.
  const focusByKeyboard = (el: HTMLElement) => {
    const matches = el.matches.bind(el);
    el.matches = (sel: string) => (sel === ":focus-visible" ? true : matches(sel));
    el.focus();
  };

  it("shows for keyboard focus on a link around a picture, with the shortcut, and the shortcut keeps it", async () => {
    post();
    const api = fakeApi();
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await vi.waitFor(() => expect(host()).not.toBeNull());
    await new Promise((r) => setTimeout(r, 10));
    focusByKeyboard(document.getElementById("link")!);
    expect(keep()!.parentElement!.style.display).toBe("block");
    expect(keep()!.textContent).toBe("Keep · Alt+Shift+S");
    expect(document.activeElement?.id).toBe("link");
    expect(await api.shortcut()).toBe("keeping");
    await vi.waitFor(() => expect(keep()!.textContent).toBe(moment("kept")));
    expect(document.activeElement?.id).toBe("link");
  });

  it("hides when focus moves on, and says so when there is nothing to keep", async () => {
    post();
    const api = fakeApi();
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await vi.waitFor(() => expect(host()).not.toBeNull());
    focusByKeyboard(document.getElementById("link")!);
    focusByKeyboard(document.getElementById("plain")!);
    expect(keep()!.parentElement!.style.display).toBe("none");
    expect(await api.shortcut()).toBe("nothing");
    expect(toast()?.querySelector(".title")?.textContent).toBe("Nothing to keep yet");
  });

  it("respects the switch: off means no button, and the shortcut offers to turn it on", async () => {
    post();
    const api = fakeApi({ enabled: true, hiddenOn: ["reddit"] });
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await new Promise((r) => setTimeout(r, 10));
    focusByKeyboard(document.getElementById("link")!);
    expect(host()).toBeNull();
    expect(await api.shortcut()).toBe("off");
    expect(toast()?.querySelector(".title")?.textContent).toBe("Keep buttons are off on Reddit");
    toast()!.querySelector<HTMLButtonElement>(".act")!.click();
    await vi.waitFor(() => expect(host()).not.toBeNull());
  });

  it("a control beside the picture speaks for it when its post has just that one, never when it has two", async () => {
    document.body.innerHTML = `
      <shreddit-post permalink="/r/a/comments/p1/x/">
        <a id="full" href="/r/a/comments/p1/x/">title</a>
        <img src="https://preview.redd.it/a.png?width=300" width="300" height="200">
      </shreddit-post>
      <shreddit-post permalink="/r/a/comments/p2/y/">
        <button id="vote">up</button>
        <img src="https://preview.redd.it/b.png?width=300" width="300" height="200">
        <img src="https://preview.redd.it/c.png?width=300" width="300" height="200">
      </shreddit-post>`;
    const api = fakeApi();
    unmount = mountOverlay(redditAdapter, "reddit", api);
    await vi.waitFor(() => expect(host()).not.toBeNull());
    focusByKeyboard(document.getElementById("full")!);
    expect(keep()!.parentElement!.style.display).toBe("block");
    focusByKeyboard(document.getElementById("vote")!);
    expect(keep()!.parentElement!.style.display).toBe("none");
  });
});
