import { useCallback, useRef, useState } from "preact/hooks";

import { getProactivity, type ProactivityReport } from "../api";
import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";

interface UseProactivityOptions {
  active: boolean;
  onUpdated: () => void;
}

export function useProactivity({ active, onUpdated }: UseProactivityOptions) {
  const [report, setReport] = useState<ProactivityReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!loadedRef.current) setLoading(true);
    setError(null);

    try {
      const response = await getProactivity();
      setReport(response);
      onUpdated();
    } catch (requestError) {
      setError(errorText(requestError, "Failed to load proactivity"));
    } finally {
      loadedRef.current = true;
      setLoading(false);
    }
  }, [onUpdated]);

  usePolling(active, load, 10000);

  return {
    report,
    loading,
    error,
    reload: load,
  };
}
