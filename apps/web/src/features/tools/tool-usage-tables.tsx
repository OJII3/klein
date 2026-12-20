import type { McpServerUsageStat, ToolUsageReport, ToolUsageStat } from "@klein/webui-api";
import { formatCompactTimestamp } from "../../lib/format";

const MCP_TOOL_NAME = /^mcp__(.+?)__(.+)$/;

export function McpServerTable({ servers }: { servers: readonly McpServerUsageStat[] }) {
  return (
    <div className="card overflow-hidden border border-base-300 bg-base-100">
      <SectionHeader count={`${servers.length} servers`} title="MCP Servers" />
      <div className="overflow-x-auto">
        <table className="table table-sm">
          <thead>
            <tr className="border-b border-line bg-surface-muted">
              <th className="px-3 py-2 text-[0.68rem] font-medium text-ink-faint">Server</th>
              <th className="w-[6rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint">
                Calls
              </th>
              <th className="w-[5rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint">
                Tools
              </th>
              <th className="w-[5rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint">
                Errors
              </th>
              <th className="hidden w-[9rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint sm:table-cell">
                Last Call
              </th>
            </tr>
          </thead>
          <tbody>
            {servers.map((server) => (
              <tr className="border-b border-line/70 last:border-b-0" key={server.name}>
                <td className="px-3 py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="badge badge-sm badge-info badge-soft">MCP</span>
                    <code className="truncate font-mono text-[0.78rem] text-ink">
                      {server.name}
                    </code>
                  </span>
                </td>
                <td className="px-3 py-2 text-right font-mono text-[0.78rem] text-ink">
                  {server.calls.toLocaleString("en-US")}
                </td>
                <td className="px-3 py-2 text-right font-mono text-[0.78rem] text-ink-soft">
                  {server.toolCount.toLocaleString("en-US")}
                </td>
                <td
                  className={`px-3 py-2 text-right font-mono text-[0.78rem] ${tone(server.errors)}`}
                >
                  {server.errors.toLocaleString("en-US")}
                </td>
                <td className="hidden px-3 py-2 text-right font-mono text-[0.68rem] text-ink-faint sm:table-cell">
                  {formatCompactTimestamp(server.lastCalledAt ?? undefined)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ToolTable({
  report,
  selectedTool,
  onToggleTool,
}: {
  report: ToolUsageReport;
  selectedTool: string | null;
  onToggleTool: (name: string) => void;
}) {
  return (
    <div className="card overflow-hidden border border-base-300 bg-base-100">
      <SectionHeader
        count={`${report.tools.length} tools`}
        subtitle="Click a row to filter trend"
        title="Tools"
      />
      <div className="overflow-x-auto">
        <table className="table table-sm">
          <thead>
            <tr className="border-b border-line bg-surface-muted">
              <th className="px-3 py-2 text-[0.68rem] font-medium text-ink-faint">Tool</th>
              <th className="hidden w-[10rem] px-3 py-2 text-[0.68rem] font-medium text-ink-faint md:table-cell">
                Kind
              </th>
              <th className="w-[6rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint">
                Calls
              </th>
              <th className="w-[5rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint">
                Errors
              </th>
              <th className="hidden w-[9rem] px-3 py-2 text-right text-[0.68rem] font-medium text-ink-faint sm:table-cell">
                Last Call
              </th>
            </tr>
          </thead>
          <tbody>
            {report.tools.map((tool) => {
              const selected = selectedTool === tool.name;
              return (
                <tr
                  aria-selected={selected}
                  className={`cursor-pointer border-b border-line/70 transition-colors last:border-b-0 ${
                    selected ? "bg-green-soft/60" : "hover:bg-surface-muted/70"
                  }`}
                  key={tool.name}
                  onClick={() => onToggleTool(tool.name)}
                >
                  <td className="px-3 py-2">
                    <code className="block max-w-[34rem] truncate font-mono text-[0.78rem] text-ink">
                      {tool.name}
                    </code>
                    <span className="mt-0.5 block text-[0.62rem] text-ink-faint md:hidden">
                      {toolKind(tool)}
                    </span>
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">{kindBadge(tool)}</td>
                  <td className="px-3 py-2 text-right font-mono text-[0.78rem] text-ink">
                    {tool.calls.toLocaleString("en-US")}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-mono text-[0.78rem] ${tone(tool.errors)}`}
                  >
                    {tool.errors.toLocaleString("en-US")}
                  </td>
                  <td className="hidden px-3 py-2 text-right font-mono text-[0.68rem] text-ink-faint sm:table-cell">
                    {formatCompactTimestamp(tool.lastCalledAt ?? undefined)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SectionHeader({
  title,
  count,
  subtitle,
}: {
  title: string;
  count: string;
  subtitle?: string;
}) {
  return (
    <div className="flex items-center justify-between border-b border-line px-3 py-2">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[0.8rem] font-medium text-ink">{title}</h2>
        {subtitle && <span className="text-[0.65rem] text-ink-faint">{subtitle}</span>}
      </div>
      <span className="font-mono text-[0.62rem] text-ink-faint">{count}</span>
    </div>
  );
}

function mcpServerName(toolName: string): string | undefined {
  return MCP_TOOL_NAME.exec(toolName)?.[1];
}

function toolKind(tool: ToolUsageStat): string {
  const server = mcpServerName(tool.name);
  return server ? `MCP: ${server}` : "Built-in";
}

function kindBadge(tool: ToolUsageStat) {
  const server = mcpServerName(tool.name);
  return server ? (
    <span className="badge badge-sm badge-info badge-soft normal-case">MCP: {server}</span>
  ) : (
    <span className="badge badge-sm badge-ghost">Built-in</span>
  );
}

function tone(errors: number): string {
  return errors > 0 ? "text-red" : "text-ink-soft";
}
