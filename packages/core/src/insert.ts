import type { InsertResult } from "./adapter";

/**
 * Putting a picture into a site's reply box the way the site's own paste
 * does: a paste event that carries the file. Every modern composer (Discord,
 * Slack, WhatsApp Web, X, GitHub, Bluesky, Reddit) uploads a pasted file as an
 * attachment of the draft, and a GIF or a video stays animated, which the
 * clipboard cannot do (it holds a still PNG only). Nothing is sent: the user
 * still presses the site's own Send.
 *
 * A synthetic event has no default action, so a page that does not handle
 * file pastes is left exactly as it was. A page that handles one calls
 * preventDefault, which is how we tell it took the file; where the site's
 * answer can be seen (an attachment preview, markdown in a textarea) we wait
 * for it, so "inserted" means the user can see the picture in the draft.
 */

export interface InsertOptions {
  /** Where the attachment preview shows up; watched for new pictures. Default: the editor's form, else a few levels up. */
  root?: Element;
  /**
   * Whether the draft now shows the file. Checked after the paste until it
   * says yes or the time runs out. Default: a new picture or video under
   * `root`, or a changed value for a textarea.
   */
  confirm?: () => boolean;
  /** A file input to fill when the paste is not taken (X's media button). */
  fileInput?: () => HTMLInputElement | null | undefined;
  /** Also try a drop on the editor when the paste is not taken. */
  drop?: boolean;
  timeoutMs?: number;
  /** A taken paste that showed nothing in time still counts, unconfirmed. Default true. */
  trustTaken?: boolean;
}

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export function asFile(blob: Blob, base = "reaction"): File {
  if (typeof File !== "undefined" && blob instanceof File && blob.name) return blob;
  const ext = EXTENSIONS[blob.type] ?? blob.type.split("/")[1] ?? "png";
  return new File([blob], `${base}.${ext}`, { type: blob.type });
}

const MEDIA = "img, video, canvas, picture";

function defaultRoot(editor: Element): Element {
  const form = editor.closest("form");
  if (form) return form;
  let el: Element = editor;
  for (let i = 0; i < 4 && el.parentElement; i++) el = el.parentElement;
  return el;
}

/** Counts pictures under a root, so a new attachment preview can be noticed. */
export function mediaCount(root: Element): number {
  return root.querySelectorAll(MEDIA).length;
}

function transferOf(file: File): DataTransfer {
  const transfer = new DataTransfer();
  transfer.items.add(file);
  return transfer;
}

/**
 * A file ready to hand to the page inside an event.
 *
 * Firefox has two walls here, both measured on live Reddit (Firefox 161):
 * its ClipboardEvent constructor ignores clipboardData and hands the page an
 * empty one, and items a content script adds to its own DataTransfer are
 * hidden from the page. So in a Firefox content script the DataTransfer and
 * the File are built with the page's own constructors (wrappedJSObject,
 * cloneInto) and set on the page's view of the event. Elsewhere the plain
 * objects work.
 */
export interface PageFile {
  file: File;
  /** A fresh DataTransfer holding the file, readable by the page. */
  transfer(): DataTransfer;
  /** Puts `transfer` on the event as `prop`, where the page will read it. */
  attach(event: Event, prop: "clipboardData" | "dataTransfer", transfer: DataTransfer): void;
  /** Firefox content script: events must be built without the transfer and given it through `attach`. */
  pageWorld: boolean;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Waived = { wrappedJSObject?: any };
type CloneInto = <T>(obj: T, target: object) => T;

export async function prepareFile(file: File, win: Window | null): Promise<PageFile> {
  const page = (win as (Window & Waived) | null)?.wrappedJSObject;
  const cloneInto = (globalThis as { cloneInto?: CloneInto }).cloneInto;
  if (page && cloneInto && win) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return {
      file,
      pageWorld: true,
      transfer() {
        const transfer = new page.DataTransfer();
        transfer.items.add(new page.File(new page.Array(new page.Uint8Array(bytes)), file.name, cloneInto({ type: file.type }, win)));
        return transfer;
      },
      attach(event, prop, transfer) {
        Object.defineProperty((event as unknown as Waived).wrappedJSObject, prop, { value: transfer, configurable: true });
      },
    };
  }
  return {
    file,
    pageWorld: false,
    transfer: () => transferOf(file),
    attach(event, prop, transfer) {
      // Some browsers drop the transfer from the constructor; the page reads it off the event.
      if (!(event as unknown as Record<string, unknown>)[prop]) Object.defineProperty(event, prop, { value: transfer, configurable: true });
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Dispatches a paste carrying the file. True when the page called preventDefault (not every page that takes it does). */
export function dispatchFilePaste(editor: Element, file: PageFile): boolean {
  const transfer = file.transfer();
  const init = { bubbles: true, cancelable: true, composed: true };
  const event = new ClipboardEvent("paste", file.pageWorld ? init : { ...init, clipboardData: transfer });
  file.attach(event, "clipboardData", transfer);
  return !editor.dispatchEvent(event);
}

/** Dispatches a drag of the file onto the element. True when the page took the drop. */
export function dispatchFileDrop(target: Element, file: PageFile): boolean {
  const dataTransfer = file.transfer();
  const fire = (type: string) => {
    const init = { bubbles: true, cancelable: true, composed: true };
    const event = new DragEvent(type, file.pageWorld ? init : { ...init, dataTransfer });
    file.attach(event, "dataTransfer", dataTransfer);
    return !target.dispatchEvent(event);
  };
  fire("dragenter");
  fire("dragover");
  return fire("drop");
}

/** Puts the file into a file input as if the user picked it. */
export function fillFileInput(input: HTMLInputElement, file: PageFile): boolean {
  try {
    const files = file.transfer().files;
    if (file.pageWorld) (input as unknown as Waived).wrappedJSObject.files = files;
    else input.files = files;
  } catch {
    return false;
  }
  input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  return true;
}

const sleep = (ms: number, win: Window | null) => new Promise((resolve) => (win ?? globalThis).setTimeout(resolve, ms));

/** Pastes (else drops, else picks) the file into a reply box and waits to see it there. */
export async function insertFile(editor: Element, blob: Blob, options: InsertOptions = {}): Promise<InsertResult> {
  const file = await prepareFile(asFile(blob), editor.ownerDocument.defaultView);
  const root = options.root ?? defaultRoot(editor);
  const textarea = editor instanceof HTMLTextAreaElement ? editor : undefined;
  const before = { media: mediaCount(root), value: textarea?.value };
  const confirm = options.confirm ?? (() => mediaCount(root) > before.media || (textarea !== undefined && textarea.value !== before.value));

  const win = editor.ownerDocument.defaultView;
  /** Waits for the draft to show the file. */
  const shows = async (ms: number) => {
    const deadline = Date.now() + ms;
    for (;;) {
      if (confirm()) return true;
      if (Date.now() >= deadline) return false;
      await sleep(100, win);
    }
  };
  const timeout = options.timeoutMs ?? 2500;

  (editor as HTMLElement).focus?.({ preventScroll: true });
  // Some editors take a paste without calling preventDefault (Reddit's does), so
  // an untaken paste still gets a short look before the next way is tried.
  let taken = dispatchFilePaste(editor, file);
  if (await shows(taken ? timeout : Math.min(timeout, 800))) return { status: "inserted", confirmed: true };
  if (!taken && options.drop) {
    taken = dispatchFileDrop(editor, file);
    if (await shows(taken ? timeout : Math.min(timeout, 800))) return { status: "inserted", confirmed: true };
  }
  if (!taken && options.fileInput) {
    const input = options.fileInput();
    if (input && fillFileInput(input, file) && (await shows(timeout))) return { status: "inserted", confirmed: true };
    if (input) taken = true;
  }
  if (!taken) return { status: "unsupported", reason: "this box does not take pasted pictures" };
  if (options.trustTaken === false) return { status: "unsupported", reason: "the site did not show the picture" };
  return { status: "inserted", confirmed: false };
}

/**
 * The reply's context: the last message or post shown before the reply box,
 * within the nearest part of the page that holds any. Chats put the newest
 * message right above the box; a thread puts the post being answered above it.
 */
export function textBefore(element: Element, selector: string, maxLevels = 25): string | undefined {
  let scope: Element | null = element.parentElement;
  for (let level = 0; scope && level < maxLevels; level++, scope = scope.parentElement) {
    const hits = [...scope.querySelectorAll(selector)];
    if (hits.length === 0) continue;
    const before = hits.filter((hit) => hit.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING && !hit.contains(element));
    for (const hit of (before.length ? before : hits).reverse()) {
      const text = cleanText(hit.textContent);
      if (text) return text;
    }
    return undefined;
  }
  return undefined;
}

export function cleanText(text: string | null | undefined, max = 500): string | undefined {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
