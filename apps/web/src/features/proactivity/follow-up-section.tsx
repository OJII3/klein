import type { FollowUpView } from "@klein/webui-api";
import { EmptyState } from "../../components/feedback";
import { formatCompactTimestamp } from "../../lib/format";
import { EntryRow } from "./entry-row";
import {
  channelLabel,
  FOLLOW_UP_STATUS_LABELS,
  FOLLOW_UP_STATUS_TONES,
  scopeLabel,
  WATCHER_LABELS,
} from "./proactivity-labels";

export function FollowUpSection({
  channelNames,
  followUps,
}: {
  channelNames: ReadonlyMap<string, string>;
  followUps: readonly FollowUpView[];
}) {
  return (
    <section className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">Follow-ups</h2>
        <span className="font-mono text-[0.68rem] text-ink-faint">
          {followUps.length.toLocaleString("en-US")} follow-ups
        </span>
      </div>

      {followUps.length === 0 ? (
        <EmptyState>No follow-ups yet</EmptyState>
      ) : (
        <ul>
          {followUps.map((followUp) => (
            <FollowUpRow channelNames={channelNames} followUp={followUp} key={followUp.id} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FollowUpRow({
  channelNames,
  followUp,
}: {
  channelNames: ReadonlyMap<string, string>;
  followUp: FollowUpView;
}) {
  return (
    <li className="border-b border-line/70 px-4 py-3 last:border-b-0">
      <EntryRow
        meta={
          <>
            <time dateTime={followUp.createdAt}>{formatCompactTimestamp(followUp.createdAt)}</time>
            {followUp.lastNotifiedAt && (
              <p>Notified {formatCompactTimestamp(followUp.lastNotifiedAt)}</p>
            )}
            {followUp.expiresAt && <p>Expires {formatCompactTimestamp(followUp.expiresAt)}</p>}
          </>
        }
      >
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`badge badge-sm ${FOLLOW_UP_STATUS_TONES[followUp.status]}`}>
              {FOLLOW_UP_STATUS_LABELS[followUp.status]}
            </span>
            <span className="badge badge-sm badge-ghost">
              {WATCHER_LABELS[followUp.watcher.kind]}
            </span>
            <span className="text-[0.7rem] text-ink-faint">
              {channelLabel(channelNames, followUp.channelId)} · {scopeLabel(followUp.accessScope)}
            </span>
          </div>
          <p className="mt-1.5 text-sm leading-snug text-ink">{followUp.subject}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.7rem] text-ink-soft">
            <span>{followUp.cadenceLabel}</span>
            <span className="break-all font-mono text-ink-faint">{followUp.watcher.id}</span>
          </p>
        </div>
      </EntryRow>
    </li>
  );
}
