import { type ObjectStore, PreconditionFailedError } from "@gonnakeepthis/core";

export interface ProbeResult {
  ok: boolean;
  /** One line per step, for the options page. */
  steps: string[];
  /** Whether the service honours If-None-Match on PUT; without it, two browsers syncing at once can lose an edit. */
  conditionalWrites: boolean;
  error?: string;
}

/** Write, read, list and delete a scratch object under the prefix. */
export async function probeStore(store: ObjectStore, prefix: string): Promise<ProbeResult> {
  const key = `${prefix}.probe-${crypto.randomUUID()}`;
  const steps: string[] = [];
  let conditionalWrites = false;
  try {
    await store.put(key, "gonnakeepthis probe", { ifNoneMatch: "*" });
    steps.push("write: ok");
    const got = await store.get(key);
    if ((await got?.body.text()) !== "gonnakeepthis probe") throw new Error("read back different content");
    steps.push("read: ok");
    const listed = await store.list(key);
    if (!listed.some((o) => o.key === key)) throw new Error("the probe object is missing from the listing");
    steps.push("list: ok");
    try {
      await store.put(key, "again", { ifNoneMatch: "*" });
      steps.push("conditional writes: not supported (keep to one syncing browser at a time)");
    } catch (error) {
      if (!(error instanceof PreconditionFailedError)) throw error;
      conditionalWrites = true;
    }
    if (conditionalWrites) {
      // Replacing what was read, the way sync writes its JSON (some services hand out an ETag that never matches).
      const json = `${key}.json`;
      await store.put(json, "{}", { contentType: "application/json" });
      const read = await store.get(json);
      try {
        if (!read?.etag) {
          conditionalWrites = false;
          steps.push("conditional writes: the service sends no ETag to check against (keep to one syncing browser at a time)");
        } else {
          await store.put(json, '{"n":1}', { contentType: "application/json", ifMatch: read.etag });
          // And the other half: a write based on a read that is no longer current must be refused,
          // or two browsers syncing at once overwrite each other's changes.
          try {
            await store.put(json, '{"n":2}', { contentType: "application/json", ifMatch: read.etag });
            conditionalWrites = false;
            steps.push("conditional writes: a write over a changed file was accepted (keep to one syncing browser at a time)");
          } catch (error) {
            if (!(error instanceof PreconditionFailedError)) throw error;
            steps.push("conditional writes: ok");
          }
        }
      } catch (error) {
        if (!(error instanceof PreconditionFailedError)) throw error;
        conditionalWrites = false;
        steps.push("conditional writes: replacing what was just read is refused (sync can't update its files safely)");
      } finally {
        await store.delete(json).catch(() => undefined);
      }
    }
    await store.delete(key);
    steps.push("delete: ok");
    return { ok: true, steps, conditionalWrites };
  } catch (error) {
    await store.delete(key).catch(() => undefined);
    return { ok: false, steps, conditionalWrites, error: describeError(error) };
  }
}

/** Turns fetch's opaque failures into something a person can act on. */
export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof TypeError && /fetch|network/i.test(message)) {
    return `${message}. The endpoint is unreachable, or the browser blocked the request: check the URL, that the extension has access to it, and the bucket's CORS rules.`;
  }
  if (/SignatureDoesNotMatch/.test(message)) return `${message}. Check the secret key and the region.`;
  if (/InvalidAccessKeyId/.test(message)) return `${message}. Check the access key ID.`;
  if (/NoSuchBucket/.test(message)) return `${message}. Check the bucket name and the path-style setting.`;
  if (/AuthorizationHeaderMalformed|region/i.test(message)) return `${message}. Check the region.`;
  return message;
}
