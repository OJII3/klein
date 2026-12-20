import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { PinoViewerEvent, ViewerLogQuery } from "@klein/webui-api";

import { listLogs } from "../api";
import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";
import { isAbortError, useRequestGate } from "./use-request";

interface UseLogsOptions {
  active: boolean;
  onUpdated: () => void;
}

export function useLogs({ active, onUpdated }: UseLogsOptions) {
  const [logs, setLogs] = useState<PinoViewerEvent[]>([]);
  const [filters, setFiltersState] = useState<ViewerLogQuery>({ limit: 100 });
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedPagesRef = useRef(1);
  const gate = useRequestGate();

  useEffect(() => {
    if (!active) gate.cancel();
  }, [active, gate]);

  const setFilters = useCallback((query: ViewerLogQuery) => {
    loadedPagesRef.current = 1;
    setFiltersState(query);
  }, []);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const controller = gate.begin(signal);
      const pageCount = Math.max(1, loadedPagesRef.current);
      setLoading(true);
      setLoadingMore(false);
      setError(null);

      try {
        const items: PinoViewerEvent[] = [];
        let cursor: string | undefined;
        let nextCursorValue: string | null = null;
        let fetchedPages = 0;
        for (let page = 0; page < pageCount; page += 1) {
          const response = await listLogs(
            { ...filters, ...(cursor ? { cursor } : {}) },
            controller.signal,
          );
          fetchedPages += 1;
          items.push(...response.items);
          nextCursorValue = response.nextCursor;
          if (!nextCursorValue) break;
          cursor = nextCursorValue;
        }
        if (!gate.isCurrent(controller)) return;
        setLogs(items);
        setNextCursor(nextCursorValue);
        loadedPagesRef.current = Math.max(1, fetchedPages);
        onUpdated();
      } catch (requestError) {
        if (!gate.isCurrent(controller) || isAbortError(requestError)) return;
        setError(errorText(requestError, "Failed to load logs"));
      } finally {
        if (gate.isCurrent(controller)) {
          setLoading(false);
          gate.finish(controller);
        }
      }
    },
    [filters, gate, onUpdated],
  );

  usePolling(active, refresh, 5000);

  const reload = useCallback(() => {
    void refresh();
  }, [refresh]);

  const loadMore = useCallback(() => {
    if (!nextCursor || loadingMore || loading) return;
    const controller = gate.begin();
    setLoading(false);
    setLoadingMore(true);
    setError(null);
    void (async () => {
      try {
        const response = await listLogs({ ...filters, cursor: nextCursor }, controller.signal);
        if (!gate.isCurrent(controller)) return;
        setLogs((current) => [...current, ...response.items]);
        setNextCursor(response.nextCursor);
        loadedPagesRef.current += 1;
        onUpdated();
      } catch (requestError) {
        if (!gate.isCurrent(controller) || isAbortError(requestError)) return;
        setError(errorText(requestError, "Failed to load logs"));
      } finally {
        if (gate.isCurrent(controller)) {
          setLoadingMore(false);
          gate.finish(controller);
        }
      }
    })();
  }, [filters, gate, loading, loadingMore, nextCursor, onUpdated]);

  return {
    logs,
    filters,
    setFilters,
    nextCursor,
    loading,
    loadingMore,
    error,
    reload,
    loadMore,
  };
}
