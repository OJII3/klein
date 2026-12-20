import { useEffect, useState } from "preact/hooks";

import type { ViewerLogQuery, PinoViewerEvent } from "@klein/webui-api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { LEVEL_OPTIONS, levelLabel } from "../../lib/format";
import { LogTable } from "./log-table";

interface LogsViewProps {
  logs: PinoViewerEvent[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  nextCursor: string | null;
  filters: ViewerLogQuery;
  onFilter: (query: ViewerLogQuery) => void;
  onRetry: () => void;
  onLoadMore: () => void;
}

interface LogFilterDraft {
  level: string;
  q: string;
  channelId: string;
  event: string;
}

const EMPTY_DRAFT: LogFilterDraft = { level: "", q: "", channelId: "", event: "" };

function draftFromFilters(filters: ViewerLogQuery): LogFilterDraft {
  return {
    level: filters.level ?? "",
    q: filters.q ?? "",
    channelId: filters.channelId ?? "",
    event: filters.event ?? "",
  };
}

export function LogsView({
  logs,
  loading,
  loadingMore,
  error,
  nextCursor,
  filters,
  onFilter,
  onRetry,
  onLoadMore,
}: LogsViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draft, setDraft] = useState(() => draftFromFilters(filters));

  useEffect(() => setDraft(draftFromFilters(filters)), [filters]);

  const errorCount = logs.filter((log) => {
    const level = levelLabel(log.level);
    return level === "error" || level === "fatal";
  }).length;
  const warnCount = logs.filter((log) => levelLabel(log.level) === "warn").length;

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    onFilter({
      limit: 100,
      ...(draft.level ? { level: draft.level } : {}),
      ...(draft.q ? { q: draft.q } : {}),
      ...(draft.channelId ? { channelId: draft.channelId } : {}),
      ...(draft.event ? { event: draft.event } : {}),
    });
  };

  const clear = () => {
    setDraft(EMPTY_DRAFT);
    onFilter({ limit: 100 });
  };

  const update = (key: keyof LogFilterDraft) => (event: Event) => {
    const { target } = event;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
    setDraft((current) => ({ ...current, [key]: target.value }));
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby="logs-heading">
      <ViewHeader headingId="logs-heading" title="Application Logs">
        <StatStrip>
          <Stat label="Showing" value={logs.length.toLocaleString("en-US")} />
          <Stat label="Errors" tone={errorCount > 0 ? "text-red" : "text-ink"} value={errorCount} />
          <Stat
            label="Warnings"
            tone={warnCount > 0 ? "text-amber" : "text-ink"}
            value={warnCount}
          />
        </StatStrip>
      </ViewHeader>

      <search aria-label="Filter logs">
        <form className="card border border-base-300 bg-base-100 p-3" onSubmit={submit}>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[9rem_minmax(0,1fr)_10rem_10rem_auto] xl:items-end">
            <label className="flex flex-col gap-1">
              <span className="text-[0.7rem] font-medium text-ink-soft">Level</span>
              <select
                className="select select-sm w-full"
                onChange={update("level")}
                value={draft.level}
              >
                <option value="">All</option>
                {LEVEL_OPTIONS.map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[0.7rem] font-medium text-ink-soft">Search</span>
              <input
                aria-label="Search"
                className="input input-sm w-full"
                onChange={update("q")}
                placeholder="Search summaries and event names"
                type="search"
                value={draft.q}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[0.7rem] font-medium text-ink-soft">Channel</span>
              <input
                aria-label="Channel"
                className="input input-sm w-full"
                onChange={update("channelId")}
                placeholder="Channel ID"
                value={draft.channelId}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[0.7rem] font-medium text-ink-soft">Event</span>
              <input
                aria-label="Event"
                className="input input-sm w-full"
                onChange={update("event")}
                placeholder="Event name"
                value={draft.event}
              />
            </label>
            <div className="flex gap-2 sm:col-span-2 xl:col-span-1 xl:justify-end">
              <button className="btn btn-primary btn-sm" type="submit">
                Filter
              </button>
              <button className="btn btn-ghost btn-sm" onClick={clear} type="button">
                Clear
              </button>
            </div>
          </div>
        </form>
      </search>

      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      {loading && logs.length === 0 ? (
        <div className="card border border-base-300 bg-base-100">
          <LoadingState />
        </div>
      ) : logs.length === 0 ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>No logs match the filters</EmptyState>
        </div>
      ) : (
        <div className="card overflow-hidden border border-base-300 bg-base-100">
          <LogTable
            expandedId={expandedId}
            logs={logs}
            onToggle={(id) => setExpandedId((current) => (current === id ? null : id))}
          />
          <div className="flex justify-center border-t border-line px-3 py-2.5">
            {nextCursor ? (
              <button
                className="btn btn-xs"
                disabled={loadingMore}
                onClick={onLoadMore}
                type="button"
              >
                {loadingMore ? "Loading…" : "Load older logs"}
              </button>
            ) : (
              <p className="text-[0.7rem] text-ink-faint">No older logs</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
