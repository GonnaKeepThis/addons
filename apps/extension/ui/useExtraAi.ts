import { useEffect, useState } from "react";
import { aiWatch } from "../lib/ai-settings";
import { extraAi, extraAiHere } from "../lib/extra-ai";
import type { ExtraAiHere } from "../lib/extras/types";
import { platform } from "../lib/platform";

/**
 * The extras' AI connection as a page shows it (lib/extra-ai.ts): read from
 * what this device keeps, followed as it changes, and brought up to date
 * once when the page opens. Undefined without one, or where it doesn't show.
 */
export function useExtraAi(): ExtraAiHere | undefined {
  const [here, setHere] = useState<ExtraAiHere>();
  useEffect(() => {
    const x = extraAi();
    if (!x) return;
    const read = () => void extraAiHere().then(setHere, () => setHere(undefined));
    read();
    void x.refresh?.().catch(() => undefined);
    return platform().storage.watch([...new Set([...x.keys, ...aiWatch()])], read);
  }, []);
  return here;
}
