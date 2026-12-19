/**
 * A first sync of a large library to an own bucket, in Node: the library in
 * an in-memory IndexedDB, the bucket in memory behind a fixed delay per
 * request (LATENCY ms, a rough stand-in for R2 from a home connection). What
 * this cannot show: real bandwidth, R2's rate limits, MinIO, and the worker being stopped mid-sync. Encryption is
 * left out too, so the numbers are the library side.
 *
 *   pnpm perf:sync [N=5000] [LATENCY=60]
 */
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { CAPTURE_SCHEMA_VERSION, type ObjectStore, sha256Hex } from "../../packages/core/src/index";
import { LocalStorageProvider } from "../../packages/storage-local/src/index";
import { MemoryObjectStore, MemorySyncBaseStore, syncLibrary } from "../../packages/sync/src/index";
import { scaleKind, scaleRecord } from "./scale-records";

// fake-indexeddb comes with the sync package's tests.
const require = createRequire(join(resolve(import.meta.dirname, "../../packages/sync"), "package.json"));
const { IDBFactory, IDBKeyRange } = require("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof globalThis.IDBKeyRange };

const N = Number(process.argv[2] ?? 5000);
const LATENCY = Number(process.argv[3] ?? 60);
const local = new LocalStorageProvider({ name: "scale", indexedDB: new IDBFactory(), IDBKeyRange });
const now = Date.now();
const t0 = performance.now();
for (let i = 0; i < N; i++) {
  // Small files: what is measured here is requests and records, not bytes.
  const file = new Blob([`scale file ${i} `.repeat(64)], { type: "image/png" });
  const contentHash = await sha256Hex(file);
  await local.putFile(contentHash, file);
  const kind = scaleKind(i);
  await local.putCapture(scaleRecord(i, N, now, CAPTURE_SCHEMA_VERSION, { contentHash, mimeType: kind === "video" ? "video/webm" : kind === "gif" ? "image/gif" : "image/png", byteSize: file.size, width: 320, height: 240 }) as never);
}
console.log(`library of ${N} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);

const memory = new MemoryObjectStore();
let inFlight = 0;
let most = 0;
const wait = () => new Promise((ok) => setTimeout(ok, LATENCY));
const slow: ObjectStore = new Proxy(memory, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof value !== "function" || !["get", "head", "put", "delete", "list"].includes(String(prop))) return value;
    return async (...args: unknown[]) => {
      most = Math.max(most, ++inFlight);
      try {
        await wait();
        return await (value as (...a: unknown[]) => unknown).apply(target, args);
      } finally {
        inFlight--;
      }
    };
  },
}) as ObjectStore;
const base = new MemorySyncBaseStore();
const run = async (label: string) => {
  memory.calls.length = 0;
  most = 0;
  const start = performance.now();
  const cpu = process.cpuUsage();
  const report = await syncLibrary({ local, remote: slow, base, deviceId: "perf" });
  const used = process.cpuUsage(cpu);
  const heap = process.memoryUsage().heapUsed;
  console.log(
    `${label}: ${((performance.now() - start) / 1000).toFixed(1)} s, ${memory.calls.length} requests (at most ${most} at once), CPU ${((used.user + used.system) / 1e6).toFixed(1)} s, heap ${(heap / 1024 / 1024).toFixed(0)} MB, uploaded ${report.uploadedFiles}`,
  );
};
await run(`first sync (${LATENCY} ms a request)`);
await run("again, nothing changed");
const [one] = await local.listCaptures();
await local.updateCapture(one!.id, (c) => ({ ...c, user: { ...c.user, favourite: !c.user.favourite } }));
await run("after one edit");
