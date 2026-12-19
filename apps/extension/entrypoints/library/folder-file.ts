import { useFolderFiles } from "../../ui/folder-files";

/** The picture's copy in the folder (Settings, Folder copy), when there is one: "Show file" opens its folder. */
export function useFolderFile(contentHash: string): { show: () => void } | undefined {
  const show = useFolderFiles()(contentHash);
  return show ? { show } : undefined;
}
