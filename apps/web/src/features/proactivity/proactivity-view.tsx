import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";

import {
  type FollowUpStatus,
  type FollowUpView,
  type FollowUpWatcherKind,
  type InitiativeGoalDelivery,
  type InitiativeGoalRisk,
  type InitiativeGoalStatus,
  type InitiativeGoalView,
  type ProactiveDeliveryMode,
  type ProactivePreferenceView,
  type ProactiveSignalStatus,
  type ProactiveSignalView,
  type ProactiveTopicMode,
  type ProactiveUrgency,
  type ProactivityReport,
} from "../../api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { formatCompactTimestamp } from "../../lib/format";

interface ProactivityViewProps {
  report: ProactivityReport | null;
  loading: boolean;
  error: string | null;
  channelNames: ReadonlyMap<string, string>;
  onRetry: () => void;
}

type SignalFilter = "all" | ProactiveSignalStatus;

const SIGNAL_FILTERS: readonly { value: SignalFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "queued", label: "Queued" },
  { value: "surfaced", label: "Surfaced" },
  { value: "dismissed", label: "Dismissed" },
  { value: "expired", label: "Expired" },
];

const SIGNAL_STATUS_LABELS: Readonly<Record<ProactiveSignalStatus, string>> = {
  queued: "Queued",
  surfaced: "Surfaced",
  dismissed: "Dismissed",
  expired: "Expired",
};

const SIGNAL_STATUS_TONES: Readonly<Record<ProactiveSignalStatus, string>> = {
  queued: "badge-success badge-soft",
  surfaced: "badge-info badge-soft",
  dismissed: "badge-ghost",
  expired: "badge-ghost",
};

const URGENCY_LABELS: Readonly<Record<ProactiveUrgency, string>> = {
  now: "Now",
  today: "Today",
  digest: "Digest",
  silent: "Silent",
};

const URGENCY_TONES: Readonly<Record<ProactiveUrgency, string>> = {
  now: "badge-error badge-soft",
  today: "badge-warning badge-soft",
  digest: "badge-info badge-soft",
  silent: "badge-ghost",
};

const DELIVERY_LABELS: Readonly<Record<ProactiveDeliveryMode, string>> = {
  interrupt: "Interrupt",
  attach: "Attach",
  digest: "Digest",
  silent: "Silent",
};

const FOLLOW_UP_STATUS_LABELS: Readonly<Record<FollowUpStatus, string>> = {
  active: "Active",
  notified: "Notified",
  done: "Done",
  orphaned: "Orphaned",
  expired: "Expired",
  dismissed: "Dismissed",
};

const FOLLOW_UP_STATUS_TONES: Readonly<Record<FollowUpStatus, string>> = {
  active: "badge-success badge-soft",
  notified: "badge-info badge-soft",
  done: "badge-ghost",
  orphaned: "badge-warning badge-soft",
  expired: "badge-ghost",
  dismissed: "badge-ghost",
};

const WATCHER_LABELS: Readonly<Record<FollowUpWatcherKind, string>> = {
  watch: "Watch",
  reminder: "Reminder",
  worker: "Worker",
};

const GOAL_STATUS_LABELS: Readonly<Record<InitiativeGoalStatus, string>> = {
  scheduled: "Scheduled",
  running: "Running",
  ready: "Ready",
  delivered: "Delivered",
  dismissed: "Dismissed",
  expired: "Expired",
  failed: "Failed",
};

const GOAL_STATUS_TONES: Readonly<Record<InitiativeGoalStatus, string>> = {
  scheduled: "badge-info badge-soft",
  running: "badge-warning badge-soft",
  ready: "badge-success badge-soft",
  delivered: "badge-ghost",
  dismissed: "badge-ghost",
  expired: "badge-ghost",
  failed: "badge-error badge-soft",
};

const GOAL_RISK_LABELS: Readonly<Record<InitiativeGoalRisk, string>> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

const GOAL_DELIVERY_LABELS: Readonly<Record<InitiativeGoalDelivery, string>> = {
  interrupt: "Interrupt",
  attach: "Attach",
  digest: "Digest",
  silent: "Silent",
};

const TOPIC_MODE_LABELS: Readonly<Record<ProactiveTopicMode, string>> = {
  allow: "Allow",
  mute: "Mute",
  "urgent-only": "Urgent only",
};

export function ProactivityView({
  report,
  loading,
  error,
  channelNames,
  onRetry,
}: ProactivityViewProps) {
  const queuedSignals = report?.signals.filter((signal) => signal.status === "queued") ?? [];
  const surfacedSignals = report?.signals.filter((signal) => signal.status === "surfaced") ?? [];
  const activeFollowUps =
    report?.followUps.filter((followUp) => followUp.status === "active") ?? [];
  const activeGoals =
    report?.goals.filter(
      (goal) => goal.status === "scheduled" || goal.status === "running" || goal.status === "ready",
    ) ?? [];

  return (
    <section className="flex flex-col gap-4" aria-labelledby="proactivity-heading">
      <ViewHeader headingId="proactivity-heading" title="Proactivity">
        {report && (
          <StatStrip>
            <Stat label="Queued signals" value={queuedSignals.length.toLocaleString("en-US")} />
            <Stat label="Surfaced" value={surfacedSignals.length.toLocaleString("en-US")} />
            <Stat
              label="Active follow-ups"
              value={activeFollowUps.length.toLocaleString("en-US")}
            />
            <Stat label="Goals" value={activeGoals.length.toLocaleString("en-US")} />
            <Stat label="Preferences" value={report.preferences.length.toLocaleString("en-US")} />
          </StatStrip>
        )}
      </ViewHeader>

      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      {!error && loading && !report ? (
        <div className="card border border-base-300 bg-base-100">
          <LoadingState />
        </div>
      ) : !error && !report ? null : report && !report.enabled ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>Proactivity is disabled</EmptyState>
        </div>
      ) : report ? (
        <>
          <SignalSection
            channelNames={channelNames}
            signals={report.signals}
            truncated={report.signalsTruncated}
          />
          <GoalSection channelNames={channelNames} goals={report.goals} />
          <FollowUpSection channelNames={channelNames} followUps={report.followUps} />
          <PreferenceSection channelNames={channelNames} preferences={report.preferences} />
        </>
      ) : null}
    </section>
  );
}

function SignalSection({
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

function GoalSection({
  channelNames,
  goals,
}: {
  channelNames: ReadonlyMap<string, string>;
  goals: readonly InitiativeGoalView[];
}) {
  return (
    <section className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">Goals</h2>
        <span className="font-mono text-[0.68rem] text-ink-faint">
          {goals.length.toLocaleString("en-US")} goals
        </span>
      </div>

      {goals.length === 0 ? (
        <EmptyState>No goals yet</EmptyState>
      ) : (
        <ul>
          {goals.map((goal) => (
            <GoalRow channelNames={channelNames} goal={goal} key={goal.id} />
          ))}
        </ul>
      )}
    </section>
  );
}

function GoalRow({
  channelNames,
  goal,
}: {
  channelNames: ReadonlyMap<string, string>;
  goal: InitiativeGoalView;
}) {
  return (
    <li className="border-b border-line/70 px-4 py-3 last:border-b-0">
      <EntryRow
        meta={
          <>
            <p>Due {formatCompactTimestamp(goal.dueAt)}</p>
            <p>Expires {formatCompactTimestamp(goal.expiresAt)}</p>
            {goal.workerId && <p className="break-all font-mono">{goal.workerId}</p>}
            {goal.signalId && <p className="break-all font-mono">{goal.signalId}</p>}
          </>
        }
      >
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`badge badge-sm ${GOAL_STATUS_TONES[goal.status]}`}>
              {GOAL_STATUS_LABELS[goal.status]}
            </span>
            <span className="badge badge-sm badge-ghost">{GOAL_RISK_LABELS[goal.risk]}</span>
            {goal.deliveryMode && (
              <span className="badge badge-sm badge-ghost">
                {GOAL_DELIVERY_LABELS[goal.deliveryMode]}
              </span>
            )}
            <span className="text-[0.7rem] text-ink-faint">
              {channelLabel(channelNames, goal.channelId)} · {scopeLabel(goal.accessScope)}
            </span>
            <span className="text-[0.7rem] text-ink-faint">
              {goal.createdBy === "planner" ? "Planner" : "Conversation"}
            </span>
          </div>
          <p className="mt-1.5 text-sm font-medium leading-snug text-ink">{goal.title}</p>
          <p className="mt-1 text-[0.78rem] leading-snug text-ink-soft">{goal.rationale}</p>
          <details className="mt-2">
            <summary className="cursor-pointer text-[0.7rem] text-ink-soft">Plan</summary>
            <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-surface-muted p-2 font-mono text-[0.68rem] text-ink-soft">
              {goal.plan}
            </pre>
          </details>
          {goal.lastError && (
            <p className="mt-1 text-[0.7rem] text-error">Failed: {goal.lastError}</p>
          )}
        </div>
      </EntryRow>
    </li>
  );
}

function FollowUpSection({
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

function PreferenceSection({
  channelNames,
  preferences,
}: {
  channelNames: ReadonlyMap<string, string>;
  preferences: readonly ProactivePreferenceView[];
}) {
  return (
    <section className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold text-ink">Preferences</h2>
        <span className="font-mono text-[0.68rem] text-ink-faint">
          {preferences.length.toLocaleString("en-US")} preferences
        </span>
      </div>

      {preferences.length === 0 ? (
        <EmptyState>No preferences yet</EmptyState>
      ) : (
        <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-3">
          {preferences.map((preference) => (
            <PreferenceCard
              channelNames={channelNames}
              key={preference.key}
              preference={preference}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function PreferenceCard({
  channelNames,
  preference,
}: {
  channelNames: ReadonlyMap<string, string>;
  preference: ProactivePreferenceView;
}) {
  const hasDelivery = Object.keys(preference.delivery).length > 0;
  const hasContent = hasDelivery || preference.topics.length > 0 || preference.notes.length > 0;

  return (
    <article className="rounded border border-line bg-surface-muted/60 p-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="badge badge-sm badge-ghost">
            {preference.scope === "user" ? "User" : "Channel"}
          </span>
          <span className="truncate text-[0.78rem] font-medium text-ink">
            {preference.scope === "channel" && preference.channelId
              ? channelLabel(channelNames, preference.channelId)
              : `User ${preference.userId ?? ""}`}
          </span>
        </div>
        <code className="font-mono text-[0.62rem] text-ink-faint">{preference.key}</code>
      </header>

      {!hasContent ? (
        <p className="mt-2 text-[0.7rem] text-ink-faint">Defaults only</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          {hasDelivery && (
            <PreferenceGroup title="Delivery">
              {preference.delivery.defaultMode && (
                <PreferenceLine
                  label="Default"
                  value={DELIVERY_LABELS[preference.delivery.defaultMode]}
                />
              )}
              {preference.delivery.quietHours && (
                <PreferenceLine
                  label="Quiet hours"
                  value={`${preference.delivery.quietHours.start}-${preference.delivery.quietHours.end}`}
                />
              )}
              {preference.delivery.digestAt && (
                <PreferenceLine label="Digest" value={preference.delivery.digestAt} />
              )}
              {preference.delivery.maxPerDay !== undefined && (
                <PreferenceLine label="Daily limit" value={`${preference.delivery.maxPerDay}`} />
              )}
            </PreferenceGroup>
          )}

          {preference.topics.length > 0 && (
            <PreferenceGroup title="Topics">
              {preference.topics.map((topic) => (
                <div className="flex flex-wrap items-baseline gap-1.5" key={topic.topic}>
                  <span className="text-[0.72rem] text-ink">{topic.topic}</span>
                  <span className="badge badge-xs badge-ghost">
                    {TOPIC_MODE_LABELS[topic.mode]}
                  </span>
                  {topic.until && (
                    <span className="text-[0.65rem] text-ink-faint">until {topic.until}</span>
                  )}
                </div>
              ))}
            </PreferenceGroup>
          )}

          {preference.notes.length > 0 && (
            <PreferenceGroup title="Notes">
              {preference.notes.map((note) => (
                <p className="text-[0.72rem] leading-snug text-ink-soft" key={note}>
                  {note}
                </p>
              ))}
            </PreferenceGroup>
          )}
        </div>
      )}
    </article>
  );
}

function PreferenceGroup({ children, title }: { children: ComponentChildren; title: string }) {
  return (
    <div>
      <h3 className="text-[0.63rem] font-medium tracking-wide text-ink-faint">{title}</h3>
      <div className="mt-0.5 flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

function PreferenceLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 text-[0.72rem]">
      <span className="text-ink-soft">{label}</span>
      <span className="text-ink">{value}</span>
    </div>
  );
}

function EntryRow({ children, meta }: { children: ComponentChildren; meta: ComponentChildren }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4">
      <div className="min-w-0 sm:flex-1">{children}</div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-[0.68rem] text-ink-faint sm:shrink-0 sm:flex-col sm:items-end sm:text-right">
        {meta}
      </div>
    </div>
  );
}

function countSignalStatuses(
  signals: readonly ProactiveSignalView[],
): Record<ProactiveSignalStatus, number> {
  const counts: Record<ProactiveSignalStatus, number> = {
    queued: 0,
    surfaced: 0,
    dismissed: 0,
    expired: 0,
  };
  for (const signal of signals) counts[signal.status] += 1;
  return counts;
}

function channelLabel(channelNames: ReadonlyMap<string, string>, channelId: string): string {
  const name = channelNames.get(channelId);
  return name ? `#${name}` : channelId;
}

function toExternalUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function scopeLabel(scope: string): string {
  if (scope === "public") return "Public";
  if (scope.startsWith("owner:")) return "Owner";
  if (scope.startsWith("user:")) return `User ${scope.slice("user:".length)}`;
  return scope;
}
