import { useMemo, useState } from "preact/hooks";

import type { DailyToolUsagePoint, ToolUsageStat } from "../../api";

export type ChartMode = "overview" | "tools";

interface ToolUsageChartProps {
  daily: readonly DailyToolUsagePoint[];
  tools: readonly ToolUsageStat[];
  mode: ChartMode;
  selectedTool: string | null;
  onModeChange: (mode: ChartMode) => void;
  onClearSelectedTool: () => void;
}

interface ChartSeries {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly area?: boolean;
  readonly values: readonly number[];
}

const TOOL_COLORS = ["#3ecf8e", "#6aa9e9", "#e0a94a", "#a78bfa", "#f472b6"] as const;

const CHART_WIDTH = 720;
const CHART_HEIGHT = 220;
const PAD_TOP = 16;
const PAD_RIGHT = 14;
const PAD_BOTTOM = 28;
const PAD_LEFT = 46;

export function ToolUsageChart({
  daily,
  tools,
  mode,
  selectedTool,
  onModeChange,
  onClearSelectedTool,
}: ToolUsageChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const series = useMemo(
    () => buildSeries(daily, tools, mode, selectedTool),
    [daily, mode, selectedTool, tools],
  );

  const activeIndex =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < daily.length
      ? hoveredIndex
      : daily.length > 0
        ? daily.length - 1
        : null;

  const activePoint = activeIndex !== null ? daily[activeIndex] : undefined;

  const maxValue = useMemo(() => {
    let peak = 0;
    for (const line of series) {
      for (const value of line.values) {
        if (value > peak) peak = value;
      }
    }
    return niceCeil(peak);
  }, [series]);

  const plotWidth = CHART_WIDTH - PAD_LEFT - PAD_RIGHT;
  const plotHeight = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
  const count = daily.length;
  const xForIndex = (index: number) =>
    count <= 1 ? PAD_LEFT + plotWidth / 2 : PAD_LEFT + (plotWidth * index) / (count - 1);
  const yForValue = (value: number) => PAD_TOP + plotHeight - (plotHeight * value) / maxValue;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    value: Math.round(maxValue * ratio),
    y: PAD_TOP + plotHeight - plotHeight * ratio,
  }));

  const xLabelIndices = useMemo(() => pickLabelIndices(count, 8), [count]);
  const hitWidth = count <= 1 ? plotWidth : plotWidth / Math.max(1, count - 1);

  return (
    <div className="card overflow-hidden border border-base-300 bg-base-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[0.8rem] font-medium text-ink">Daily Trend</h2>
          {selectedTool ? (
            <span className="flex items-center gap-1.5 rounded bg-surface-muted px-2 py-0.5 text-[0.68rem] text-ink-soft">
              <code className="font-mono text-ink">{selectedTool}</code>
              <button
                aria-label={`Clear ${selectedTool} filter`}
                className="text-ink-faint transition-colors hover:text-ink"
                onClick={onClearSelectedTool}
                type="button"
              >
                ×
              </button>
            </span>
          ) : (
            <span className="font-mono text-[0.62rem] text-ink-faint">
              {daily.length} {daily.length === 1 ? "day" : "days"}
            </span>
          )}
        </div>

        <div className="join">
          <button
            className={`btn btn-xs join-item ${
              !selectedTool && mode === "overview"
                ? "btn-primary"
                : "border-line bg-surface-muted text-ink-soft"
            }`}
            onClick={() => {
              if (selectedTool) onClearSelectedTool();
              onModeChange("overview");
            }}
            type="button"
          >
            Total &amp; Errors
          </button>
          <button
            className={`btn btn-xs join-item ${
              !selectedTool && mode === "tools"
                ? "btn-primary"
                : "border-line bg-surface-muted text-ink-soft"
            }`}
            onClick={() => {
              if (selectedTool) onClearSelectedTool();
              onModeChange("tools");
            }}
            type="button"
          >
            Top Tools
          </button>
        </div>
      </div>

      {daily.length === 0 ? (
        <div className="px-3 py-8 text-center text-[0.78rem] text-ink-faint">
          No dated tool calls in this range
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[0.7rem]">
            <span className="font-mono text-ink-soft">
              {activePoint ? activePoint.date : "—"}
              {hoveredIndex === null ? " (latest)" : ""}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {series.map((line) => (
                <span className="inline-flex items-center gap-1.5 font-mono" key={line.id}>
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: line.color }}
                  />
                  <span className="text-ink-soft">{line.label}:</span>
                  <span className="font-medium text-ink">
                    {activeIndex !== null
                      ? (line.values[activeIndex] ?? 0).toLocaleString("en-US")
                      : "0"}
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="relative w-full overflow-hidden">
            <svg
              aria-label="Daily tool usage line chart"
              className="block h-auto w-full select-none"
              viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            >
              <defs>
                <linearGradient id="klein-usage-area" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#3ecf8e" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#3ecf8e" stopOpacity="0" />
                </linearGradient>
              </defs>

              {yTicks.map((tick) => (
                <g key={tick.value}>
                  <line
                    stroke="#26322b"
                    strokeWidth="1"
                    x1={PAD_LEFT}
                    x2={CHART_WIDTH - PAD_RIGHT}
                    y1={tick.y}
                    y2={tick.y}
                  />
                  <text
                    fill="#81968a"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                    textAnchor="end"
                    x={PAD_LEFT - 8}
                    y={tick.y + 3.5}
                  >
                    {tick.value.toLocaleString("en-US")}
                  </text>
                </g>
              ))}

              {activeIndex !== null && (
                <line
                  stroke="#35463c"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                  x1={xForIndex(activeIndex)}
                  x2={xForIndex(activeIndex)}
                  y1={PAD_TOP}
                  y2={PAD_TOP + plotHeight}
                />
              )}

              {series.map((line) => {
                const points = line.values.map((value, index) => ({
                  x: xForIndex(index),
                  y: yForValue(value),
                }));
                const linePath = points
                  .map(
                    (point, index) =>
                      `${index === 0 ? "M" : "L"}${point.x.toFixed(1)},${point.y.toFixed(1)}`,
                  )
                  .join(" ");
                const areaPath =
                  line.area && points.length > 1
                    ? `${linePath} L${points[points.length - 1]?.x.toFixed(1) ?? PAD_LEFT},${(PAD_TOP + plotHeight).toFixed(1)} L${points[0]?.x.toFixed(1) ?? PAD_LEFT},${(PAD_TOP + plotHeight).toFixed(1)} Z`
                    : null;

                return (
                  <g key={line.id}>
                    {areaPath && <path d={areaPath} fill="url(#klein-usage-area)" />}
                    {points.length > 1 && (
                      <path
                        d={linePath}
                        fill="none"
                        stroke={line.color}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                      />
                    )}
                    {points.map((point, index) => {
                      const isActive = index === activeIndex;
                      if (!isActive && count > 31) return null;
                      return (
                        <circle
                          cx={point.x}
                          cy={point.y}
                          fill={isActive ? line.color : "#121a15"}
                          key={`${line.id}-${daily[index]?.date ?? index}`}
                          r={isActive ? 4 : 2.2}
                          stroke={line.color}
                          strokeWidth={isActive ? 2 : 1.5}
                        />
                      );
                    })}
                  </g>
                );
              })}

              {xLabelIndices.map((index) => {
                const date = daily[index]?.date;
                if (!date) return null;
                return (
                  <text
                    fill="#81968a"
                    fontFamily="var(--font-mono)"
                    fontSize="10"
                    key={date}
                    textAnchor="middle"
                    x={xForIndex(index)}
                    y={CHART_HEIGHT - 8}
                  >
                    {date.slice(5)}
                  </text>
                );
              })}
            </svg>

            {daily.map((point, index) => {
              const center = xForIndex(index);
              const left = Math.max(PAD_LEFT, center - hitWidth / 2);
              const right = Math.min(CHART_WIDTH - PAD_RIGHT, center + hitWidth / 2);
              const width = Math.max(1, right - left);
              return (
                <button
                  aria-label={`${point.date}: ${point.calls} calls, ${point.errors} errors`}
                  className="absolute cursor-crosshair bg-transparent focus-visible:outline-1"
                  key={point.date}
                  onBlur={() => setHoveredIndex((current) => (current === index ? null : current))}
                  onClick={() => setHoveredIndex(index)}
                  onFocus={() => setHoveredIndex(index)}
                  onMouseEnter={() => setHoveredIndex(index)}
                  onMouseLeave={() =>
                    setHoveredIndex((current) => (current === index ? null : current))
                  }
                  style={{
                    height: `${(plotHeight / CHART_HEIGHT) * 100}%`,
                    left: `${(left / CHART_WIDTH) * 100}%`,
                    top: `${(PAD_TOP / CHART_HEIGHT) * 100}%`,
                    width: `${(width / CHART_WIDTH) * 100}%`,
                  }}
                  type="button"
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function buildSeries(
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

function niceCeil(value: number): number {
  if (value <= 0) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return Math.max(4, step * magnitude);
}

function pickLabelIndices(total: number, maxLabels: number): number[] {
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
