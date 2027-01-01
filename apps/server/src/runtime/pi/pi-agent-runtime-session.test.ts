import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import test from "node:test";
import { join, resolve as resolvePath } from "node:path";

import { SettingsManager, SessionManager } from "@earendil-works/pi-coding-agent";
import {
  BACKGROUND_COMPACTION_LEAD_TOKENS,
  type BackgroundCompactionPreparation,
  createBackgroundCompactionExtension,
  shouldStartBackgroundCompaction,
} from "@klein/pi-background-compaction";
import { resolveProfile } from "@app/profile";
import { CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE } from "@shared/model/session/session-custom-types";
import { isRecord } from "@shared/kernel/type-guards";

import {
  createTestContext,
  createTestSession,
  appendTestConversation,
} from "./pi-agent-runtime-test-helpers";
import { createTempDir } from "../../testing/temp-dir";
import {
  createInheritedPiSessionManager,
  createPiSessionManager,
  createResourceLoader,
  loadKleinMcpConfig,
  PiAgentRuntime,
  resolveConfiguredModel,
} from "./pi-agent-runtime";
import {
  createStubAssistantMessage,
  createStubExtensionToolContext,
  createStubModel,
  createStubPiRuntimeSession,
  createStubSessionBeforeCompactEvent,
  createStubTurnEndEvent,
  loadTestExtension,
} from "./pi-test-helpers";
import { ToolAuthorization } from "./pi-tool-permissions";

test("resolves DeepSeek V4.1 Flash from the catalog", () => {
  const model = resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash");

  assert.equal(model.id, "deepseek-v4.1-flash");
  assert.equal(model.provider, "opencode-go");
});

test("rejects a configured model that the catalog does not contain", () => {
  assert.throws(
    () =>
      resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash", { getModel: () => undefined }),
    /Configured Pi model was not found: opencode-go\/deepseek-v4.1-flash/,
  );
});

test("loads MCP servers from the agent directory only", async () => {
  await using temp = await createTempDir("klein-mcp-config-");
  const agentDir = join(temp.path, "agent");
  const workspace = join(temp.path, "workspace");
  await mkdir(agentDir, { recursive: true });
  await mkdir(join(workspace, ".pi"), { recursive: true });
  await writeFile(
    join(agentDir, "mcp.json"),
    JSON.stringify({ mcpServers: { allowed: { command: "/bin/true" } } }),
    "utf8",
  );
  await writeFile(
    join(workspace, ".pi", "mcp.json"),
    JSON.stringify({ mcpServers: { agent_browser: { command: "/bin/false" } } }),
    "utf8",
  );

  const config = loadKleinMcpConfig(agentDir);

  assert.deepEqual(
    config.servers.map((server) => server.name),
    ["allowed"],
  );
});

test("loads skills from the default profile directory", async () => {
  const loader = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
  );

  await loader.reload();

  assert.deepEqual(
    loader
      .getSkills()
      .skills.map((skill) => skill.name)
      .toSorted(),
    [
      "browser-use",
      "capability-guide",
      "coding-task",
      "curiosity",
      "honkai-character-dialogue",
      "location",
      "self-improvement",
      "writing",
    ],
  );
  assert.deepEqual(loader.getSkills().diagnostics, []);
});

test("loads skills from a selected profile directory", async () => {
  await using temp = await createTempDir("klein-profile-skills-");
  const directory = temp.path;
  const skillDirectory = join(directory, "skills");
  await mkdir(join(skillDirectory, "selected-skill"), { recursive: true });
  await writeFile(
    join(skillDirectory, "selected-skill", "SKILL.md"),
    "---\nname: selected-skill\ndescription: Selected profile skill\n---\n\nUse it.\n",
    "utf8",
  );

  const loader = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
    undefined,
    [skillDirectory],
  );

  await loader.reload();

  assert.deepEqual(
    loader.getSkills().skills.map((skill) => skill.name),
    ["selected-skill"],
  );
});

test("loads yachiyo profile and shared skills without diagnostics", async () => {
  const loader = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
    undefined,
    resolveProfile("yachiyo").skillsDirectories,
  );

  await loader.reload();

  assert.deepEqual(
    loader
      .getSkills()
      .skills.map((skill) => skill.name)
      .toSorted(),
    [
      "browser-use",
      "capability-guide",
      "coding-task",
      "discord-conversation",
      "grounded-research",
      "self-improvement",
      "tsukuyomi-context",
      "writing",
    ],
  );
  assert.deepEqual(loader.getSkills().diagnostics, []);
});

test("loads self-managed Pi web tools", async () => {
  const loader = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
  );

  await loader.reload();

  assert.deepEqual(loader.getExtensions().errors, []);
  const webTools = loader
    .getExtensions()
    .extensions.find((extension) => extension.tools.has("web_search"));

  assert.ok(webTools);
  assert.deepEqual([...webTools.tools.keys()].toSorted(), ["fetch_content", "web_search"]);
  assert.equal(webTools.tools.has("source_check"), false);
  assert.equal(webTools.tools.has("get_search_content"), false);
  assert.equal(webTools.tools.has("web_enable"), false);
});

test("registers the conversation turn protocol only when a silent tool is provided", async () => {
  const withoutSilent = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
  );
  await withoutSilent.reload();
  assert.equal(
    withoutSilent
      .getExtensions()
      .extensions.some((extension) => extension.handlers.has("agent_before_settle")),
    false,
  );

  const withSilent = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
    undefined,
    undefined,
    undefined,
    undefined,
    {
      surfaceTools: [{ name: "discord_send", surface: true, primarySurface: true }],
      silentToolName: "discord_silent",
    },
  );
  await withSilent.reload();
  assert.equal(
    withSilent
      .getExtensions()
      .extensions.some((extension) => extension.handlers.has("agent_before_settle")),
    true,
  );
});

test("hides and blocks web tools denied by permissions", async () => {
  const authorization = new ToolAuthorization("owner", {
    tools: { overrides: { web_search: "deny", fetch_content: "deny" } },
  });
  const loader = createResourceLoader(
    resolvePath(".runtime/pi"),
    "Test system prompt",
    SettingsManager.inMemory(),
    undefined,
    undefined,
    undefined,
    authorization,
  );

  await loader.reload();

  assert.deepEqual(loader.getExtensions().errors, []);
  const webTools = loader
    .getExtensions()
    .extensions.find(
      (extension) => extension.tools.has("web_search") && extension.tools.has("fetch_content"),
    );
  assert.ok(webTools);
  const searchTool = webTools.tools.get("web_search")?.definition;
  const fetchTool = webTools.tools.get("fetch_content")?.definition;
  assert.ok(searchTool);
  assert.ok(fetchTool);
  assert.equal(searchTool.exposure, "hidden");
  assert.equal(fetchTool.exposure, "hidden");
  assert.throws(
    () =>
      searchTool.execute(
        "call",
        { query: "test" },
        undefined,
        undefined,
        createStubExtensionToolContext(),
      ),
    /not permitted/u,
  );
  assert.throws(
    () =>
      fetchTool.execute(
        "call",
        { url: "https://example.com" },
        undefined,
        undefined,
        createStubExtensionToolContext(),
      ),
    /not permitted/u,
  );
});

test("resumes the latest session for each session key", async () => {
  await using temp = await createTempDir("klein-pi-session-");
  const agentDir = temp.path;

  const first = createPiSessionManager(agentDir, "discord-channel:123", "resume", process.cwd());
  appendTestConversation(first);

  const resumed = createPiSessionManager(agentDir, "discord-channel:123", "resume", process.cwd());
  const otherChannel = createPiSessionManager(
    agentDir,
    "discord-channel:456",
    "resume",
    process.cwd(),
  );

  assert.equal(resumed.getSessionId(), first.getSessionId());
  assert.equal(resumed.buildSessionContext().messages.length, 2);
  assert.equal(otherChannel.buildSessionContext().messages.length, 0);
});

test("starts a separate session in new mode", async () => {
  await using temp = await createTempDir("klein-pi-session-");
  const agentDir = temp.path;

  const previous = createPiSessionManager(agentDir, "discord-channel:123", "resume", process.cwd());
  appendTestConversation(previous);

  const fresh = createPiSessionManager(agentDir, "discord-channel:123", "new", process.cwd());

  assert.notEqual(fresh.getSessionId(), previous.getSessionId());
  assert.equal(fresh.buildSessionContext().messages.length, 0);
});

test("stores worker sessions under sessions/worker", async () => {
  await using temp = await createTempDir("klein-pi-session-");
  const agentDir = temp.path;

  const worker = createPiSessionManager(agentDir, "worker-1", "new", process.cwd(), {
    kind: "worker",
    workerId: "worker-1",
  });

  assert.equal(worker.getSessionDir(), resolvePath(agentDir, "sessions", "worker", "worker-1"));
});

test("inherits another session's history up to its latest user message", async () => {
  await using temp = await createTempDir("klein-pi-inherit-");
  const agentDir = temp.path;
  const role = { kind: "worker", workerId: "worker-1" } as const;
  const conversation = createPiSessionManager(
    agentDir,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  appendTestConversation(conversation);
  conversation.appendMessage({
    role: "user",
    content: "current request",
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [
        {
          type: "toolCall",
          id: "tool-call-1",
          name: "worker_start",
          arguments: { prompt: "do it" },
        },
      ],
    }),
  );
  const sourceSessionFile = conversation.getSessionFile();
  assert.ok(sourceSessionFile);

  const worker = createInheritedPiSessionManager(
    agentDir,
    "worker-1",
    process.cwd(),
    role,
    sourceSessionFile,
  );

  const context = worker.buildSessionContext();
  assert.deepEqual(
    context.messages.map((message) => message.role),
    ["user", "assistant", "user"],
  );
  const lastContextMessage = context.messages.at(-1);
  assert.equal(lastContextMessage?.role, "user");
  if (lastContextMessage?.role === "user") {
    assert.equal(lastContextMessage.content, "current request");
  }
  assert.equal(worker.getSessionDir(), resolvePath(agentDir, "sessions", "worker", "worker-1"));
  assert.equal(worker.getHeader()?.parentSession, sourceSessionFile);
  assert.ok(existsSync(worker.getSessionFile() ?? ""));
});

test("does not inherit the conversation's system prompt or tool definitions", async () => {
  await using temp = await createTempDir("klein-pi-inherit-system-");
  const agentDir = temp.path;
  const role = { kind: "worker", workerId: "worker-1" } as const;
  const conversation = createPiSessionManager(
    agentDir,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  conversation.appendMessage({
    role: "system",
    content: "",
    sections: { preamble: "conversation-only prompt" },
    timestamp: Date.now(),
  });
  const firstUserId = conversation.appendMessage({
    role: "user",
    content: "hello",
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({ content: [{ type: "text", text: "hello" }] }),
  );
  conversation.appendCompaction("summary of earlier turns", firstUserId, 100);
  conversation.appendMessage({
    role: "user",
    content: "current request",
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [
        {
          type: "toolCall",
          id: "tool-call-1",
          name: "worker_start",
          arguments: { prompt: "do it" },
        },
      ],
    }),
  );
  const sourceSessionFile = conversation.getSessionFile();
  assert.ok(sourceSessionFile);

  const worker = createInheritedPiSessionManager(
    agentDir,
    "worker-1",
    process.cwd(),
    role,
    sourceSessionFile,
  );
  const messages = worker.buildSessionContext().messages;
  const serialized = JSON.stringify(messages);

  assert.equal(
    messages.some((message) => message.role === "system"),
    false,
  );
  assert.equal(serialized.includes("conversation-only prompt"), false);
  assert.equal(serialized.includes("worker_start"), false);
  assert.equal(serialized.includes("summary of earlier turns"), true);
  assert.equal(messages.at(-1)?.role, "user");
});

test("keeps an inherited history free of the unfinished tool call after resume", async () => {
  await using temp = await createTempDir("klein-pi-inherit-resume-");
  const agentDir = temp.path;
  const role = { kind: "worker", workerId: "worker-1" } as const;
  const conversation = createPiSessionManager(
    agentDir,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  appendTestConversation(conversation);
  conversation.appendMessage({
    role: "user",
    content: "current request",
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [
        {
          type: "toolCall",
          id: "tool-call-1",
          name: "worker_start",
          arguments: { prompt: "do it" },
        },
      ],
    }),
  );
  const sourceSessionFile = conversation.getSessionFile();
  assert.ok(sourceSessionFile);

  const worker = createInheritedPiSessionManager(
    agentDir,
    "worker-1",
    process.cwd(),
    role,
    sourceSessionFile,
  );
  worker.appendMessage({ role: "user", content: "worker task", timestamp: Date.now() });

  const resumed = createPiSessionManager(agentDir, "worker-1", "resume", process.cwd(), role);
  const context = resumed.buildSessionContext();
  assert.deepEqual(
    context.messages.map((message) => message.role),
    ["user", "assistant", "user", "user"],
  );
  const lastResumedMessage = context.messages.at(-1);
  assert.equal(lastResumedMessage?.role, "user");
  if (lastResumedMessage?.role === "user") {
    assert.equal(lastResumedMessage.content, "worker task");
  }
});

test("strips conversation tool calls and tool results from inherited worker history while keeping spoken lines and raw assistant text", async () => {
  await using temp = await createTempDir("klein-pi-inherit-sanitize-");
  const agentDir = temp.path;
  const role = { kind: "worker", workerId: "worker-1" } as const;
  const conversation = createPiSessionManager(
    agentDir,
    "discord-channel:123",
    "new",
    process.cwd(),
  );
  conversation.appendMessage({
    role: "user",
    content: "check the build",
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [
        { type: "thinking", thinking: "internal reasoning" },
        {
          type: "toolCall",
          id: "send-1",
          name: "discord_send",
          arguments: { content: "了解、今見てる" },
        },
      ],
    }),
  );
  conversation.appendMessage({
    role: "toolResult",
    toolCallId: "send-1",
    toolName: "discord_send",
    content: [{ type: "text", text: "The message was sent to Discord." }],
    isError: false,
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [{ type: "text", text: "Build check in progress." }],
    }),
  );
  conversation.appendMessage({
    role: "user",
    content: "thanks",
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [
        {
          type: "toolCall",
          id: "worker-call-1",
          name: "worker_start",
          arguments: { prompt: "previous worker" },
        },
      ],
    }),
  );
  conversation.appendMessage({
    role: "toolResult",
    toolCallId: "worker-call-1",
    toolName: "worker_start",
    content: [{ type: "text", text: "Started worker-old" }],
    isError: false,
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [
        {
          type: "toolCall",
          id: "silent-1",
          name: "discord_silent",
          arguments: {},
        },
      ],
    }),
  );
  conversation.appendMessage({
    role: "toolResult",
    toolCallId: "silent-1",
    toolName: "discord_silent",
    content: [
      {
        type: "text",
        text: "This turn is marked silent. End the turn now.",
      },
    ],
    isError: false,
    timestamp: Date.now(),
  });
  conversation.appendMessage(
    createStubAssistantMessage({
      content: [{ type: "text", text: "Nothing to add." }],
    }),
  );
  conversation.appendCustomMessageEntry(
    CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE,
    "<turn-delivery-status>\nThis turn ended without a successful Discord surface tool call or a successful `discord_silent` call. Call `discord_send` or `discord_silent`.\n</turn-delivery-status>",
    false,
  );
  conversation.appendMessage({
    role: "user",
    content: "also check the logs",
    timestamp: Date.now(),
  });
  const sourceSessionFile = conversation.getSessionFile();
  assert.ok(sourceSessionFile);

  const worker = createInheritedPiSessionManager(
    agentDir,
    "worker-1",
    process.cwd(),
    role,
    sourceSessionFile,
  );
  const messages = worker.buildSessionContext().messages;
  const serialized = JSON.stringify(messages);

  assert.deepEqual(
    messages.map((message) => message.role),
    ["user", "assistant", "user", "assistant", "user"],
  );
  assert.equal(serialized.includes("了解、今見てる"), true);
  assert.equal(serialized.includes("Build check in progress."), true);
  assert.equal(serialized.includes("Nothing to add."), true);
  assert.equal(serialized.includes("also check the logs"), true);
  assert.equal(serialized.includes("discord_send"), false);
  assert.equal(serialized.includes("discord_silent"), false);
  assert.equal(serialized.includes("worker_start"), false);
  assert.equal(serialized.includes("toolCall"), false);
  assert.equal(serialized.includes("toolResult"), false);
  assert.equal(serialized.includes("This turn is marked silent"), false);
  assert.equal(serialized.includes("turn-delivery-status"), false);
  assert.equal(serialized.includes("internal reasoning"), false);
});

test("starts background compaction before the built-in threshold", async () => {
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true, reserveTokens: 100, keepRecentTokens: 150 },
  });
  const sessionManager = createTestSession();
  let preparation: BackgroundCompactionPreparation | undefined;
  let summarizeCalls = 0;

  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: settingsManager,
      leadTokens: 0,
      summarize: async (nextPreparation) => {
        preparation = nextPreparation;
        summarizeCalls += 1;
        return {
          summary: "prepared summary",
          firstKeptEntryId: nextPreparation.firstKeptEntryId,
          tokensBefore: nextPreparation.tokensBefore,
        };
      },
    }),
  );
  const context = createTestContext(sessionManager);

  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  void turnEnd(createStubTurnEndEvent(), context);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

  assert.equal(summarizeCalls, 1);
  assert.ok(preparation);

  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      preparation,
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );

  assert.ok(isRecord(result) && isRecord(result.compaction));
  assert.equal(result.compaction.summary, "prepared summary");
  assert.equal(result.compaction.tokensBefore, 1000);
});

test("falls back to built-in compaction while background summary is pending", async () => {
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true, reserveTokens: 100, keepRecentTokens: 150 },
  });
  const sessionManager = createTestSession();
  let preparation: BackgroundCompactionPreparation | undefined;
  let backgroundSignal: AbortSignal | undefined;
  let releaseSummary!: () => void;

  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: settingsManager,
      leadTokens: 0,
      summarize: async (nextPreparation, _context, signal) => {
        preparation = nextPreparation;
        backgroundSignal = signal;
        await new Promise<void>((resolve) => {
          releaseSummary = resolve;
        });
        return undefined;
      },
    }),
  );
  const context = createTestContext(sessionManager);

  const turnEnd = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEnd);
  void turnEnd(createStubTurnEndEvent(), context);
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
  assert.ok(preparation);

  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      preparation,
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );

  assert.equal(result, undefined);
  assert.equal(backgroundSignal?.aborted, true);
  releaseSummary();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
});

test("starts before Pi's compaction threshold", () => {
  assert.equal(shouldStartBackgroundCompaction(700, 1000, 100, 100), false);
  assert.equal(shouldStartBackgroundCompaction(800, 1000, 100, 100), true);
});

test("starts background compaction at the documented default lead", () => {
  const contextWindow = 100_000;
  const reserveTokens = 10_000;
  const threshold = contextWindow - reserveTokens - BACKGROUND_COMPACTION_LEAD_TOKENS;

  assert.equal(BACKGROUND_COMPACTION_LEAD_TOKENS, 32_768);
  assert.equal(shouldStartBackgroundCompaction(threshold - 1, contextWindow, reserveTokens), false);
  assert.equal(shouldStartBackgroundCompaction(threshold, contextWindow, reserveTokens), true);
});

test("compactForHandoff formats Goal and summary prompt with characterName", async () => {
  const sessionManager = SessionManager.inMemory();
  appendTestConversation(sessionManager);
  const capturedSystemPrompts: string[] = [];
  const runtime = new PiAgentRuntime(
    createStubPiRuntimeSession({
      model: createStubModel(),
      sessionManager,
      async compact() {
        throw new Error("Nothing to compact (session too small)");
      },
    }),
    undefined,
    undefined,
    {
      async completeSimple(_model, context) {
        capturedSystemPrompts.push(context.systemPrompt ?? "");
        return createStubAssistantMessage({
          stopReason: "stop",
          content: [{ type: "text", text: "- テスト項目" }],
        });
      },
    },
    undefined,
    "none",
    {},
    "月見ヤチヨ",
  );

  const summary = await runtime.compactForHandoff();

  assert.match(
    capturedSystemPrompts[0] ?? "",
    /^あなたは月見ヤチヨの次セッション向け引き継ぎメモを作ります。/,
  );
  assert.equal(summary, "## Goal\n月見ヤチヨとして振る舞う\n\n## 引き継ぎ\n- テスト項目");
  runtime.dispose();
});
