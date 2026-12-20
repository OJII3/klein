import { useEffect, useState } from "preact/hooks";

import { listGuilds } from "../api";

export function useGuilds(active: boolean): ReadonlyMap<string, string> {
  const [guildNames, setGuildNames] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await listGuilds(controller.signal);
        if (controller.signal.aborted) return;
        setGuildNames(new Map(response.items.map((item) => [item.guildId, item.name])));
      } catch {
        if (controller.signal.aborted) return;
        // Why: Guild names only label other data, so a failure keeps the raw ids.
      }
    })();

    return () => controller.abort();
  }, [active]);

  return guildNames;
}
