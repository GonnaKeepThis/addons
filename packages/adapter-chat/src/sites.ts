import {
  cleanText,
  type Composer,
  type ComposerSite,
  deepActiveElement,
  type InsertOptions,
  type InsertResult,
  type SendHabits,
  insertFile,
  isEditable,
  textBefore,
} from "@gonnakeepthis/core";

/**
 * The reply boxes of the places people answer each other, for the quick
 * picker: where to anchor it, what the reply answers (the message or post
 * just above the box, which the on-device suggestions rank on), and how to
 * put the picked file into the draft. Selectors are each site's own
 * (data-testid, data-qa, ARIA roles) and kept loose on purpose, since these
 * sites rename their CSS classes on every deploy.
 */
export interface ChatSiteSpec {
  site: string;
  /** Hostnames this spec handles. */
  hosts: RegExp;
  /** The focused editable belongs to a reply box of this site. */
  isComposer(el: HTMLElement): boolean;
  anchor(el: HTMLElement): Element;
  replyTo?(el: HTMLElement): string | undefined;
  insertOptions?(el: HTMLElement): InsertOptions;
  /** How many files one message takes (Composer.several); left out: one. */
  several?: { max: number; stillsOnly?: boolean };
  /** What the site does with a pasted file (measured live, tools/live/send.ts). */
  sends?: SendHabits;
}

export function chatSite(spec: ChatSiteSpec): ComposerSite & { hosts: RegExp } {
  return {
    site: spec.site,
    hosts: spec.hosts,
    ...(spec.sends ? { sends: spec.sends } : {}),
    findComposer(doc: Document): Composer | undefined {
      const el = deepActiveElement(doc);
      if (!isEditable(el) || !spec.isComposer(el)) return undefined;
      const replyTo = spec.replyTo?.(el);
      return { element: el, anchor: spec.anchor(el), insertable: true, ...(replyTo ? { replyTo } : {}), ...(spec.several ? { several: spec.several } : {}) };
    },
    async insertIntoComposer(file: Blob, composer?: Composer): Promise<InsertResult> {
      const el = composer?.element;
      if (!(el instanceof HTMLElement) || !el.isConnected) return { status: "unsupported", reason: "the reply box is gone" };
      return insertFile(el, file, spec.insertOptions?.(el) ?? {});
    },
  };
}

const editorRoot = (el: HTMLElement): HTMLElement => (el.closest("[contenteditable]:not([contenteditable=false])") as HTMLElement | null) ?? el;

/** Discord: the Slate editor in the channel's form; replies quote the message marked as being replied to. */
export const discord = chatSite({
  site: "discord",
  // 10 MB a file without Nitro; a bigger paste is refused with a dialog.
  sends: { name: "Discord", gif: "whole", maxBytes: 10 * 1024 * 1024 },
  several: { max: 10 },
  hosts: /^(?:[a-z]+\.)?discord\.com$/,
  isComposer: (el) => !!el.closest('[data-slate-editor="true"], [role="textbox"]') && !!el.closest("form"),
  anchor: (el) => el.closest("form") ?? el,
  replyTo: (el) => {
    const replying = el.ownerDocument.querySelector('li[class*="replying"] [id^="message-content-"]');
    return cleanText(replying?.textContent) ?? textBefore(el, '[id^="message-content-"]');
  },
  insertOptions: (el) => ({ root: el.closest("form") ?? editorRoot(el) }),
});

/** Slack: the message input of a channel, a DM or a thread pane. */
export const slack = chatSite({
  site: "slack",
  sends: { name: "Slack", gif: "whole" },
  several: { max: 10 },
  hosts: /^app\.slack\.com$/,
  isComposer: (el) => !!el.closest('[data-qa="message_input"], .ql-editor, [data-message-input]'),
  anchor: (el) => el.closest(".c-wysiwyg_container") ?? el.closest("[data-qa='message_input']") ?? el,
  replyTo: (el) => textBefore(el, '[data-qa="message-text"], .c-message_kit__blocks, .p-rich_text_section'),
  insertOptions: (el) => ({ root: el.closest(".c-wysiwyg_container") ?? el.closest("[data-qa='message_input']")?.parentElement ?? editorRoot(el) }),
});

/**
 * WhatsApp Web: the box in the chat's footer. A pasted file opens WhatsApp's
 * own preview over the chat, where the user adds a caption and sends, so
 * there is nothing in the box to wait for.
 */
export const whatsapp = chatSite({
  site: "whatsapp",
  // Reported, to be confirmed live: a pasted GIF goes out as a still JPEG.
  sends: { name: "WhatsApp", gif: "still" },
  several: { max: 30 },
  hosts: /^web\.whatsapp\.com$/,
  isComposer: (el) => !!el.closest("footer") || !!el.closest('[data-tab="10"]'),
  anchor: (el) => el.closest("footer") ?? el,
  replyTo: (el) => {
    const quoted = el.closest("footer")?.querySelector('[aria-label*="uoted" i] .quoted-mention, [data-testid="quoted-message"]');
    return cleanText(quoted?.textContent) ?? textBefore(el, ".message-in .copyable-text[data-pre-plain-text], .message-in span.selectable-text");
  },
  insertOptions: () => ({ timeoutMs: 0 }),
});

/**
 * Telegram Web, both of its clients: K (web.telegram.org/k, the box is
 * `.input-message-input`) and A (web.telegram.org/a, `#editable-message-text`).
 * Like WhatsApp, a pasted file opens Telegram's own popup over the chat,
 * where the user adds a caption and sends, so the sign it worked is that
 * popup, not a picture in the box. A GIF goes in as a GIF there.
 */
export const telegram = chatSite({
  site: "telegram",
  sends: { name: "Telegram", gif: "whole" },
  several: { max: 10 },
  hosts: /^web\.telegram\.org$/,
  isComposer: (el) => !!el.closest(".input-message-input, #editable-message-text, .chat-input, .Composer, #message-compose"),
  anchor: (el) => el.closest(".chat-input-container, .chat-input, .Composer, #message-compose") ?? el,
  replyTo: (el) => {
    const quoted = el.ownerDocument.querySelector(".reply-wrapper .reply-subtitle, .ComposerEmbeddedMessage .embedded-text-wrapper");
    return cleanText(quoted?.textContent) ?? textBefore(el, ".bubble.is-in .message, .bubble.is-in .translatable-message, .Message:not(.own) .text-content");
  },
  insertOptions: (el) => {
    const doc = el.ownerDocument;
    const POPUP = ".popup-new-media, .popup-send-photo, .AttachmentModal, [class*='AttachmentModal']";
    const before = doc.querySelectorAll(POPUP).length;
    return { confirm: () => doc.querySelectorAll(POPUP).length > before, timeoutMs: 2500 };
  },
});

/** X: the post and reply composer (Draft.js), on a page or in the reply dialog. */
export const x = chatSite({
  site: "x",
  // GIFs up to 15 MB.
  sends: { name: "X", gif: "whole", maxBytes: 15 * 1024 * 1024 },
  several: { max: 4, stillsOnly: true },
  hosts: /^(?:x|twitter|mobile\.x|mobile\.twitter)\.com$/,
  isComposer: (el) => !!el.closest('[data-testid^="tweetTextarea_"]'),
  anchor: (el) => composerBox(el) ?? el,
  replyTo: (el) => textBefore(el, '[data-testid="tweetText"]'),
  insertOptions: (el) => {
    const box = composerBox(el);
    return {
      ...(box ? { root: box } : {}),
      // The media button's input, when the paste is not taken.
      fileInput: () => box?.querySelector<HTMLInputElement>('input[type="file"][data-testid="fileInput"]'),
    };
  },
});

/** The part of X's composer holding both the text box and its toolbar (where attachments show). */
function composerBox(el: Element): Element | undefined {
  let cur: Element | null = el;
  for (let i = 0; cur && i < 14; i++, cur = cur.parentElement) {
    if (cur.querySelector('[data-testid="toolBar"], input[data-testid="fileInput"]')) return cur;
  }
  return el.closest('[role="dialog"]') ?? undefined;
}

/**
 * GitHub: any comment, issue or review box. Its file-attachment element (or
 * the newer React editor) uploads a pasted file and writes the markdown for
 * it into the textarea, which is the sign we wait for.
 */
export const github = chatSite({
  site: "github",
  sends: { name: "GitHub", gif: "whole", maxBytes: 10 * 1024 * 1024 },
  hosts: /^github\.com$/,
  isComposer: (el) => el instanceof HTMLTextAreaElement,
  anchor: (el) => el.closest("file-attachment") ?? el,
  replyTo: (el) =>
    textBefore(el, ".comment-body, [data-testid='markdown-body'], .js-comment-body") ??
    cleanText(el.ownerDocument.querySelector("bdi.js-issue-title, [data-testid='issue-title'], .js-issue-title")?.textContent),
  insertOptions: (el) => ({
    drop: true,
    root: el.closest("file-attachment") ?? el.parentElement ?? el,
    confirm: () => (el as HTMLTextAreaElement).value.includes("](") || /<img |<video /.test((el as HTMLTextAreaElement).value),
    timeoutMs: 4000,
  }),
});

/** Every chat site, by hostname. Reddit and Bluesky have their own adapters. */
export const CHAT_SITES = [discord, slack, whatsapp, telegram, x, github] as const;

export function chatSiteFor(hostname: string): ComposerSite | undefined {
  return CHAT_SITES.find((s) => s.hosts.test(hostname));
}

/**
 * Any other page: the focused text box, tried with a paste. It counts as
 * inserted only when the page visibly takes the picture; otherwise the
 * picker copies it and the user pastes, as before.
 */
export const web: ComposerSite = {
  site: "web",
  findComposer(doc) {
    const el = deepActiveElement(doc);
    return isEditable(el) && !(el instanceof HTMLInputElement) ? { element: el, anchor: el, insertable: true } : undefined;
  },
  async insertIntoComposer(file, composer) {
    const el = composer?.element;
    if (!(el instanceof HTMLElement) || !el.isConnected) return { status: "unsupported", reason: "the reply box is gone" };
    return insertFile(el, file, { trustTaken: false, timeoutMs: 2000 });
  },
};
