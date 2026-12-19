import type { ImportSource } from "@gonnakeepthis/library";

/** Files from an <input type="file">, with their folder path when a folder was picked. */
export function sourcesFromInput(files: FileList | readonly File[]): ImportSource[] {
  return [...files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  fullPath: string;
  file?(ok: (f: File) => void, fail: (e: unknown) => void): void;
  createReader?(): { readEntries(ok: (entries: Entry[]) => void, fail: (e: unknown) => void): void };
}

async function walk(entry: Entry, out: ImportSource[]): Promise<void> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((ok, fail) => entry.file!(ok, fail));
    out.push({ path: entry.fullPath.replace(/^\/+/, ""), file });
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries answers in batches (100 in Chrome) until it returns none.
    for (;;) {
      const batch = await new Promise<Entry[]>((ok, fail) => reader.readEntries(ok, fail));
      if (!batch.length) break;
      for (const child of batch) await walk(child, out);
    }
  }
}

/**
 * Files and whole folders dropped on the page. The entries must be taken
 * while the drop event runs; reading them can happen after.
 */
export function sourcesFromDrop(data: DataTransfer): Promise<ImportSource[]> {
  const entries = [...data.items]
    .filter((i) => i.kind === "file")
    .map((i) => (i.webkitGetAsEntry?.() as Entry | null) ?? undefined);
  const plain = [...data.files];
  return (async () => {
    if (!entries.length || entries.some((e) => !e)) return sourcesFromInput(plain);
    const out: ImportSource[] = [];
    for (const entry of entries) await walk(entry!, out);
    return out;
  })();
}

/** Whether a drag carries files (and not, say, a picture dragged from the grid). */
export const dragHasFiles = (data: DataTransfer | null) => !!data && [...data.types].includes("Files");
