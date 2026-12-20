import { useState } from "preact/hooks";

import type { ToolUsageReport, ToolUsageScope } from "@klein/webui-api";
import { EmptyState, ErrorNotice, LoadingState } from "../../components/feedback";
import { Stat, StatStrip } from "../../components/stats";
import { ViewHeader } from "../../components/view-header";
import { ToolUsageChart } from "./tool-usage-chart";
import type { ChartMode } from "./tool-usage-chart-data";
import { McpServerTable, ToolTable } from "./tool-usage-tables";

interface ToolsViewProps {
  report: ToolUsageReport | null;
  loading: boolean;
  error: string | null;
  days: number | undefined;
  scope: ToolUsageScope;
  onChangeDays: (days: number | undefined) => void;
  onChangeScope: (scope: ToolUsageScope) => void;
  onRetry: () => void;
}

const RANGE_OPTIONS: readonly { label: string; value: number | undefined }[] = [
  { label: "7d", value: 7 },
  { label: "14d", value: 14 },
  { label: "30d", value: 30 },
  { label: "All", value: undefined },
];

const SCOPE_OPTIONS: readonly { label: string; value: ToolUsageScope }[] = [
  { label: "Conversation", value: "conversation" },
  { label: "Worker", value: "worker" },
  { label: "Coding", value: "coding" },
  { label: "Standalone", value: "standalone" },
  { label: "All", value: "all" },
];

export function ToolsView({
  report,
  loading,
  error,
  days,
  scope,
  onChangeDays,
  onChangeScope,
  onRetry,
}: ToolsViewProps) {
  const [chartMode, setChartMode] = useState<ChartMode>("overview");
  const [selectedTool, setSelectedTool] = useState<string | null>(null);

  const toggleTool = (toolName: string) => {
    setSelectedTool((current) => (current === toolName ? null : toolName));
  };

  return (
    <section className="flex flex-col gap-4" aria-labelledby="tools-heading">
      <ViewHeader headingId="tools-heading" title="Tool Usage">
        <div className="flex flex-wrap items-center gap-2">
          <fieldset className="join m-0 border-0 p-0" aria-label="Time range">
            {RANGE_OPTIONS.map((option) => (
              <button
                className={`btn btn-xs join-item ${
                  days === option.value
                    ? "btn-primary"
                    : "border-base-300 bg-base-100 text-ink-soft"
                }`}
                key={option.label}
                onClick={() => onChangeDays(option.value)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </fieldset>
          <fieldset className="join m-0 border-0 p-0" aria-label="Session scope">
            {SCOPE_OPTIONS.map((option) => (
              <button
                className={`btn btn-xs join-item ${
                  scope === option.value
                    ? "btn-primary"
                    : "border-base-300 bg-base-100 text-ink-soft"
                }`}
                key={option.value}
                onClick={() => onChangeScope(option.value)}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </fieldset>
          {report && (
            <StatStrip>
              <Stat label="Calls" value={report.totalCalls.toLocaleString("en-US")} />
              <Stat label="Tools" value={report.tools.length.toLocaleString("en-US")} />
              <Stat label="MCP Servers" value={report.mcpServers.length.toLocaleString("en-US")} />
              <Stat
                label="Errors"
                tone={report.totalErrors > 0 ? "text-red" : "text-ink"}
                value={report.totalErrors.toLocaleString("en-US")}
              />
            </StatStrip>
          )}
        </div>
      </ViewHeader>

      {error && <ErrorNotice message={error} onRetry={onRetry} />}
      {loading && !report ? (
        <div className="card border border-base-300 bg-base-100">
          <LoadingState />
        </div>
      ) : !report ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>No tool calls yet</EmptyState>
        </div>
      ) : report.tools.length === 0 && report.daily.every((point) => point.calls === 0) ? (
        <div className="card border border-base-300 bg-base-100">
          <EmptyState>No tool calls yet</EmptyState>
        </div>
      ) : (
        <>
          <ToolUsageChart
            daily={report.daily}
            mode={chartMode}
            onClearSelectedTool={() => setSelectedTool(null)}
            onModeChange={setChartMode}
            selectedTool={selectedTool}
            tools={report.tools}
          />
          {report.mcpServers.length > 0 && <McpServerTable servers={report.mcpServers} />}
          <ToolTable onToggleTool={toggleTool} report={report} selectedTool={selectedTool} />
        </>
      )}
    </section>
  );
}
