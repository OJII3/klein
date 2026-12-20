import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { ToolUsageReport, ToolUsageScope } from "@klein/webui-api";

import { getToolUsage } from "../api";
import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";
import { isAbortError, useRequestGate } from "./use-request";

interface UseToolUsageOptions {
  active: boolean;
  onUpdated: () => void;
}

export function useToolUsage({ active, onUpdated }: UseToolUsageOptions) {
  const [report, setReport] = useState<ToolUsageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<number | undefined>(30);
  const [scope, setScope] = useState<ToolUsageScope>("conversation");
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
        const response = await getToolUsage({ days, scope }, controller.signal);
        if (!gate.isCurrent(controller)) return;
        setReport(response);
        loadedRef.current = true;
        onUpdated();
      } catch (requestError) {
        if (!gate.isCurrent(controller) || isAbortError(requestError)) return;
        setError(errorText(requestError, "Failed to load tool usage"));
      } finally {
        if (gate.isCurrent(controller)) {
          setLoading(false);
          gate.finish(controller);
        }
      }
    },
    [days, gate, onUpdated, scope],
  );

  usePolling(active, load, 10000);

  return { days, error, loading, reload: load, report, scope, setDays, setScope };
}
