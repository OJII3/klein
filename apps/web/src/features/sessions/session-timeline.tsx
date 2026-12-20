import type { PiViewerEvent, ViewerSessionSummary } from "@klein/webui-api";
import { EmptyState } from "../../components/feedback";
import { JsonValue } from "../../components/json-value";
import {
  formatClockSeconds,
  formatCompactTimestamp,
  formatTimestamp,
  sessionLabel,
} from "../../lib/format";
import { SurfaceTextRewriteResult } from "./surface-text-rewrite-result";
import { WorkerResultTranslationComparison } from "./worker-result-translation-comparison";

interface SessionTimelineProps {
  events: PiViewerEvent[];
  loadingMore: boolean;
  nextCursor: string | null;
  onLoadMore: () => void;
  session: ViewerSessionSummary;
}

function roleTone(role: string | undefined): string {
  if (!role) return "badge-ghost";
  switch (role) {
    case "user":
      return "badge-info badge-soft";
    case "assistant":
      return "badge-success badge-soft";
    case "tool":
      return "badge-neutral badge-soft";
    default:
      return "badge-ghost";
  }
}

function EventContent({ value }: { value: unknown }) {
  if (typeof value === "string") {
    return (
      <p className="mt-1.5 max-w-[60rem] text-[0.82rem] leading-6 break-words whitespace-pre-wrap text-ink-soft">
        {value}
      </p>
    );
  }

  return (
    <div className="mt-2 max-w-[60rem]">
      <JsonValue value={value} />
    </div>
  );
}

export function SessionTimeline({
  events,
  loadingMore,
  nextCursor,
  onLoadMore,
  session,
}: SessionTimelineProps) {
  return (
    <div className="flex min-w-0 flex-col">
      <header className="border-b border-line px-4 py-4">
        <h2
          className="truncate text-[1.05rem] leading-snug font-semibold text-ink"
          title={session.channelKey}
        >
          {sessionLabel(session)}
        </h2>
        <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-[0.68rem]">
          <div className="flex gap-1.5">
            <dt className="text-ink-faint">Messages</dt>
            <dd className="font-mono text-ink-soft">{session.messageCount}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-ink-faint">Started</dt>
            <dd className="font-mono text-ink-soft">{formatCompactTimestamp(session.created)}</dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-ink-faint">Updated</dt>
            <dd className="font-mono text-ink-soft">{formatCompactTimestamp(session.modified)}</dd>
          </div>
        </dl>
      </header>

      {events.length === 0 ? (
        <EmptyState>No events</EmptyState>
      ) : (
        <div className="divide-y divide-line">
          {events.map((event) => (
            <article
              className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[4.5rem_minmax(0,1fr)]"
              key={event.id}
            >
              <time
                className="font-mono text-[0.66rem] text-ink-faint sm:pt-0.5"
                dateTime={event.timestamp}
                title={formatTimestamp(event.timestamp)}
              >
                {formatClockSeconds(event.timestamp)}
              </time>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {event.role && (
                    <span className={`badge badge-sm font-medium ${roleTone(event.role)}`}>
                      {event.role}
                    </span>
                  )}
                  <span className="font-mono text-[0.63rem] text-ink-faint">{event.kind}</span>
                </div>
                {event.errorMessage && (
                  <div
                    className="alert alert-error alert-soft mt-2 text-[0.8rem] leading-6"
                    role="alert"
                  >
                    {event.errorMessage}
                  </div>
                )}
                {event.workerResultTranslation ? (
                  <WorkerResultTranslationComparison translation={event.workerResultTranslation} />
                ) : event.surfaceTextRewrite ? (
                  <SurfaceTextRewriteResult rewrite={event.surfaceTextRewrite} />
                ) : (
                  event.content !== undefined &&
                  (!Array.isArray(event.content) || event.content.length > 0) && (
                    <EventContent value={event.content} />
                  )
                )}
                {event.parentId && (
                  <p className="mt-1.5 font-mono text-[0.62rem] text-ink-faint">
                    parent {event.parentId}
                  </p>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {events.length > 0 && (
        <div className="flex justify-center border-t border-line px-3 py-2.5">
          {nextCursor ? (
            <button
              className="btn btn-xs"
              disabled={loadingMore}
              onClick={onLoadMore}
              type="button"
            >
              {loadingMore ? "Loading…" : "Load older events"}
            </button>
          ) : (
            <p className="text-[0.66rem] text-ink-faint">No older events</p>
          )}
        </div>
      )}
    </div>
  );
}
