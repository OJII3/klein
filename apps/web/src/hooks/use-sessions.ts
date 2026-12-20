import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import type { PiViewerEvent, ViewerSessionSummary } from "@klein/webui-api";

import { getSession, listSessions } from "../api";
import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";
import { isAbortError, useRequestGate } from "./use-request";

interface UseSessionsOptions {
  active: boolean;
  onUpdated: () => void;
  selectedSessionId: string | null;
}

export function useSessions({ active, onUpdated, selectedSessionId }: UseSessionsOptions) {
  const [sessions, setSessions] = useState<ViewerSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsLoadingMore, setSessionsLoadingMore] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [sessionsNextCursor, setSessionsNextCursor] = useState<string | null>(null);
  const [selectedSession, setSelectedSession] = useState<ViewerSessionSummary | null>(null);
  const [events, setEvents] = useState<PiViewerEvent[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailLoadingMore, setDetailLoadingMore] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailReloadKey, setDetailReloadKey] = useState(0);
  const effectiveSessionId = selectedSessionId ?? sessions[0]?.id ?? null;
  const loadedPagesRef = useRef(1);
  const listGate = useRequestGate();
  const detailGate = useRequestGate();

  useEffect(() => {
    if (!active) listGate.cancel();
  }, [active, listGate]);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const controller = listGate.begin(signal);
      const pageCount = Math.max(1, loadedPagesRef.current);
      setSessionsLoading(true);
      setSessionsLoadingMore(false);
      setSessionsError(null);

      try {
        const items: ViewerSessionSummary[] = [];
        let cursor: string | undefined;
        let nextCursorValue: string | null = null;
        let fetchedPages = 0;
        for (let page = 0; page < pageCount; page += 1) {
          const response = await listSessions(
            { ...(cursor ? { cursor } : {}), limit: 100 },
            controller.signal,
          );
          fetchedPages += 1;
          items.push(...response.items);
          nextCursorValue = response.nextCursor;
          if (!nextCursorValue) break;
          cursor = nextCursorValue;
        }
        if (!listGate.isCurrent(controller)) return;
        setSessions(items);
        setSessionsNextCursor(nextCursorValue);
        loadedPagesRef.current = Math.max(1, fetchedPages);
        onUpdated();
      } catch (requestError) {
        if (!listGate.isCurrent(controller) || isAbortError(requestError)) return;
        setSessionsError(errorText(requestError, "Failed to load sessions"));
      } finally {
        if (listGate.isCurrent(controller)) {
          setSessionsLoading(false);
          listGate.finish(controller);
        }
      }
    },
    [listGate, onUpdated],
  );

  usePolling(active, refresh, 10000);

  const reload = useCallback(() => refresh(), [refresh]);

  useEffect(() => {
    detailGate.cancel();
    if (!active || !effectiveSessionId) return undefined;

    const controller = detailGate.begin();
    setDetailLoading(true);
    setDetailLoadingMore(false);
    setDetailError(null);
    setEvents([]);
    setNextCursor(null);

    void (async () => {
      try {
        const response = await getSession(effectiveSessionId, { limit: 100 }, controller.signal);
        if (!detailGate.isCurrent(controller)) return;
        setSelectedSession(response.session);
        setEvents(response.items);
        setNextCursor(response.nextCursor);
      } catch (requestError) {
        if (!detailGate.isCurrent(controller) || isAbortError(requestError)) return;
        setDetailError(errorText(requestError, "Failed to load sessions"));
      } finally {
        if (detailGate.isCurrent(controller)) {
          setDetailLoading(false);
          detailGate.finish(controller);
        }
      }
    })();

    return () => {
      detailGate.cancel();
    };
  }, [active, detailGate, detailReloadKey, effectiveSessionId]);

  const retryDetail = useCallback(() => {
    setDetailReloadKey((key) => key + 1);
  }, []);

  const loadMoreSessions = useCallback(() => {
    if (!sessionsNextCursor || sessionsLoadingMore || sessionsLoading) return;
    const controller = listGate.begin();
    setSessionsLoading(false);
    setSessionsLoadingMore(true);
    setSessionsError(null);
    void (async () => {
      try {
        const response = await listSessions(
          { cursor: sessionsNextCursor, limit: 100 },
          controller.signal,
        );
        if (!listGate.isCurrent(controller)) return;
        setSessions((current) => [...current, ...response.items]);
        setSessionsNextCursor(response.nextCursor);
        loadedPagesRef.current += 1;
        onUpdated();
      } catch (requestError) {
        if (!listGate.isCurrent(controller) || isAbortError(requestError)) return;
        setSessionsError(errorText(requestError, "Failed to load sessions"));
      } finally {
        if (listGate.isCurrent(controller)) {
          setSessionsLoadingMore(false);
          listGate.finish(controller);
        }
      }
    })();
  }, [listGate, onUpdated, sessionsLoading, sessionsLoadingMore, sessionsNextCursor]);

  const loadMoreDetail = useCallback(() => {
    if (!effectiveSessionId || !nextCursor || detailLoadingMore || detailLoading) return;
    const controller = detailGate.begin();
    const requestedSessionId = effectiveSessionId;
    setDetailLoadingMore(true);
    setDetailError(null);
    void (async () => {
      try {
        const response = await getSession(
          requestedSessionId,
          { cursor: nextCursor, limit: 100 },
          controller.signal,
        );
        if (!detailGate.isCurrent(controller)) return;
        setEvents((current) => [...response.items, ...current]);
        setNextCursor(response.nextCursor);
      } catch (requestError) {
        if (!detailGate.isCurrent(controller) || isAbortError(requestError)) return;
        setDetailError(errorText(requestError, "Failed to load sessions"));
      } finally {
        if (detailGate.isCurrent(controller)) {
          setDetailLoadingMore(false);
          detailGate.finish(controller);
        }
      }
    })();
  }, [detailGate, detailLoading, detailLoadingMore, effectiveSessionId, nextCursor]);

  const selectedFromList =
    sessions.find((session) => session.id === effectiveSessionId) ??
    (selectedSession?.id === effectiveSessionId ? selectedSession : null);

  return {
    sessions,
    sessionsLoading,
    sessionsLoadingMore,
    sessionsError,
    sessionsNextCursor,
    selectedSessionId: effectiveSessionId,
    selectedSession: selectedFromList,
    events,
    nextCursor,
    detailLoading,
    detailLoadingMore,
    detailError,
    reload,
    retryDetail,
    loadMoreSessions,
    loadMoreDetail,
  };
}
