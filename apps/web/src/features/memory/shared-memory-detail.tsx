import { useEffect, useState } from "preact/hooks";

import {
  sharedMemoryScopeKey,
  type SharedMemoryFile,
  type SharedMemoryScope,
} from "@klein/webui-api";
import { EmptyState } from "../../components/feedback";
import { formatCompactTimestamp } from "../../lib/format";

export function SharedMemoryDetail({
  files,
  guildId,
  guildName,
  channelNames,
  savingFileKey,
  deletingFileKey,
  onSave,
  onDelete,
}: {
  files: readonly SharedMemoryFile[];
  guildId: string;
  guildName?: string;
  channelNames: ReadonlyMap<string, string>;
  savingFileKey: string | null;
  deletingFileKey: string | null;
  onSave: (scope: SharedMemoryScope, content: string) => Promise<boolean>;
  onDelete: (scope: SharedMemoryScope) => Promise<boolean>;
}) {
  const visibleFiles = files.filter((file) => file.content.trim().length > 0);

  return (
    <div className="flex min-w-0 flex-col">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-4">
        <div className="min-w-0">
          <h2 className="text-[1.05rem] font-semibold text-ink">{guildName ?? "Shared memory"}</h2>
          <p className="mt-1 truncate font-mono text-[0.64rem] text-ink-faint">guild {guildId}</p>
        </div>
        <p className="shrink-0 font-mono text-[0.68rem] text-ink-faint">
          {visibleFiles.length.toLocaleString("en-US")} files
        </p>
      </header>

      {visibleFiles.length === 0 ? (
        <EmptyState>Shared memory for this guild is empty</EmptyState>
      ) : (
        <div className="divide-y divide-line">
          {visibleFiles.map((file) => (
            <SharedMemoryFileCard
              channelNames={channelNames}
              deleting={deletingFileKey === sharedMemoryScopeKey(file.scope)}
              file={file}
              key={sharedMemoryScopeKey(file.scope)}
              onDelete={() => onDelete(file.scope)}
              onSave={(content) => onSave(file.scope, content)}
              saving={savingFileKey === sharedMemoryScopeKey(file.scope)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SharedMemoryFileCard({
  file,
  channelNames,
  saving,
  deleting,
  onSave,
  onDelete,
}: {
  file: SharedMemoryFile;
  channelNames: ReadonlyMap<string, string>;
  saving: boolean;
  deleting: boolean;
  onSave: (content: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(file.content);

  useEffect(() => {
    if (!editing) setDraft(file.content);
  }, [editing, file.content]);

  const label = sharedMemoryScopeLabel(file.scope, channelNames);

  return (
    <section className="px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[0.9rem] font-semibold text-ink">{label}</h3>
          <p className="mt-0.5 font-mono text-[0.62rem] text-ink-faint">
            {sharedMemoryRelativePath(file.scope)} · Updated{" "}
            {formatCompactTimestamp(file.updatedAt)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {editing ? (
            <>
              <button
                className="btn btn-ghost btn-xs"
                onClick={() => {
                  setDraft(file.content);
                  setEditing(false);
                }}
                type="button"
              >
                Cancel
              </button>
              <button
                className="btn btn-primary btn-xs"
                disabled={saving}
                onClick={() => {
                  void (async () => {
                    if (await onSave(draft)) setEditing(false);
                  })();
                }}
                type="button"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <button
              className="btn btn-ghost btn-xs"
              onClick={() => {
                setDraft(file.content);
                setEditing(true);
              }}
              type="button"
            >
              Edit
            </button>
          )}
          <button
            className="btn btn-error btn-soft btn-xs"
            disabled={deleting || saving}
            onClick={() => {
              if (window.confirm(`Delete the memory file for "${label}"?\nThis cannot be undone.`))
                void onDelete();
            }}
            type="button"
          >
            {deleting ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>

      {editing ? (
        <textarea
          aria-label={`${label} contents`}
          className="textarea mt-3 min-h-[20rem] w-full resize-y font-mono text-[0.78rem] leading-6"
          onChange={(event) => {
            if (event.target instanceof HTMLTextAreaElement) setDraft(event.target.value);
          }}
          value={draft}
        />
      ) : (
        <pre className="mt-3 max-h-[36rem] overflow-auto rounded border border-line bg-surface-muted p-3 font-mono text-[0.76rem] leading-6 whitespace-pre-wrap break-words text-ink-soft">
          {file.content}
        </pre>
      )}
    </section>
  );
}

function sharedMemoryRelativePath(scope: SharedMemoryScope): string {
  if (scope.type === "guild") return "MEMORY.md";
  if (scope.type === "channel") return `${scope.channelId}/MEMORY.md`;
  return `${scope.channelId}/${scope.threadId}/MEMORY.md`;
}

function sharedMemoryScopeLabel(
  scope: SharedMemoryScope,
  channelNames: ReadonlyMap<string, string>,
): string {
  const label = (channelId: string): string => channelNames.get(channelId) ?? channelId;
  if (scope.type === "guild") return "Guild-wide";
  if (scope.type === "channel") return `#${label(scope.channelId)}`;
  return `${label(scope.threadId)} (#${label(scope.channelId)})`;
}
