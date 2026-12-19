import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { openZipEntry, zipEntries } from "./zip-read";
import { crc32, zipBlob } from "./zip-write";

const text = (s: string) => new Blob([s]);
const hasUnzip = (() => {
  try {
    execFileSync("unzip", ["-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("zipBlob", () => {
  it("computes CRC-32 in pieces", async () => {
    expect(await crc32(text("123456789"))).toBe(0xcbf43926);
    expect(await crc32(new Blob([]))).toBe(0);
    const big = new Uint8Array(3 * 65536 + 17).map((_, i) => (i * 31) & 0xff);
    const whole = await crc32(new Blob([big]));
    expect(await crc32(new Blob([big.subarray(0, 1000), big.subarray(1000)]))).toBe(whole);
  });

  it("writes a zip other tools and our reader open, names in UTF-8, the first of a repeated name kept", async () => {
    const zip = await zipBlob([
      { name: "files/a.gif", data: text("GIF89a") },
      { name: "files/ünï.png", data: text("png bytes") },
      { name: "files/a.gif", data: text("second") },
      { name: "library.json", data: text('{"ok":true}') },
    ]);
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const out = unzipSync(bytes);
    expect(Object.keys(out)).toEqual(["files/a.gif", "files/ünï.png", "library.json"]);
    expect(strFromU8(out["files/a.gif"]!)).toBe("GIF89a");
    const entries = await zipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(Object.keys(out));
    expect(await (await openZipEntry(zip, entries[1]!)).text()).toBe("png bytes");
    if (hasUnzip) {
      const dir = mkdtempSync(join(tmpdir(), "zip-write-"));
      writeFileSync(join(dir, "t.zip"), bytes);
      expect(execFileSync("unzip", ["-t", join(dir, "t.zip")]).toString()).toContain("No errors detected");
    }
  });

  it("holds references to the files, not copies", async () => {
    const big = new Blob([new Uint8Array(5 * 1024 * 1024)]);
    const zip = await zipBlob([{ name: "v.mp4", data: big }]);
    expect(zip.size).toBe(big.size + 30 + 5 + 46 + 5 + 22);
  });

  it("switches to ZIP64 past 65,535 files", async () => {
    const files = Array.from({ length: 65_600 }, (_, i) => ({ name: `f/${i}.txt`, data: text(String(i)) }));
    const zip = await zipBlob(files);
    const entries = await zipEntries(zip);
    expect(entries).toHaveLength(65_600);
    expect(await (await openZipEntry(zip, entries[65_599]!)).text()).toBe("65599");
    if (hasUnzip) {
      const dir = mkdtempSync(join(tmpdir(), "zip-write-"));
      writeFileSync(join(dir, "t.zip"), new Uint8Array(await zip.arrayBuffer()));
      expect(execFileSync("unzip", ["-tq", join(dir, "t.zip")]).toString()).toContain("No errors detected");
    }
  }, 30_000);

  it("leaves out a file the browser cannot read, and names it", async () => {
    class Lost extends Blob {
      override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
        throw new DOMException("gone", "NotReadableError");
      }
    }
    const lost: string[] = [];
    const zip = await zipBlob([{ name: "files/lost.gif", data: new Lost(["x"]) }, { name: "library.json", data: text("{}") }], { onUnreadable: (n) => lost.push(n) });
    expect(lost).toEqual(["files/lost.gif"]);
    expect((await zipEntries(zip)).map((e) => e.name)).toEqual(["library.json"]);
    await expect(zipBlob([{ name: "a", data: new Lost(["x"]) }])).rejects.toThrow("gone");
  });

  it("stops when asked", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(zipBlob([{ name: "a", data: text("a") }], { signal: stop.signal })).rejects.toThrow("stopped");
  });
});
