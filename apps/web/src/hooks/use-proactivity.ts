import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { ProactivityReport } from "@klein/webui-api";

import { getProactivity } from "../api";
import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";
import { isAbortError, useRequestGate } from "./use-request";

interface UseProactivityOptions {
  active: boolean;
  onUpdated: () => void;
}

export function useProactivity({ active, onUpdated }: UseProactivityOptions) {
  const [report, setReport] = useState<ProactivityReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedRef = useRef(false);
  const gate = useRequestGate();

  useEffect(() => {
    if (!active) gate.cancel();
  }, [active, gate]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const controller = gate.begin(signal);
      if (!loadedRef.current) setLoading(true);
      setError(null);

      try {
        const response = await getProactivity(controller.signal);
        if (!gate.isCurrent(controller)) return;
        setReport(response);
        onUpdated();
      } catch (requestError) {
        if (!gate.isCurrent(controller) || isAbortError(requestError)) return;
        setError(errorText(requestError, "Failed to load proactivity"));
      } finally {
        if (gate.isCurrent(controller)) {
          loadedRef.current = true;
          setLoading(false);
          gate.finish(controller);
        }
      }
    },
    [gate, onUpdated],
  );

  usePolling(active, load, 10000);

  return {
    report,
    loading,
    error,
    reload: load,
  };
}
