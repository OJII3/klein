import { open, stat } from "node:fs/promises";
import { resolve } from "node:path";

import { parseSessionEntries, type FileEntry } from "@earendil-works/pi-coding-agent";
import { isFileNotFound } from "@shared/type-guards";

import type {
  DailyToolCount,
  DailyToolUsagePoint,
  McpServerUsageStat,
  ToolUsageQuery,
  ToolUsageReader,
  ToolUsageReport,
  ToolUsageScope,
  ToolUsageStat,
} from "@klein/webui-api";
import { listPiSessionFiles } from "./pi-session-files";

interface ToolCounter {
  calls: number;
  errors: number;
  lastCalledAt: number | undefined;
}

interface DailyAccumulator {
  calls: number;
  errors: number;
  tools: Map<string, DailyToolCount>;
}

interface CachedSessionFile {
  size: number;
  mtimeMs: number;
  offset: number;
  remainder: string;
  hourly: Map<number, Map<string, ToolCounter>>;
  undated: Map<string, ToolCounter>;
}

interface McpServerCounter {
  calls: number;
  errors: number;
  toolNames: Set<string>;
  lastCalledAt: number | undefined;
}

const MCP_TOOL_NAME = /^mcp__(.+?)__(.+)$/;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MINUTE_MS = 60 * 1000;

/**
 * Aggregates tool executions from Pi session files. Each session is append-only, so every file is
 * parsed once and then only the newly appended bytes are read on later requests.
 */
export class PiToolUsageReader implements ToolUsageReader {
  private readonly cache = new Map<string, CachedSessionFile>();

  constructor(
    private readonly agentDirectory: string,
    private readonly now: () => number = Date.now,
  ) {}

  async read(query?: ToolUsageQuery): Promise<ToolUsageReport> {
    const scope = query?.scope ?? "conversation";
    const sessionFiles = await listPiSessionFiles(this.agentDirectory, scope);
    const seen = new Set(sessionFiles);

    for (const filePath of sessionFiles) {
      try {
        await this.ingest(filePath);
      } catch (error) {
        if (isFileNotFound(error)) continue;
        throw error;
      }
    }

    this.pruneDeletedCacheEntries(scope, seen);
    return this.buildReport(sessionFiles, query);
  }

  private pruneDeletedCacheEntries(scope: ToolUsageScope, seen: ReadonlySet<string>): void {
    const prefixes =
      scope === "all"
        ? [resolve(this.agentDirectory, "sessions")]
        : [resolve(this.agentDirectory, "sessions", scope)];

    for (const filePath of this.cache.keys()) {
      if (prefixes.some((prefix) => filePath.startsWith(prefix)) && !seen.has(filePath)) {
        this.cache.delete(filePath);
      }
    }
  }

  private async ingest(filePath: string): Promise<void> {
    const stats = await stat(filePath);
    let cached = this.cache.get(filePath);

    const rewritten =
      cached !== undefined &&
      (stats.size < cached.offset ||
        (stats.size === cached.size && stats.mtimeMs !== cached.mtimeMs));
    if (!cached || rewritten) {
      cached = {
        offset: 0,
        remainder: "",
        hourly: new Map(),
        undated: new Map(),
        mtimeMs: 0,
        size: 0,
      };
    }

    if (stats.size === cached.size && stats.mtimeMs === cached.mtimeMs) {
      this.cache.set(filePath, cached);
      return;
    }

    const length = stats.size - cached.offset;
    const buffer = Buffer.alloc(length);
    const handle = await open(filePath, "r");
    let bytesRead = 0;
    try {
      ({ bytesRead } = await handle.read(buffer, 0, length, cached.offset));
    } finally {
      await handle.close();
    }

    const chunk = cached.remainder + buffer.subarray(0, bytesRead).toString("utf8");
    const lines = chunk.split("\n");
    cached.remainder = lines.pop() ?? "";
    for (const entry of parseSessionEntries(lines.join("\n"))) {
      countToolResult(entry, cached);
    }

    cached.offset += bytesRead;
    cached.mtimeMs = stats.mtimeMs;
    cached.size = cached.offset;
    this.cache.set(filePath, cached);
  }

  private buildReport(sessionFiles: readonly string[], query?: ToolUsageQuery): ToolUsageReport {
    const tzOffsetMs = (query?.tzOffsetMinutes ?? 0) * MINUTE_MS;
    const days = query?.days;
    const todayDate = localDateKey(this.now(), tzOffsetMs);
    const startDate = days === undefined ? undefined : shiftDateKey(todayDate, -(days - 1));

    const tools = new Map<string, ToolCounter>();
    const dailyMap = new Map<string, DailyAccumulator>();

    for (const filePath of sessionFiles) {
      const file = this.cache.get(filePath);
      if (!file) continue;

      for (const [hourBucket, bucketCounters] of file.hourly) {
        const dateKey = localDateKey(hourBucket * HOUR_MS, tzOffsetMs);
        if (startDate !== undefined && (dateKey < startDate || dateKey > todayDate)) {
          continue;
        }

        for (const [name, counter] of bucketCounters) {
          mergeCounter(tools, name, counter);
          addDailyCount(dailyMap, dateKey, name, counter);
        }
      }

      if (startDate === undefined) {
        for (const [name, counter] of file.undated) {
          mergeCounter(tools, name, counter);
        }
      }
    }

    const mcpServers = buildMcpServerStats(tools);
    const toolStats = buildToolStats(tools);
    const daily = buildDailySeries(dailyMap, startDate, todayDate);

    return {
      daily,
      mcpServers,
      sessionCount: sessionFiles.length,
      tools: toolStats,
      totalCalls: toolStats.reduce((sum, tool) => sum + tool.calls, 0),
      totalErrors: toolStats.reduce((sum, tool) => sum + tool.errors, 0),
    };
  }
}

function buildToolStats(tools: ReadonlyMap<string, ToolCounter>): ToolUsageStat[] {
  return [...tools.entries()]
    .map(([name, counter]) => ({
      calls: counter.calls,
      errors: counter.errors,
      lastCalledAt: formatTimestamp(counter.lastCalledAt),
      name,
    }))
    .toSorted((left, right) => right.calls - left.calls || left.name.localeCompare(right.name));
}

function buildMcpServerStats(tools: ReadonlyMap<string, ToolCounter>): McpServerUsageStat[] {
  const mcpServers = new Map<string, McpServerCounter>();
  for (const [name, counter] of tools) {
    const serverName = MCP_TOOL_NAME.exec(name)?.[1];
    if (!serverName) continue;

    const server = mcpServers.get(serverName) ?? {
      calls: 0,
      errors: 0,
      lastCalledAt: undefined,
      toolNames: new Set<string>(),
    };
    server.calls += counter.calls;
    server.errors += counter.errors;
    server.toolNames.add(name);
    server.lastCalledAt = latestTimestamp(server.lastCalledAt, counter.lastCalledAt);
    mcpServers.set(serverName, server);
  }

  return [...mcpServers.entries()]
    .map(([name, counter]) => ({
      calls: counter.calls,
      errors: counter.errors,
      lastCalledAt: formatTimestamp(counter.lastCalledAt),
      name,
      toolCount: counter.toolNames.size,
    }))
    .toSorted((left, right) => right.calls - left.calls || left.name.localeCompare(right.name));
}

function buildDailySeries(
  dailyMap: ReadonlyMap<string, DailyAccumulator>,
  startDate: string | undefined,
  todayDate: string,
): DailyToolUsagePoint[] {
  if (startDate === undefined) {
    const sortedDates = [...dailyMap.keys()].toSorted((left, right) => left.localeCompare(right));
    const firstDate = sortedDates.at(0);
    const lastRecordedDate = sortedDates.at(-1);
    if (!firstDate || !lastRecordedDate) return [];
    const endDate = lastRecordedDate > todayDate ? lastRecordedDate : todayDate;
    return fillDateRange(dailyMap, firstDate, endDate);
  }
  return fillDateRange(dailyMap, startDate, todayDate);
}

function fillDateRange(
  dailyMap: ReadonlyMap<string, DailyAccumulator>,
  startDate: string,
  endDate: string,
): DailyToolUsagePoint[] {
  const points: DailyToolUsagePoint[] = [];
  for (let current = startDate; current <= endDate; current = shiftDateKey(current, 1)) {
    const entry = dailyMap.get(current);
    const tools: Record<string, DailyToolCount> = {};
    if (entry) {
      for (const [name, count] of entry.tools) {
        tools[name] = count;
      }
    }
    points.push({
      calls: entry?.calls ?? 0,
      date: current,
      errors: entry?.errors ?? 0,
      tools,
    });
  }
  return points;
}

function addDailyCount(
  dailyMap: Map<string, DailyAccumulator>,
  dateKey: string,
  toolName: string,
  counter: ToolCounter,
): void {
  const day = dailyMap.get(dateKey) ?? {
    calls: 0,
    errors: 0,
    tools: new Map<string, DailyToolCount>(),
  };
  day.calls += counter.calls;
  day.errors += counter.errors;
  const existing = day.tools.get(toolName) ?? { calls: 0, errors: 0 };
  day.tools.set(toolName, {
    calls: existing.calls + counter.calls,
    errors: existing.errors + counter.errors,
  });
  dailyMap.set(dateKey, day);
}

function countToolResult(entry: FileEntry, cached: CachedSessionFile): void {
  if (entry.type !== "message") return;
  const message = entry.message;
  if (message.role !== "toolResult") return;

  const timestamp = Date.parse(entry.timestamp);
  const at = Number.isNaN(timestamp) ? undefined : timestamp;
  const target = getBucketCounters(cached, at);
  recordCall(target, message.toolName, message.isError, at);

  // Codemode and other tools can invoke further tools without producing model-visible results.
  for (const call of message.nestedCalls?.calls ?? []) {
    recordCall(target, call.name, call.status === "error", at);
  }
}

function getBucketCounters(
  cached: CachedSessionFile,
  timestamp: number | undefined,
): Map<string, ToolCounter> {
  if (timestamp === undefined) return cached.undated;
  const hourBucket = Math.floor(timestamp / HOUR_MS);
  let bucket = cached.hourly.get(hourBucket);
  if (!bucket) {
    bucket = new Map();
    cached.hourly.set(hourBucket, bucket);
  }
  return bucket;
}

function recordCall(
  counters: Map<string, ToolCounter>,
  name: string,
  isError: boolean,
  timestamp: number | undefined,
): void {
  const counter = counters.get(name) ?? {
    calls: 0,
    errors: 0,
    lastCalledAt: undefined,
  };
  counter.calls += 1;
  if (isError) counter.errors += 1;
  counter.lastCalledAt = latestTimestamp(counter.lastCalledAt, timestamp);
  counters.set(name, counter);
}

function mergeCounter(targets: Map<string, ToolCounter>, name: string, counter: ToolCounter): void {
  const target = targets.get(name) ?? {
    calls: 0,
    errors: 0,
    lastCalledAt: undefined,
  };
  target.calls += counter.calls;
  target.errors += counter.errors;
  target.lastCalledAt = latestTimestamp(target.lastCalledAt, counter.lastCalledAt);
  targets.set(name, target);
}

function localDateKey(epochMs: number, tzOffsetMs: number): string {
  return new Date(epochMs + tzOffsetMs).toISOString().slice(0, 10);
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [year = 1970, month = 1, day = 1] = dateKey.split("-").map(Number);
  const shifted = Date.UTC(year, month - 1, day) + deltaDays * DAY_MS;
  return new Date(shifted).toISOString().slice(0, 10);
}

function latestTimestamp(
  current: number | undefined,
  candidate: number | undefined,
): number | undefined {
  if (candidate === undefined) return current;
  return current === undefined || candidate > current ? candidate : current;
}

function formatTimestamp(value: number | undefined): string | null {
  return value === undefined ? null : new Date(value).toISOString();
}
