import type { InitiativeGoalView } from "@klein/webui-api";
import { EmptyState } from "../../components/feedback";
import { formatCompactTimestamp } from "../../lib/format";
import { EntryRow } from "./entry-row";
import {
  channelLabel,
  GOAL_DELIVERY_LABELS,
  GOAL_RISK_LABELS,
  GOAL_STATUS_LABELS,
  GOAL_STATUS_TONES,
  scopeLabel,
} from "./proactivity-labels";

export function GoalSection({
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
