import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import {
  sharedMemoryScopeKey,
  type MemoryScopeSummary,
  type SharedMemoryFile,
  type SharedMemoryScope,
  type UserMemory,
  type UserMemorySummary,
} from "@klein/webui-api";

import { errorText } from "../lib/error-text";
import { usePolling } from "./use-polling";
import {
  deleteSharedMemoryFile,
  deleteUserMemory as requestDeleteUserMemory,
  getSharedMemory,
  getUserMemory,
  listMemoryScopes,
  type MemorySelection,
  memoryScopeKey,
  parseMemoryScopeKey,
  saveSharedMemoryFile,
} from "../api";
import { isAbortError, useRequestGate } from "./use-request";

interface UseMemoryOptions {
  active: boolean;
  onUpdated: () => void;
  selectedScopeKey: string | null;
}

export function useMemory({ active, onUpdated, selectedScopeKey }: UseMemoryOptions) {
  const [enabled, setEnabled] = useState(false);
  const [userMemoryEnabled, setUserMemoryEnabled] = useState(false);
  const [scopes, setScopes] = useState<readonly MemoryScopeSummary[]>([]);
  const [users, setUsers] = useState<readonly UserMemorySummary[]>([]);
  const [scopesLoading, setScopesLoading] = useState(false);
  const [scopesError, setScopesError] = useState<string | null>(null);
  const selectedScope = useMemo(() => parseMemoryScopeKey(selectedScopeKey), [selectedScopeKey]);
  const effectiveScope = useMemo<MemorySelection | null>(() => {
    if (selectedScope) {
      if (selectedScope.type === "user") {
        if (!userMemoryEnabled) return null;
        if (users.length === 0) return selectedScope;
        if (users.some((user) => user.userId === selectedScope.userId)) return selectedScope;
      } else {
        if (!enabled) return null;
        if (scopes.length === 0) return selectedScope;
        if (scopes.some((item) => memoryScopeKey(item.scope) === memoryScopeKey(selectedScope))) {
          return selectedScope;
        }
      }
    }
    const firstScope = scopes[0]?.scope;
    if (firstScope) return firstScope;
    const firstUser = users[0];
    return firstUser ? { type: "user", userId: firstUser.userId } : null;
  }, [enabled, scopes, selectedScope, userMemoryEnabled, users]);
  const [sharedMemory, setSharedMemory] = useState<readonly SharedMemoryFile[] | null>(null);
  const [userMemory, setUserMemory] = useState<UserMemory | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailReloadKey, setDetailReloadKey] = useState(0);
  const [savingFileKey, setSavingFileKey] = useState<string | null>(null);
  const [deletingFileKey, setDeletingFileKey] = useState<string | null>(null);
  const [deletingUserMemory, setDeletingUserMemory] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const scopesLoadedRef = useRef(false);
  const detailScopeKeyRef = useRef<string | null>(null);
  const gate = useRequestGate();

  useEffect(() => {
    if (!active) gate.cancel();
  }, [active, gate]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const controller = gate.begin(signal);
      if (!scopesLoadedRef.current) setScopesLoading(true);
      setScopesError(null);

      try {
        const response = await listMemoryScopes(controller.signal);
        if (!gate.isCurrent(controller)) return;
        setEnabled(response.enabled);
        setUserMemoryEnabled(response.userMemoryEnabled);
        setScopes(response.items);
        setUsers(response.users);
        if (response.items.length === 0 && response.users.length === 0) {
          setSharedMemory(null);
          setUserMemory(null);
        }
        onUpdated();
      } catch (requestError) {
        if (!gate.isCurrent(controller) || isAbortError(requestError)) return;
        setScopesError(errorText(requestError, "Failed to load memory list"));
      } finally {
        if (gate.isCurrent(controller)) {
          scopesLoadedRef.current = true;
          setScopesLoading(false);
          gate.finish(controller);
        }
      }
    },
    [gate, onUpdated],
  );

  const poll = useCallback(
    (signal: AbortSignal) => {
      setDetailReloadKey((key) => key + 1);
      return load(signal);
    },
    [load],
  );

  usePolling(active, poll, 10000);

  useEffect(() => {
    if (!active || !effectiveScope) return undefined;

    const controller = new AbortController();
    const scopeKey = memoryScopeKey(effectiveScope);
    const silent = detailScopeKeyRef.current === scopeKey;
    if (!silent) setDetailLoading(true);
    setDetailError(null);

    void (async () => {
      try {
        if (effectiveScope.type === "user") {
          const response = await getUserMemory(effectiveScope.userId, controller.signal);
          if (controller.signal.aborted) return;
          setSharedMemory(null);
          setUserMemory(response.memory);
        } else {
          const response = await getSharedMemory(effectiveScope.guildId, controller.signal);
          if (controller.signal.aborted) return;
          setSharedMemory(response.files);
          setUserMemory(null);
        }
        detailScopeKeyRef.current = scopeKey;
      } catch (requestError) {
        if (controller.signal.aborted || isAbortError(requestError)) return;
        setDetailError(errorText(requestError, "Failed to load memory"));
      } finally {
        if (!controller.signal.aborted && !silent) setDetailLoading(false);
      }
    })();

    return () => controller.abort();
  }, [active, detailReloadKey, effectiveScope]);

  const effectiveScopeKey = effectiveScope ? memoryScopeKey(effectiveScope) : null;
  useEffect(() => {
    setFileError(null);
  }, [effectiveScopeKey]);

  const retryDetail = useCallback(() => {
    setDetailReloadKey((key) => key + 1);
  }, []);

  const dismissFileError = useCallback(() => {
    setFileError(null);
  }, []);

  const saveFile = useCallback(
    async (scope: SharedMemoryScope, content: string): Promise<boolean> => {
      if (effectiveScope?.type !== "guild" || savingFileKey !== null) return false;
      const key = sharedMemoryScopeKey(scope);
      setSavingFileKey(key);
      setFileError(null);
      try {
        await saveSharedMemoryFile(effectiveScope.guildId, scope, content);
        setDetailReloadKey((value) => value + 1);
        void load();
        return true;
      } catch (requestError) {
        setFileError(errorText(requestError, "Failed to save memory"));
        return false;
      } finally {
        setSavingFileKey(null);
      }
    },
    [effectiveScope, load, savingFileKey],
  );

  const deleteFile = useCallback(
    async (scope: SharedMemoryScope): Promise<boolean> => {
      if (effectiveScope?.type !== "guild" || deletingFileKey !== null) return false;
      const key = sharedMemoryScopeKey(scope);
      setDeletingFileKey(key);
      setFileError(null);
      try {
        await deleteSharedMemoryFile(effectiveScope.guildId, scope);
        setSharedMemory((current) =>
          current ? current.filter((file) => sharedMemoryScopeKey(file.scope) !== key) : current,
        );
        void load();
        return true;
      } catch (requestError) {
        setFileError(errorText(requestError, "Failed to delete memory"));
        return false;
      } finally {
        setDeletingFileKey(null);
      }
    },
    [deletingFileKey, effectiveScope, load],
  );

  const deleteUser = useCallback(
    async (userId: string) => {
      if (deletingUserMemory) return;

      setDeletingUserMemory(true);
      setFileError(null);
      try {
        await requestDeleteUserMemory(userId);
        setUsers((current) => current.filter((user) => user.userId !== userId));
        setUserMemory(null);
        setSharedMemory(null);
        void load();
      } catch (requestError) {
        setFileError(errorText(requestError, "Failed to delete user memory"));
      } finally {
        setDeletingUserMemory(false);
      }
    },
    [deletingUserMemory, load],
  );

  const reload = useCallback(() => {
    void load();
    setDetailReloadKey((key) => key + 1);
  }, [load]);

  return {
    enabled,
    userMemoryEnabled,
    scopes,
    users,
    scopesLoading,
    scopesError,
    selectedScope: effectiveScope,
    sharedMemory,
    userMemory,
    detailLoading,
    detailError,
    deleteFile,
    deleteUser,
    deletingFileKey,
    deletingUserMemory,
    saveFile,
    savingFileKey,
    fileError,
    dismissFileError,
    reload,
    retryDetail,
  };
}
