// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { chatSiteFor, discord, github, slack, telegram, web, whatsapp, x } from "./sites";

/**
 * Hand-written pages in the shape of each site's reply box (the attributes the
 * code reads, nothing else). Not recordings: the live check on a logged-in
 * profile is still to do.
 */
afterEach(() => {
  document.body.innerHTML = "";
});

const gif = new Blob([new Uint8Array([71, 73, 70, 56, 57, 97])], { type: "image/gif" });

/** Makes the page take pasted files the way these sites do: a preview appears next to the box. */
function acceptPastes(target: Element, previewInto: Element) {
  target.addEventListener("paste", (e) => {
    const file = (e as ClipboardEvent).clipboardData?.files[0];
    if (!file) return;
    e.preventDefault();
    const img = document.createElement("img");
    img.alt = file.name;
    previewInto.append(img);
  });
}

const focus = (selector: string) => {
  const el = document.querySelector<HTMLElement>(selector)!;
  el.focus();
  return el;
};

describe("hosts", () => {
  it("maps hostnames to sites", () => {
    expect(chatSiteFor("discord.com")?.site).toBe("discord");
    expect(chatSiteFor("ptb.discord.com")?.site).toBe("discord");
    expect(chatSiteFor("app.slack.com")?.site).toBe("slack");
    expect(chatSiteFor("web.whatsapp.com")?.site).toBe("whatsapp");
    expect(chatSiteFor("x.com")?.site).toBe("x");
    expect(chatSiteFor("twitter.com")?.site).toBe("x");
    expect(chatSiteFor("github.com")?.site).toBe("github");
    expect(chatSiteFor("gist.github.com")).toBeUndefined();
    expect(chatSiteFor("example.com")).toBeUndefined();
  });
});

describe("discord", () => {
  const page = `
    <main>
      <ol data-list-id="chat-messages">
        <li id="chat-messages-1"><div id="message-content-1">first thing</div></li>
        <li id="chat-messages-2"><div id="message-content-2">my landlord kept the deposit</div></li>
      </ol>
      <form><div class="attachments"></div>
        <div role="textbox" data-slate-editor="true" contenteditable="true" id="box"></div>
      </form>
    </main>`;

  it("finds the box and the message above it", () => {
    document.body.innerHTML = page;
    focus("#box");
    const c = discord.findComposer!(document)!;
    expect(c.anchor.tagName).toBe("FORM");
    expect(c.insertable).toBe(true);
    expect(c.replyTo).toBe("my landlord kept the deposit");
  });

  it("answers the message being replied to", () => {
    document.body.innerHTML = page;
    document.getElementById("chat-messages-1")!.className = "message_abc replying_xyz";
    focus("#box");
    expect(discord.findComposer!(document)!.replyTo).toBe("first thing");
  });

  it("inserts a pasted GIF and sees the preview", async () => {
    document.body.innerHTML = page;
    const box = focus("#box");
    acceptPastes(box, document.querySelector(".attachments")!);
    const result = await discord.insertIntoComposer(gif, discord.findComposer!(document));
    expect(result).toEqual({ status: "inserted", confirmed: true });
    expect(document.querySelector(".attachments img")?.getAttribute("alt")).toBe("reaction.gif");
  });

  it("says so when the box ignores the paste", async () => {
    document.body.innerHTML = page;
    focus("#box");
    const result = await discord.insertIntoComposer(gif, discord.findComposer!(document));
    expect(result.status).toBe("unsupported");
  });
});

describe("slack", () => {
  it("reads the thread pane's last message, not the channel's", () => {
    document.body.innerHTML = `
      <div class="p-workspace__primary_view">
        <div data-qa="message-text">channel message</div>
      </div>
      <div class="p-threads_flexpane">
        <div data-qa="message-text">thread start</div>
        <div data-qa="message-text">thread latest</div>
        <div class="c-wysiwyg_container"><div data-qa="message_input"><div class="ql-editor" contenteditable="true" id="box"></div></div></div>
      </div>`;
    focus("#box");
    const c = slack.findComposer!(document)!;
    expect(c.replyTo).toBe("thread latest");
    expect(c.anchor.className).toBe("c-wysiwyg_container");
  });
});

describe("whatsapp", () => {
  it("answers the last incoming message, and trusts a taken paste", async () => {
    document.body.innerHTML = `
      <div id="main">
        <div class="message-in"><div class="copyable-text" data-pre-plain-text="[10:01] A: "><span class="selectable-text">are you coming</span></div></div>
        <div class="message-out"><div class="copyable-text" data-pre-plain-text="[10:02] me: "><span class="selectable-text">maybe</span></div></div>
        <footer><div contenteditable="true" data-tab="10" id="box"></div></footer>
      </div>`;
    const box = focus("#box");
    const c = whatsapp.findComposer!(document)!;
    expect(c.replyTo).toBe("are you coming");
    // WhatsApp opens its own preview over the chat: nothing to see in the footer.
    box.addEventListener("paste", (e) => e.preventDefault());
    expect(await whatsapp.insertIntoComposer(gif, c)).toEqual({ status: "inserted", confirmed: false });
  });
});

describe("x", () => {
  const page = `
    <article data-testid="tweet"><div data-testid="tweetText">hot take about pineapple</div></article>
    <div class="composer">
      <div data-testid="tweetTextarea_0"><div contenteditable="true" id="box"></div></div>
      <div data-testid="attachments"></div>
      <div data-testid="toolBar"><input type="file" data-testid="fileInput" multiple></div>
    </div>
    <article data-testid="tweet"><div data-testid="tweetText">a reply below</div></article>`;

  it("answers the post above the box", () => {
    document.body.innerHTML = page;
    focus("#box");
    expect(x.findComposer!(document)!.replyTo).toBe("hot take about pineapple");
  });

  it("falls back to the media button's input when the paste is not taken", async () => {
    document.body.innerHTML = page;
    focus("#box");
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    let picked = "";
    input.addEventListener("change", () => {
      picked = input.files?.[0]?.name ?? "";
      document.querySelector('[data-testid="attachments"]')!.append(document.createElement("img"));
    });
    const result = await x.insertIntoComposer(gif, x.findComposer!(document));
    expect(picked).toBe("reaction.gif");
    expect(result).toEqual({ status: "inserted", confirmed: true });
  });
});

describe("github", () => {
  it("waits for the upload's markdown in the textarea", async () => {
    document.body.innerHTML = `
      <bdi class="js-issue-title">Crash on start</bdi>
      <div class="comment-body">It crashes when I open it</div>
      <form><file-attachment><textarea id="box"></textarea></file-attachment></form>`;
    const box = focus("#box") as HTMLTextAreaElement;
    const c = github.findComposer!(document)!;
    expect(c.replyTo).toBe("It crashes when I open it");
    expect(c.anchor.tagName).toBe("FILE-ATTACHMENT");
    box.closest("file-attachment")!.addEventListener("paste", (e) => {
      e.preventDefault();
      setTimeout(() => (box.value += "![reaction.gif](https://github.com/user-attachments/assets/x)"), 150);
    });
    expect(await github.insertIntoComposer(gif, c)).toEqual({ status: "inserted", confirmed: true });
  });

  it("falls back to the issue title", () => {
    document.body.innerHTML = `<bdi class="js-issue-title">Crash on start</bdi><textarea id="box"></textarea>`;
    focus("#box");
    expect(github.findComposer!(document)!.replyTo).toBe("Crash on start");
  });

  it("is not a composer outside a textarea", () => {
    document.body.innerHTML = `<input id="box" type="text">`;
    focus("#box");
    expect(github.findComposer!(document)).toBeUndefined();
  });
});

describe("any other site", () => {
  it("counts a taken paste only when the picture shows", async () => {
    document.body.innerHTML = `<div><div contenteditable="true" id="box"></div></div>`;
    const box = focus("#box");
    box.addEventListener("paste", (e) => e.preventDefault());
    const c = web.findComposer!(document)!;
    expect(c.insertable).toBe(true);
    expect((await web.insertIntoComposer(gif, c)).status).toBe("unsupported");
  });

  it("inserts where the page shows it", async () => {
    document.body.innerHTML = `<div><div contenteditable="true" id="box"></div></div>`;
    const box = focus("#box");
    acceptPastes(box, box.parentElement!);
    expect(await web.insertIntoComposer(gif, web.findComposer!(document))).toEqual({ status: "inserted", confirmed: true });
  });

  it("sees a picture the page took without calling preventDefault (Reddit's editor does that)", async () => {
    document.body.innerHTML = `<div><div contenteditable="true" id="box"></div></div>`;
    const box = focus("#box");
    box.addEventListener("paste", () => setTimeout(() => box.parentElement!.append(document.createElement("img")), 50));
    expect(await web.insertIntoComposer(gif, web.findComposer!(document))).toEqual({ status: "inserted", confirmed: true });
  });

  it("leaves single-line inputs to the clipboard", () => {
    document.body.innerHTML = `<input id="box" type="search">`;
    focus("#box");
    expect(web.findComposer!(document)).toBeUndefined();
  });
});

describe("telegram", () => {
  const page = `
    <div class="bubbles">
      <div class="bubble is-in"><div class="message">old one</div></div>
      <div class="bubble is-out"><div class="message">mine</div></div>
      <div class="bubble is-in"><div class="message">they cancelled the gig again</div></div>
    </div>
    <div class="chat-input"><div class="chat-input-container">
      <div class="input-message-input" contenteditable="true" id="box"></div>
    </div></div>`;

  it("is the site for web.telegram.org, both clients", () => {
    expect(chatSiteFor("web.telegram.org")?.site).toBe("telegram");
    expect(chatSiteFor("telegram.org")).toBeUndefined();
  });

  it("finds the box and the last message from the other side", () => {
    document.body.innerHTML = page;
    focus("#box");
    const composer = telegram.findComposer!(document);
    expect(composer?.insertable).toBe(true);
    expect(composer?.anchor.className).toBe("chat-input-container");
    expect(composer?.replyTo).toBe("they cancelled the gig again");
  });

  it("counts a paste as in when Telegram opens its media popup", async () => {
    document.body.innerHTML = page;
    const box = focus("#box");
    box.addEventListener("paste", (e) => {
      e.preventDefault();
      const popup = document.createElement("div");
      popup.className = "popup popup-new-media";
      document.body.append(popup);
    });
    const result = await telegram.insertIntoComposer!(gif, telegram.findComposer!(document));
    expect(result).toEqual({ status: "inserted", confirmed: true });
  });
});
