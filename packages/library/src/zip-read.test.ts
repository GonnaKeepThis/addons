import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { openZipEntry, zipEntries } from "./zip-read";

const blob = (bytes: Uint8Array) => new Blob([bytes.slice().buffer]);

describe("reading a zip a piece at a time", () => {
  it("lists entries and opens stored and deflated files alike", async () => {
    const big = strToU8("ha".repeat(5000));
    const zip = blob(
      zipSync(
        {
          "memes/stored.gif": [strToU8("GIF89a stored"), { level: 0 }],
          "memes/packed.txt": [big, { level: 9 }],
          "memes/ăîș ünï.png": strToU8("named"),
          "memes/empty/": new Uint8Array(),
        },
        { comment: "a comment at the end" },
      ),
    );
    const entries = await zipEntries(zip);
    expect(entries.map((e) => e.name)).toEqual(["memes/stored.gif", "memes/packed.txt", "memes/ăîș ünï.png", "memes/empty/"]);
    const [stored, packed, named] = entries;
    expect(stored!.method).toBe(0);
    expect(packed!.method).toBe(8);
    expect(packed!.compressedSize).toBeLessThan(packed!.size);
    expect(await (await openZipEntry(zip, stored!)).text()).toBe("GIF89a stored");
    expect(await (await openZipEntry(zip, packed!)).text()).toBe("ha".repeat(5000));
    expect(await (await openZipEntry(zip, named!)).text()).toBe("named");
  });

  it("refuses what is not a zip", async () => {
    await expect(zipEntries(new Blob(["not a zip at all"]))).rejects.toThrow("not a readable zip");
    await expect(zipEntries(new Blob([]))).rejects.toThrow("not a readable zip");
  });

  it("reads ZIP64 sizes and offsets from the extra field", async () => {
    // One stored file, its central entry marked full (0xffffffff) with the real values in a ZIP64 extra field.
    const name = strToU8("a.gif");
    const data = strToU8("GIF89a");
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const extra = new Uint8Array(4 + 24);
    const ev = new DataView(extra.buffer);
    ev.setUint16(0, 0x0001, true);
    ev.setUint16(2, 24, true);
    ev.setBigUint64(4, BigInt(data.length), true);
    ev.setBigUint64(12, BigInt(data.length), true);
    ev.setBigUint64(20, 0n, true);
    const central = new Uint8Array(46 + name.length + extra.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, 0xffffffff, true);
    cv.setUint32(24, 0xffffffff, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint32(42, 0xffffffff, true);
    central.set(name, 46);
    central.set(extra, 46 + name.length);
    const cdOffset = local.length + data.length;
    const z64 = new Uint8Array(56);
    const zv = new DataView(z64.buffer);
    zv.setUint32(0, 0x06064b50, true);
    zv.setBigUint64(32, 1n, true);
    zv.setBigUint64(40, BigInt(central.length), true);
    zv.setBigUint64(48, BigInt(cdOffset), true);
    const locator = new Uint8Array(20);
    const lov = new DataView(locator.buffer);
    lov.setUint32(0, 0x07064b50, true);
    lov.setBigUint64(8, BigInt(cdOffset + central.length), true);
    const end = new Uint8Array(22);
    const env = new DataView(end.buffer);
    env.setUint32(0, 0x06054b50, true);
    env.setUint16(10, 0xffff, true);
    env.setUint32(12, 0xffffffff, true);
    env.setUint32(16, 0xffffffff, true);
    const zip = new Blob([local, data, central, z64, locator, end]);
    const [entry] = await zipEntries(zip);
    expect(entry).toMatchObject({ name: "a.gif", size: 6, compressedSize: 6, offset: 0 });
    expect(await (await openZipEntry(zip, entry!)).text()).toBe("GIF89a");
  });
});
