export type ToolUsageScope = "conversation" | "worker" | "coding" | "standalone" | "all";

export interface ToolUsageQuery {
  readonly days?: number;
  readonly tzOffsetMinutes?: number;
  readonly scope?: ToolUsageScope;
}

export interface DailyToolCount {
  readonly calls: number;
  readonly errors: number;
}

export interface DailyToolUsagePoint {
  readonly date: string;
  readonly calls: number;
  readonly errors: number;
  readonly tools: Readonly<Record<string, DailyToolCount>>;
}

export interface ToolUsageStat {
  readonly name: string;
  readonly calls: number;
  readonly errors: number;
  readonly lastCalledAt: string | null;
}

export interface McpServerUsageStat {
  readonly name: string;
  readonly calls: number;
  readonly errors: number;
  readonly toolCount: number;
  readonly lastCalledAt: string | null;
}

export interface ToolUsageReport {
  readonly totalCalls: number;
  readonly totalErrors: number;
  readonly sessionCount: number;
  readonly tools: readonly ToolUsageStat[];
  readonly mcpServers: readonly McpServerUsageStat[];
  readonly daily: readonly DailyToolUsagePoint[];
}
