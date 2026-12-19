import { describe, expect, it } from "vitest";
import { MAILTO_MAX, PASTE_BODY, reportMail, SUPPORT_ADDRESS } from "./support";

describe("reportMail", () => {
  it("writes a short report out in the mail", () => {
    const mail = reportMail("It froze.\nVersion 1.2.3");
    expect(mail.whole).toBe(true);
    expect(mail.href.startsWith(`mailto:${SUPPORT_ADDRESS}?`)).toBe(true);
    expect(decodeURIComponent(mail.href.split("&body=")[1] ?? "")).toBe("It froze.\nVersion 1.2.3");
  });

  it("asks for a paste when the report would make the link too long", () => {
    const mail = reportMail("é".repeat(2000));
    expect(mail.whole).toBe(false);
    expect(mail.href.length).toBeLessThanOrEqual(MAILTO_MAX);
    expect(decodeURIComponent(mail.href.split("&body=")[1] ?? "")).toBe(PASTE_BODY);
  });
});
