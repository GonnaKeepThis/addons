// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { whatsappKeep } from "./keep";

describe("chat keeps", () => {
  it("WhatsApp: a downloaded picture is read by the page, with the chat around it; the blurred preview is not offered", async () => {
    document.body.innerHTML = `
      <div data-id="false_1@c.us_A"><div class="copyable-text" data-pre-plain-text="[12:00, 10/12/2026] Ana: "><span class="selectable-text"><span>who ate my lunch</span></span></div></div>
      <div data-id="false_1@c.us_B"><img src="data:image/jpeg;base64,AAAA"><img id="pic" src="blob:https://web.whatsapp.com/1234-5678"></div>
      <div data-id="true_1@c.us_C"><div class="copyable-text" data-pre-plain-text="[12:01, 10/12/2026] Me: "><span class="selectable-text"><span>not me</span></span></div></div>`;
    const found = whatsappKeep.findMedia(document);
    expect(found.map((c) => c.url)).toEqual(["blob:https://web.whatsapp.com/1234-5678"]);
    const r = await whatsappKeep.resolve(found[0]!);
    expect(r.pageFile).toBe("blob:https://web.whatsapp.com/1234-5678");
    expect(r.source.originalMediaUrl).toBe("https://web.whatsapp.com/?message=false_1%40c.us_B");
    expect(r.source.closed).toBe(true);
    expect(r.source.site).toBe("whatsapp");
    expect(r.context.parentText).toBe("who ate my lunch");
    expect(r.context.replies).toEqual(["not me"]);
  });
});
