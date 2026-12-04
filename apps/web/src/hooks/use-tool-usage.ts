import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { getToolUsage, type ToolUsageReport, type ToolUsageScope } from "../api";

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
      setError(requestError instanceof Error ? requestError.message : "Failed to load tool usage");
    } finally {
      setLoading(false);
    }
  }, [days, onUpdated, scope]);

  useEffect(() => {
    if (!active) return undefined;

    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, [active, load]);

  return { days, error, loading, reload: load, report, scope, setDays, setScope };
}
