import { useEffect, useState } from "preact/hooks";

import { listChannels } from "../api";

export function useChannels(active: boolean): ReadonlyMap<string, string> {
  const [channelNames, setChannelNames] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await listChannels(controller.signal);
        if (controller.signal.aborted) return;
        setChannelNames(new Map(response.items.map((item) => [item.channelId, item.name])));
      } catch {
        if (controller.signal.aborted) return;
        // Why: Channel names only label other data, so a failure keeps the raw ids.
      }
    })();

    return () => controller.abort();
  }, [active]);

  return channelNames;
}
