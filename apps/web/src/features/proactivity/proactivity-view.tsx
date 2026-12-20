import type { ProactivityReport } from "@klein/webui-api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { FollowUpSection } from "./follow-up-section";
import { GoalSection } from "./goal-section";
import { PreferenceSection } from "./preference-section";
import { SignalSection } from "./signal-section";

interface ProactivityViewProps {
  report: ProactivityReport | null;
  loading: boolean;
  error: string | null;
  channelNames: ReadonlyMap<string, string>;
  onRetry: () => void;
}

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
