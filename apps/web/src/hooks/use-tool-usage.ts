import { useCallback, useRef, useState } from "preact/hooks";

import { getToolUsage, type ToolUsageReport, type ToolUsageScope } from "../api";
import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";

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

  const load = useCallback(async () => {
    if (!loadedRef.current) setLoading(true);
    setError(null);

    try {
      const response = await getToolUsage({ days, scope });
      setReport(response);
      loadedRef.current = true;
      onUpdated();
    } catch (requestError) {
      setError(errorText(requestError, "Failed to load tool usage"));
    } finally {
      setLoading(false);
    }
  }, [days, onUpdated, scope]);

  usePolling(active, load, 10000);

  return { days, error, loading, reload: load, report, scope, setDays, setScope };
}
