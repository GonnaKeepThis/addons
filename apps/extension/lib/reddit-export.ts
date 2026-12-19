import { permalinksFromCsv } from "@gonnakeepthis/adapter-reddit";
import { type ImportSource, openZipEntry, zipEntries } from "@gonnakeepthis/library";

/**
 * Reddit's data request (reddit.com/settings/data-request) arrives as a zip of
 * CSV files; saved_posts.csv and saved_comments.csv list what was saved, past
 * the 1,000 the saved list shows, as links only. Dropped on the import, those
 * links go to the Reddit import, and the rest of the files to the usual one.
 */
const SAVED_CSV = /(^|\/)saved_(posts|comments)\.csv$/i;

export async function redditExportLinks(sources: readonly ImportSource[]): Promise<{ links: string[]; rest: ImportSource[] }> {
  const links: string[] = [];
  const rest: ImportSource[] = [];
  for (const source of sources) {
    if (SAVED_CSV.test(source.path)) {
      links.push(...permalinksFromCsv(await source.file.text()));
      continue;
    }
    if (/\.zip$/i.test(source.path)) {
      const entries = await zipEntries(source.file).catch(() => []);
      const csvs = entries.filter((e) => SAVED_CSV.test(e.name));
      if (csvs.length) {
        for (const entry of csvs) links.push(...permalinksFromCsv(await (await openZipEntry(source.file, entry)).text()));
        // A Reddit export holds CSV files, no pictures: nothing in it for the usual import.
        continue;
      }
    }
    rest.push(source);
  }
  return { links: [...new Set(links)], rest };
}
