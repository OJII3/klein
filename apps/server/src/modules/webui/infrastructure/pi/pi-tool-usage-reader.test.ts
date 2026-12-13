import assert from "node:assert/strict";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import test from "node:test";
import { join } from "node:path";

import { createPiSessionManager } from "@runtime/pi/pi-agent-runtime";
import { PiToolUsageReader } from "./pi-tool-usage-reader";
import { createTempDir } from "../../../../testing/temp-dir";

test("aggregates tool calls and MCP servers from Pi sessions", async () => {
  await using temp = await createTempDir("klein-tool-usage-");
  const agentDirectory = temp.path;

  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  appendUserMessage(sessionManager);
  appendToolResult(sessionManager, "discord_send", false);
  appendToolResult(sessionManager, "discord_send", false);
  appendToolResult(sessionManager, "mcp__docs__read_note", true);
  appendNestedToolResult(sessionManager, "codemode", [
    { id: "nested-1", name: "mcp__docs__read_note", status: "ok" },
  ]);

  const secondSessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:456",
    "new",
    process.cwd(),
  );
  appendUserMessage(secondSessionManager);
  appendToolResult(secondSessionManager, "mcp__docs__search", false);

  const reader = new PiToolUsageReader(agentDirectory);
  const first = await reader.read();

  assert.equal(first.sessionCount, 2);
  assert.equal(first.totalCalls, 6);
  assert.equal(first.totalErrors, 1);
  assert.deepEqual(
    first.tools.map((tool) => [tool.name, tool.calls, tool.errors]),
    [
      ["discord_send", 2, 0],
      ["mcp__docs__read_note", 2, 1],
      ["codemode", 1, 0],
      ["mcp__docs__search", 1, 0],
    ],
  );
  assert.deepEqual(
    first.mcpServers.map((server) => [server.name, server.calls, server.errors, server.toolCount]),
    [["docs", 3, 1, 2]],
  );

  appendToolResult(sessionManager, "mcp__docs__read_note", false);
  const second = await reader.read();

  assert.equal(second.totalCalls, 7);
  assert.equal(second.totalErrors, 1);
  const readNote = second.tools.find((tool) => tool.name === "mcp__docs__read_note");
  assert.equal(readNote?.calls, 3);
  assert.equal(readNote?.errors, 1);
  assert.equal(second.mcpServers[0]?.calls, 4);
});

test("reads appends split across partial lines without duplicating them", async () => {
  await using temp = await createTempDir("klein-tool-usage-partial-");
  const agentDirectory = temp.path;

  const sessionDirectory = join(
    agentDirectory,
    "sessions",
    "conversation",
    encodeURIComponent("discord-channel:1"),
  );
  await mkdir(sessionDirectory, { recursive: true });
  const sessionFile = join(sessionDirectory, "session.jsonl");
  const first = toolResultLine("first_tool");
  const second = toolResultLine("second_tool");

  await writeFile(sessionFile, first);
  const reader = new PiToolUsageReader(agentDirectory);
  assert.equal((await reader.read()).totalCalls, 0);

  await appendFile(sessionFile, `\n${second}\n`);
  const report = await reader.read();
  assert.equal(report.totalCalls, 2);
  assert.deepEqual(
    report.tools.map((tool) => [tool.name, tool.calls]),
    [
      ["first_tool", 1],
      ["second_tool", 1],
    ],
  );
});

test("returns an empty report when there are no sessions", async () => {
  await using temp = await createTempDir("klein-tool-usage-empty-");
  const agentDirectory = temp.path;

  const report = await new PiToolUsageReader(agentDirectory).read();
  assert.deepEqual(report, {
    daily: [],
    mcpServers: [],
    sessionCount: 0,
    tools: [],
    totalCalls: 0,
    totalErrors: 0,
  });
});

test("aggregates daily trends with timezone offsets, gap filling, days, and scope filters", async () => {
  await using temp = await createTempDir("klein-tool-usage-daily-");
  const agentDirectory = temp.path;

  const conversationDir = join(
    agentDirectory,
    "sessions",
    "conversation",
    encodeURIComponent("discord-channel:1"),
  );
  const workerDir = join(agentDirectory, "sessions", "worker", encodeURIComponent("worker-1"));
  await mkdir(conversationDir, { recursive: true });
  await mkdir(workerDir, { recursive: true });

  await writeFile(
    join(conversationDir, "session.jsonl"),
    [
      toolResultLine("discord_send", "2026-11-28T14:30:00.000Z", false),
      toolResultLine("codemode", "2026-11-28T15:30:00.000Z", true),
      toolResultLine("discord_send", "2026-12-01T02:00:00.000Z", false),
    ].join("\n") + "\n",
  );
  await writeFile(
    join(workerDir, "worker.jsonl"),
    toolResultLine("bash", "2026-12-01T03:00:00.000Z", false) + "\n",
  );

  const nowMs = Date.parse("2026-12-01T12:00:00.000Z");
  const reader = new PiToolUsageReader(agentDirectory, () => nowMs);

  const jstReport = await reader.read({ tzOffsetMinutes: 540, scope: "conversation" });
  assert.equal(jstReport.totalCalls, 3);
  assert.equal(jstReport.totalErrors, 1);
  assert.deepEqual(
    jstReport.daily.map((point) => [point.date, point.calls, point.errors, point.tools]),
    [
      ["2026-11-28", 1, 0, { discord_send: { calls: 1, errors: 0 } }],
      ["2026-11-29", 1, 1, { codemode: { calls: 1, errors: 1 } }],
      ["2026-11-30", 0, 0, {}],
      ["2026-12-01", 1, 0, { discord_send: { calls: 1, errors: 0 } }],
    ],
  );

  const recentAll = await reader.read({ days: 2, tzOffsetMinutes: 540, scope: "all" });
  assert.equal(recentAll.sessionCount, 2);
  assert.equal(recentAll.totalCalls, 2);
  assert.deepEqual(
    recentAll.daily.map((point) => [point.date, point.calls, point.tools]),
    [
      ["2026-11-30", 0, {}],
      ["2026-12-01", 2, { bash: { calls: 1, errors: 0 }, discord_send: { calls: 1, errors: 0 } }],
    ],
  );

  const workerOnly = await reader.read({ scope: "worker", tzOffsetMinutes: 540 });
  assert.equal(workerOnly.sessionCount, 1);
  assert.equal(workerOnly.totalCalls, 1);
  assert.equal(workerOnly.tools[0]?.name, "bash");
});

function toolResultLine(
  toolName: string,
  timestamp = new Date().toISOString(),
  isError = false,
): string {
  return JSON.stringify({
    id: `entry-${toolName}-${timestamp}`,
    message: {
      content: [],
      isError,
      role: "toolResult",
      timestamp: Date.parse(timestamp),
      toolCallId: `call-${toolName}`,
      toolName,
    },
    parentId: null,
    timestamp,
    type: "message",
  });
}

function appendUserMessage(sessionManager: ReturnType<typeof createPiSessionManager>): void {
  sessionManager.appendMessage({ content: "hello", role: "user", timestamp: Date.now() });
}

function appendToolResult(
  sessionManager: ReturnType<typeof createPiSessionManager>,
  toolName: string,
  isError: boolean,
): void {
  sessionManager.appendMessage({
    content: [],
    isError,
    role: "toolResult",
    timestamp: Date.now(),
    toolCallId: "call-1",
    toolName,
  });
}

function appendNestedToolResult(
  sessionManager: ReturnType<typeof createPiSessionManager>,
  toolName: string,
  calls: { id: string; name: string; status: "ok" | "error" | "unfinished" }[],
): void {
  sessionManager.appendMessage({
    content: [],
    isError: false,
    nestedCalls: { calls, complete: true },
    role: "toolResult",
    timestamp: Date.now(),
    toolCallId: "call-2",
    toolName,
  });
}
