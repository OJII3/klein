import { useEffect, useState } from "preact/hooks";

import { getMeta } from "../api";

const DEFAULT_DISPLAY_NAME = "Klein";

export function useDisplayName(): string {
  const [displayName, setDisplayName] = useState(DEFAULT_DISPLAY_NAME);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const meta = await getMeta(controller.signal);
        if (controller.signal.aborted) return;
        setDisplayName(meta.displayName);
      } catch {
        // Why: The default name matches the static document title.
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    document.title = displayName;
  }, [displayName]);

  return displayName;
}
