import { useEffect, useState } from "react";
import { shelfStorage } from "./shelf";
import { acquireThumb } from "./thumbs";

type Kind = "file" | "thumb";

/**
 * An object URL for a stored file or its thumbnail, revoked when the
 * component goes away. `ready` is false until the lookup finished, so a
 * caller can tell "no thumbnail" from "not loaded yet".
 */
export function useStoredUrl(contentHash: string, kind: Kind = "file"): { url: string | undefined; ready: boolean } {
  const [state, setState] = useState<{ url: string | undefined; ready: boolean }>({ url: undefined, ready: false });
  useEffect(() => {
    if (kind === "thumb") {
      const release = acquireThumb(contentHash, (url) => setState({ url, ready: true }));
      return () => {
        release();
        setState({ url: undefined, ready: false });
      };
    }
    let current: string | undefined;
    let cancelled = false;
    const storage = shelfStorage();
    void storage
      .getFile(contentHash)
      .catch(() => undefined)
      .then((blob) => {
        if (cancelled) return;
        if (blob) current = URL.createObjectURL(blob);
        setState({ url: current, ready: true });
      });
    return () => {
      cancelled = true;
      if (current) URL.revokeObjectURL(current);
      setState({ url: undefined, ready: false });
    };
  }, [contentHash, kind]);
  return state;
}

/** An object URL for a stored file, revoked when the component goes away. */
export function useFileUrl(contentHash: string): string | undefined {
  return useStoredUrl(contentHash, "file").url;
}
