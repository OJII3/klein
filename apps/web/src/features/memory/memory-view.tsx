import type {
  MemoryScopeSummary,
  SharedMemoryFile,
  SharedMemoryScope,
  UserMemory,
  UserMemorySummary,
} from "@klein/webui-api";

import type { MemorySelection } from "../../api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { MemoryScopeList } from "./memory-scope-list";
import { SharedMemoryDetail } from "./shared-memory-detail";
import { UserMemoryDetail } from "./user-memory-detail";

interface MemoryViewProps {
  channelNames: ReadonlyMap<string, string>;
  guildNames: ReadonlyMap<string, string>;
  enabled: boolean;
  userMemoryEnabled: boolean;
  scopes: readonly MemoryScopeSummary[];
  users: readonly UserMemorySummary[];
  selectedScope: MemorySelection | null;
  sharedMemory: readonly SharedMemoryFile[] | null;
  userMemory: UserMemory | null;
  loading: boolean;
  loadingDetail: boolean;
  error: string | null;
  detailError: string | null;
  deletingUserMemory: boolean;
  deletingFileKey: string | null;
  savingFileKey: string | null;
  fileError: string | null;
  onSelect: (scope: MemorySelection) => void;
  onDeleteUserMemory: (userId: string) => void;
  onSaveFile: (scope: SharedMemoryScope, content: string) => Promise<boolean>;
  onDeleteFile: (scope: SharedMemoryScope) => Promise<boolean>;
  onDismissFileError: () => void;
  onRetry: () => void;
  onRetryDetail: () => void;
}

export function MemoryView(props: MemoryViewProps) {
  const {
    channelNames,
    guildNames,
    enabled,
    userMemoryEnabled,
    scopes,
    users,
    selectedScope,
    sharedMemory,
    userMemory,
    loading,
    loadingDetail,
    error,
    detailError,
    deletingUserMemory,
    deletingFileKey,
    savingFileKey,
    fileError,
    onSelect,
    onDeleteUserMemory,
    onSaveFile,
    onDeleteFile,
    onDismissFileError,
    onRetry,
    onRetryDetail,
  } = props;
  const entryCount = scopes.reduce((sum, summary) => sum + summary.entryCount, 0);
  const hasMemories = scopes.length > 0 || users.length > 0;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="memory-heading">
      <ViewHeader headingId="memory-heading" title="Memory">
        <StatStrip>
          <Stat label="Guilds" value={scopes.length.toLocaleString("en-US")} />
          <Stat label="Users" value={users.length.toLocaleString("en-US")} />
          <Stat label="Entries" value={entryCount.toLocaleString("en-US")} />
        </StatStrip>
      </ViewHeader>

      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      {!error && !enabled && !userMemoryEnabled ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>Memory is disabled</EmptyState>
        </div>
      ) : loading && !hasMemories ? (
        <div className="card border border-base-300 bg-base-100">
          <LoadingState />
        </div>
      ) : !hasMemories ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>No memory saved yet</EmptyState>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[19rem_minmax(0,1fr)] lg:items-start">
          <MemoryScopeList
            guildNames={guildNames}
            onSelect={onSelect}
            scopes={scopes}
            selectedScope={selectedScope}
            userMemoryEnabled={userMemoryEnabled}
            users={users}
          />

          <div className="flex min-w-0 flex-col gap-3">
            {fileError && (
              <ErrorNotice message={fileError} onRetry={onDismissFileError} retryLabel="Close" />
            )}
            {detailError && <ErrorNotice message={detailError} onRetry={onRetryDetail} />}
            <div className="card overflow-hidden border border-base-300 bg-base-100">
              {loadingDetail ? (
                <LoadingState label="Loading memory…" />
              ) : selectedScope?.type === "user" ? (
                userMemory ? (
                  <UserMemoryDetail
                    deleting={deletingUserMemory}
                    memory={userMemory}
                    onDelete={onDeleteUserMemory}
                    userId={selectedScope.userId}
                  />
                ) : (
                  <EmptyState>Failed to load user memory</EmptyState>
                )
              ) : selectedScope?.type === "guild" ? (
                <SharedMemoryDetail
                  channelNames={channelNames}
                  deletingFileKey={deletingFileKey}
                  files={sharedMemory ?? []}
                  guildId={selectedScope.guildId}
                  guildName={guildNames.get(selectedScope.guildId)}
                  onDelete={onDeleteFile}
                  onSave={onSaveFile}
                  savingFileKey={savingFileKey}
                />
              ) : (
                <EmptyState>Select a scope</EmptyState>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
