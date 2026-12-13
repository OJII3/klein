import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";

import { TURN_MARKER_CUSTOM_TYPE } from "@agents/core/agent-turn";
import { SURFACE_TEXT_REWRITE_CUSTOM_TYPE } from "@agents/core/surface-text-rewriter";
import { WORKER_RESULT_TRANSLATION_CUSTOM_TYPE } from "@shared/contracts/worker-result-translation";
import { TURN_CONTEXT_CUSTOM_TYPE } from "@runtime/pi/pi-turn-context";
import { createPiSessionManager } from "@runtime/pi/pi-agent-runtime";
import { PiSessionReader } from "./pi-session-reader";
import { createTempDir } from "../../../../testing/temp-dir";

test("lists worker sessions and ignores standalone session directories", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const workerSession = createPiSessionManager(temp.path, "worker-1", "new", process.cwd(), {
    kind: "worker",
    workerId: "worker-1",
  });
  workerSession.appendMessage({ role: "user", content: "task", timestamp: Date.now() });
  await mkdir(resolve(temp.path, "sessions", "standalone", "user-memory-1"), { recursive: true });

  const reader = new PiSessionReader(temp.path);
  const page = await reader.list();

  assert.equal(page.items.length, 1);
  assert.equal(page.items[0]?.id, workerSession.getSessionId());
  assert.equal(page.items[0]?.agentRole, "worker");
  assert.equal(page.items[0]?.channelKey, "worker-1");
  assert.equal(page.items[0]?.channelId, undefined);
  assert.equal(page.items[0]?.channelName, undefined);

  const detail = await reader.get(workerSession.getSessionId());
  assert.equal(detail?.session.agentRole, "worker");
  assert.deepEqual(
    detail?.items.map((item) => item.summary),
    ["task"],
  );
});

test("lists and reads Pi sessions without exposing image data", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const agentDirectory = temp.path;

  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  sessionManager.appendMessage({
    role: "user",
    content: "hello",
    timestamp: Date.now(),
  });
  sessionManager.appendMessage({
    role: "toolResult",
    toolCallId: "call-1",
    toolName: "read_image",
    isError: false,
    content: [
      { type: "text", text: "hello back" },
      { type: "image", data: "secret-image-data", mimeType: "image/png" },
    ],
    timestamp: Date.now(),
  });
  sessionManager.appendMessage({
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: "opencode-go",
    model: "deepseek-v4.1-flash",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error",
    errorMessage: "403: RegionError",
    timestamp: Date.now(),
  });
  sessionManager.appendCustomEntry(TURN_MARKER_CUSTOM_TYPE, {
    eventId: "event-1",
    phase: "started",
  });
  sessionManager.appendCustomEntry(TURN_CONTEXT_CUSTOM_TYPE, {
    content: "<user-memory>\nsecret preference\n</user-memory>",
  });

  const secondSessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:456",
    "new",
    process.cwd(),
  );
  secondSessionManager.appendMessage({ role: "user", content: "second", timestamp: Date.now() });
  secondSessionManager.appendMessage(createAssistantTextMessage("second response"));

  const reader = new PiSessionReader(agentDirectory);
  const sessions = await reader.list();
  assert.equal(sessions.items.length, 2);
  assert.deepEqual(
    sessions.items.map((item) => item.id),
    [secondSessionManager.getSessionId(), sessionManager.getSessionId()],
  );
  const sessionSummary = sessions.items.find((item) => item.id === sessionManager.getSessionId());
  assert.equal(sessionSummary?.agentRole, "conversation");
  assert.equal(sessionSummary?.channelKey, "discord-channel:123");
  assert.equal(sessionSummary?.channelId, "123");
  assert.equal(sessionSummary?.channelName, undefined);
  assert.equal(sessionSummary?.messageCount, 3);
  assert.equal(sessionSummary?.firstMessage, "hello");

  const namedReader = new PiSessionReader(agentDirectory, {
    read: async () => new Map([["123", "general"]]),
  });
  const namedSessions = await namedReader.list();
  assert.equal(
    namedSessions.items.find((item) => item.id === sessionManager.getSessionId())?.channelName,
    "general",
  );

  const firstSessionPage = await reader.list({ limit: 1 });
  assert.equal(firstSessionPage.items.length, 1);
  assert.equal(firstSessionPage.items[0]?.id, secondSessionManager.getSessionId());
  assert.ok(firstSessionPage.nextCursor);
  const secondSessionPage = await reader.list({
    cursor: firstSessionPage.nextCursor ?? "",
    limit: 1,
  });
  assert.equal(secondSessionPage.items.length, 1);
  assert.equal(secondSessionPage.items[0]?.id, sessionManager.getSessionId());
  assert.equal(secondSessionPage.nextCursor, null);

  const detail = await reader.get(sessionManager.getSessionId());
  assert.ok(detail);
  assert.equal(detail.session.channelKey, "discord-channel:123");
  assert.equal(detail.items.length, 3);
  assert.equal(
    detail.items.some((item) => item.summary === TURN_MARKER_CUSTOM_TYPE),
    false,
  );
  assert.equal(
    detail.items.some((item) => item.summary === TURN_CONTEXT_CUSTOM_TYPE),
    false,
  );
  assert.equal(
    detail.items.some((item) => JSON.stringify(item.content ?? "").includes("secret preference")),
    false,
  );
  assert.equal(detail.items[0]?.role, "user");
  assert.equal(detail.items[0]?.summary, "hello");
  assert.deepEqual(detail.items[1]?.content, [
    { type: "text", text: "hello back" },
    { type: "image", mimeType: "image/png", omitted: true },
  ]);
  assert.equal(detail.items[2]?.summary, "Error: 403: RegionError");
  assert.equal(detail.items[2]?.errorMessage, "403: RegionError");
  assert.deepEqual(detail.items[2]?.content, []);
  assert.equal(detail.nextCursor, null);

  const firstPage = await reader.get(sessionManager.getSessionId(), { limit: 2 });
  assert.ok(firstPage?.nextCursor);
  assert.deepEqual(
    firstPage?.items.map((item) => item.summary),
    ["hello back", "Error: 403: RegionError"],
  );

  const secondPage = await reader.get(sessionManager.getSessionId(), {
    cursor: firstPage?.nextCursor ?? "",
    limit: 2,
  });
  assert.deepEqual(
    secondPage?.items.map((item) => item.summary),
    ["hello"],
  );
  assert.equal(secondPage?.nextCursor, null);

  await assert.rejects(
    () => reader.get(sessionManager.getSessionId(), { cursor: "bad" }),
    /Invalid session cursor/,
  );
  await assert.rejects(() => reader.list({ cursor: "bad" }), /Invalid session list cursor/);
});

test("returns no Pi sessions when the session directory is absent", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const agentDirectory = temp.path;

  const reader = new PiSessionReader(agentDirectory);
  assert.deepEqual(await reader.list(), { items: [], nextCursor: null });
  assert.equal(await reader.get("missing"), undefined);
});

test("reads usage and context edits without exposing replacement image data", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const agentDirectory = temp.path;

  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  const targetId = sessionManager.appendMessage({
    role: "user",
    content: "hello",
    timestamp: Date.now(),
  });
  sessionManager.appendMessage(createAssistantTextMessage("hello back"));
  const usage = {
    input: 10,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 10,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  sessionManager.appendUsage("cache_warm", "opencode-go", "kimi-k3", usage, "Warm cache");
  sessionManager.appendContextEdit(targetId, {
    content: [{ type: "image", data: "secret-image-data", mimeType: "image/png" }],
  });
  sessionManager.appendContextEdit(targetId, null);

  const detail = await new PiSessionReader(agentDirectory).get(sessionManager.getSessionId());
  assert.ok(detail);
  assert.equal(detail.items[2]?.kind, "usage");
  assert.equal(detail.items[2]?.summary, "Warm cache");
  assert.deepEqual(detail.items[2]?.content, {
    kind: "cache_warm",
    provider: "opencode-go",
    model: "kimi-k3",
    usage,
    note: "Warm cache",
  });
  assert.equal(detail.items[3]?.kind, "context_edit");
  assert.deepEqual(detail.items[3]?.content, {
    targetId,
    replacement: { content: [{ type: "image", mimeType: "image/png", omitted: true }] },
  });
  assert.deepEqual(detail.items[4]?.content, { targetId, replacement: null });
});

test("exposes worker result translations to the viewer", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const agentDirectory = temp.path;

  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  const translation = {
    workerId: "worker-1",
    originalText: "Checked the workspace and found the configuration file.",
    translatedText: "ワークスペースを確認し、設定ファイルを見つけました。",
    model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
  };
  sessionManager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
  sessionManager.appendCustomEntry(WORKER_RESULT_TRANSLATION_CUSTOM_TYPE, translation);

  const detail = await new PiSessionReader(agentDirectory).get(sessionManager.getSessionId());
  assert.ok(detail);
  const translationEvent = detail.items.find((item) => item.workerResultTranslation);
  assert.equal(translationEvent?.kind, "custom");
  assert.deepEqual(translationEvent?.workerResultTranslation, translation);
});

test("exposes initiative result translations with their source", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const agentDirectory = temp.path;

  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  const translation = {
    workerId: "initiative:goal-1",
    originalText: "Checked the workspace and found the configuration file.",
    translatedText: "ワークスペースを確認し、設定ファイルを見つけました。",
    model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
    source: "initiative" as const,
  };
  sessionManager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
  sessionManager.appendCustomEntry(WORKER_RESULT_TRANSLATION_CUSTOM_TYPE, translation);

  const detail = await new PiSessionReader(agentDirectory).get(sessionManager.getSessionId());
  assert.ok(detail);
  const translationEvent = detail.items.find((item) => item.workerResultTranslation);
  assert.equal(translationEvent?.kind, "custom");
  assert.deepEqual(translationEvent?.workerResultTranslation, translation);
});

test("exposes surface text rewrites to the viewer", async () => {
  await using temp = await createTempDir("klein-pi-reader-");
  const agentDirectory = temp.path;

  const sessionManager = createPiSessionManager(
    agentDirectory,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  const rewrite = {
    version: 1,
    mode: "before-send",
    policyVersion: "plamo-rewrite-v1",
    toolCallId: "call-1",
    toolName: "discord_send",
    model: { provider: "local-plamo-rewrite", modelId: "plamo-3-rewrite-0.8b" },
    originalTexts: ["hello there", "second message"],
    rewrittenTexts: ["Hi there!", "Second message\nwith a line break"],
    usage: {
      input: 12,
      output: 8,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 20,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  sessionManager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
  sessionManager.appendCustomEntry(SURFACE_TEXT_REWRITE_CUSTOM_TYPE, rewrite);

  const detail = await new PiSessionReader(agentDirectory).get(sessionManager.getSessionId());
  assert.ok(detail);
  const rewriteEvent = detail.items.find((item) => item.surfaceTextRewrite);
  assert.equal(rewriteEvent?.kind, "custom");
  assert.deepEqual(rewriteEvent?.surfaceTextRewrite, {
    toolName: "discord_send",
    model: { provider: "local-plamo-rewrite", modelId: "plamo-3-rewrite-0.8b" },
    originalTexts: ["hello there", "second message"],
    rewrittenTexts: ["Hi there!", "Second message\nwith a line break"],
  });
});

function createAssistantTextMessage(text: string): AssistantMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    api: "openai-completions",
    provider: "opencode-go",
    model: "kimi-k3",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp: Date.now(),
  };
}
