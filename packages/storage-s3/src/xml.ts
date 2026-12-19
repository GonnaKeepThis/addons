/**
 * Just enough XML reading for S3 responses. MV3 service workers have no
 * DOMParser, and S3's response documents are flat and predictable.
 */

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1] === "x" || entity[1] === "X" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[entity] ?? whole;
  });
}

/** Inner text of every <tag>…</tag> at any depth, in document order. */
export function allTags(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  return [...xml.matchAll(re)].map((m) => m[1]!);
}

export function firstTag(xml: string, tag: string): string | undefined {
  const raw = allTags(xml, tag)[0];
  return raw === undefined ? undefined : decodeXml(raw);
}

export interface ListPage {
  contents: Array<{ key: string; size: number; etag?: string; lastModified?: string }>;
  isTruncated: boolean;
  nextContinuationToken?: string;
}

export function parseListObjectsV2(xml: string): ListPage {
  const contents = allTags(xml, "Contents").map((block) => {
    const etag = firstTag(block, "ETag");
    const lastModified = firstTag(block, "LastModified");
    return {
      key: firstTag(block, "Key") ?? "",
      size: Number(firstTag(block, "Size") ?? 0),
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
    };
  });
  const token = firstTag(xml, "NextContinuationToken");
  return {
    contents,
    isTruncated: firstTag(xml, "IsTruncated") === "true",
    ...(token ? { nextContinuationToken: token } : {}),
  };
}

export function parseError(xml: string): { code?: string; message?: string } {
  const code = firstTag(xml, "Code");
  const message = firstTag(xml, "Message");
  return { ...(code ? { code } : {}), ...(message ? { message } : {}) };
}
