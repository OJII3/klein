import type { DailyToolUsagePoint, ToolUsageStat } from "@klein/webui-api";

export type ChartMode = "overview" | "tools";

export interface ChartSeries {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly area?: boolean;
  readonly values: readonly number[];
}

const TOOL_COLORS = ["#3ecf8e", "#6aa9e9", "#e0a94a", "#a78bfa", "#f472b6"] as const;

export function buildSeries(
  daily: readonly DailyToolUsagePoint[],
  tools: readonly ToolUsageStat[],
  mode: ChartMode,
  selectedTool: string | null,
): ChartSeries[] {
  if (selectedTool) {
    return [
      {
        area: true,
        color: "#3ecf8e",
        id: `${selectedTool}:calls`,
        label: "Calls",
        values: daily.map((point) => point.tools[selectedTool]?.calls ?? 0),
      },
      {
        color: "#ef7a70",
        id: `${selectedTool}:errors`,
        label: "Errors",
        values: daily.map((point) => point.tools[selectedTool]?.errors ?? 0),
      },
    ];
  }

  if (mode === "overview") {
    return [
      {
        area: true,
        color: "#3ecf8e",
        id: "total-calls",
        label: "Calls",
        values: daily.map((point) => point.calls),
      },
      {
        color: "#ef7a70",
        id: "total-errors",
        label: "Errors",
        values: daily.map((point) => point.errors),
      },
    ];
  }

  return tools.slice(0, TOOL_COLORS.length).map((tool, index) => ({
    color: TOOL_COLORS[index] ?? "#3ecf8e",
    id: tool.name,
    label: tool.name,
    values: daily.map((point) => point.tools[tool.name]?.calls ?? 0),
  }));
}

export function niceCeil(value: number): number {
  if (value <= 0) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return Math.max(4, step * magnitude);
}

export function pickLabelIndices(total: number, maxLabels: number): number[] {
  if (total <= 0) return [];
  if (total <= maxLabels) {
    return Array.from({ length: total }, (_, index) => index);
  }
  const stride = Math.ceil((total - 1) / (maxLabels - 1));
  const indices: number[] = [];
  for (let index = 0; index < total; index += stride) {
    indices.push(index);
  }
  if (indices[indices.length - 1] !== total - 1) {
    indices.push(total - 1);
  }
  return indices;
}
