import { useMemo, useState } from "preact/hooks";

import type { ProactiveSignalStatus, ProactiveSignalView } from "@klein/webui-api";
import { EmptyState } from "../../components/feedback";
import { formatCompactTimestamp } from "../../lib/format";
import { EntryRow } from "./entry-row";
import {
  channelLabel,
  countSignalStatuses,
  DELIVERY_LABELS,
  scopeLabel,
  SIGNAL_STATUS_LABELS,
  SIGNAL_STATUS_TONES,
  toExternalUrl,
  URGENCY_LABELS,
  URGENCY_TONES,
} from "./proactivity-labels";

type SignalFilter = "all" | ProactiveSignalStatus;

const SIGNAL_FILTERS: readonly { value: SignalFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "queued", label: "Queued" },
  { value: "surfaced", label: "Surfaced" },
  { value: "dismissed", label: "Dismissed" },
  { value: "expired", label: "Expired" },
];

export function SignalSection({
  channelNames,
  signals,
  truncated,
}: {
  channelNames: ReadonlyMap<string, string>;
  signals: readonly ProactiveSignalView[];
  truncated: boolean;
}) {
  const [filter, setFilter] = useState<SignalFilter>("all");
  const counts = useMemo(() => countSignalStatuses(signals), [signals]);
  const visible = useMemo(
    () => (filter === "all" ? signals : signals.filter((signal) => signal.status === filter)),
    [filter, signals],
  );

  return (
    <section className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold text-ink">Signals</h2>
          <span className="font-mono text-[0.68rem] text-ink-faint">
            {signals.length.toLocaleString("en-US")} signals{truncated ? " (latest only)" : ""}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {SIGNAL_FILTERS.map((item) => {
            const count = item.value === "all" ? signals.length : counts[item.value];
            return (
              <button
                aria-pressed={filter === item.value}
                className={`btn btn-xs ${filter === item.value ? "btn-primary" : "btn-ghost"}`}
                key={item.value}
                onClick={() => setFilter(item.value)}
                type="button"
              >
                {item.label}
                <span className="font-mono text-[0.65rem] opacity-70">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState>No signals match the filter</EmptyState>
      ) : (
        <ul>
          {visible.map((signal) => (
            <SignalRow channelNames={channelNames} key={signal.id} signal={signal} />
          ))}
        </ul>
      )}
    </section>
  );
}

function SignalRow({
  channelNames,
  signal,
}: {
  channelNames: ReadonlyMap<string, string>;
  signal: ProactiveSignalView;
}) {
  const evidenceUrl = signal.evidence?.url;
  const externalEvidenceUrl = evidenceUrl === undefined ? undefined : toExternalUrl(evidenceUrl);

  return (
    <li className="border-b border-line/70 px-4 py-3 last:border-b-0">
      <EntryRow
        meta={
          <>
            <time dateTime={signal.observedAt}>{formatCompactTimestamp(signal.observedAt)}</time>
            {signal.surfacedAt && <p>Surfaced {formatCompactTimestamp(signal.surfacedAt)}</p>}
            {signal.expiresAt && <p>Expires {formatCompactTimestamp(signal.expiresAt)}</p>}
          </>
        }
      >
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`badge badge-sm ${SIGNAL_STATUS_TONES[signal.status]}`}>
              {SIGNAL_STATUS_LABELS[signal.status]}
            </span>
            <span className={`badge badge-sm ${URGENCY_TONES[signal.urgency]}`}>
              {URGENCY_LABELS[signal.urgency]}
            </span>
            {signal.deliveryMode && (
              <span className="badge badge-sm badge-ghost">
                {DELIVERY_LABELS[signal.deliveryMode]}
              </span>
            )}
            <span className="text-[0.7rem] text-ink-faint">
              {channelLabel(channelNames, signal.channelId)} · {scopeLabel(signal.accessScope)}
            </span>
          </div>
          <p className="mt-1.5 text-sm font-medium leading-snug text-ink">{signal.title}</p>
          <p className="mt-1 text-[0.78rem] leading-snug text-ink-soft">{signal.summary}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.7rem] text-ink-soft">
            <span>{signal.topic}</span>
            <span className="text-ink-faint">
              Source: {signal.source.kind}
              {signal.source.ref ? ` (${signal.source.ref})` : ""}
            </span>
            {signal.audience === "public" && (
              <span className="badge badge-xs badge-ghost">Public</span>
            )}
          </p>
          {signal.evidence && (
            <details className="mt-2">
              <summary className="cursor-pointer text-[0.7rem] text-ink-soft">Evidence</summary>
              {signal.evidence.text && (
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-surface-muted p-2 font-mono text-[0.68rem] text-ink-soft">
                  {signal.evidence.text}
                </pre>
              )}
              {evidenceUrl && externalEvidenceUrl && (
                <a
                  className="mt-1 inline-block break-all text-[0.7rem] text-blue hover:underline"
                  href={externalEvidenceUrl}
                  rel="noreferrer"
                  target="_blank"
                >
                  {evidenceUrl}
                </a>
              )}
              {evidenceUrl && !externalEvidenceUrl && (
                <p className="mt-1 break-all font-mono text-[0.7rem] text-ink-faint">
                  {evidenceUrl}
                </p>
              )}
            </details>
          )}
        </div>
      </EntryRow>
    </li>
  );
}
