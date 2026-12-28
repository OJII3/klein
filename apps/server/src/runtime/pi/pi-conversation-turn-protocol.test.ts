import assert from "node:assert/strict";
import test from "node:test";

import pino from "pino";

import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  InMemoryCredentialStore,
  type FauxProviderHandle,
  type TranscriptContext,
} from "@earendil-works/pi-ai";

import type { AgentTool } from "@agents/core/agent-tool";
import { createDiscordSilentTool } from "@agents/discord/tools/discord-silent";
import { CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE } from "@shared/model/session/session-custom-types";
import { isRecord } from "@shared/kernel/type-guards";
import { createTempDir } from "../../testing/temp-dir";
import { createPiAgentFactory } from "./pi-agent-runtime";
import { assistantTexts, makeSurfaceTool } from "./pi-agent-runtime-test-helpers";
import { createConversationTurnProtocolExtension } from "./pi-conversation-turn-protocol";
import {
  createStubAgentBeforeSettleEvent,
  createStubExtensionContext,
  loadTestExtension,
} from "./pi-test-helpers";
import type { PiTool } from "./pi-tool";

const SILENT_TOOL = "discord_silent";
const SURFACE_TOOLS: readonly AgentTool[] = [
  { name: "discord_send", surface: true, primarySurface: true },
  { name: "discord_ask", surface: true },
];

function toolResultEvent(toolName: string, isError = false, parentToolCallId?: string) {
  return {
    type: "tool_result",
    toolName,
    toolCallId: parentToolCallId ? `${parentToolCallId}/1` : "call-1",
    ...(parentToolCallId ? { parentToolCallId } : {}),
    input: {},
    content: [],
    isError,
  };
}

async function loadProtocolExtension(
  surfaceTools: readonly AgentTool[] = SURFACE_TOOLS,
  silentToolName = SILENT_TOOL,
) {
  return loadTestExtension(createConversationTurnProtocolExtension(surfaceTools, silentToolName));
}

async function settleResult(
  ext: Awaited<ReturnType<typeof loadProtocolExtension>>,
  event = createStubAgentBeforeSettleEvent(),
) {
  const settle = ext.handlers.get("agent_before_settle")?.[0];
  assert.ok(settle);
  return settle(event, createStubExtensionContext());
}

function recoveryEntry(result: unknown): Record<string, unknown> {
  assert.ok(isRecord(result));
  assert.ok(Array.isArray(result.entries));
  const entries = result.entries.filter(isRecord);
  const entry = entries.find((candidate) => candidate.type === "custom_message");
  assert.ok(entry);
  return entry;
}

function recoveryMessages(context: TranscriptContext): string[] {
  return context.messages.flatMap((message) => {
    if (message.role !== "user" || typeof message.content === "string") return [];
    return message.content
      .filter((block) => block.type === "text" && block.text.includes("<turn-delivery-status>"))
      .map((block) => (block.type === "text" ? block.text : ""));
  });
}

test("recovers once with a hidden custom message naming the primary surface and silent tools", async () => {
  const ext = await loadProtocolExtension();

  const result = await settleResult(ext);

  assert.ok(isRecord(result));
  assert.equal(result.continue, true);
  const entry = recoveryEntry(result);
  assert.equal(entry.customType, CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE);
  assert.equal(entry.display, false);
  assert.equal(typeof entry.content, "string");
  const content = String(entry.content);
  assert.match(content, /<turn-delivery-status>/);
  assert.match(content, /discord_send/);
  assert.match(content, /discord_silent/);
  assert.match(
    content,
    /a successful Discord surface tool call or a successful `discord_silent` call/,
  );
  assert.match(content, /Assistant text is never delivered to Discord/);
});

test("names the voice primary surface tool in the recovery message", async () => {
  const ext = await loadProtocolExtension([
    { name: "discord_speak", surface: true, primarySurface: true },
  ]);

  const entry = recoveryEntry(await settleResult(ext));

  const content = String(entry.content);
  assert.match(content, /discord_speak/);
  assert.match(content, /discord_silent/);
});

test("does not recover after a successful surface delivery", async () => {
  const ext = await loadProtocolExtension();
  const toolResult = ext.handlers.get("tool_result")?.[0];
  assert.ok(toolResult);

  await toolResult(toolResultEvent("discord_send"), createStubExtensionContext());

  assert.equal(await settleResult(ext), undefined);
});

test("does not recover after a successful silent call", async () => {
  const ext = await loadProtocolExtension();
  const toolResult = ext.handlers.get("tool_result")?.[0];
  assert.ok(toolResult);

  await toolResult(toolResultEvent(SILENT_TOOL), createStubExtensionContext());

  assert.equal(await settleResult(ext), undefined);
});

test("recovers after a failed surface send", async () => {
  const ext = await loadProtocolExtension();
  const toolResult = ext.handlers.get("tool_result")?.[0];
  assert.ok(toolResult);

  await toolResult(toolResultEvent("discord_send", true), createStubExtensionContext());

  const result = await settleResult(ext);
  assert.ok(isRecord(result));
  assert.equal(result.continue, true);
});

test("tracks codemode-nested tool results for delivery and silence", async () => {
  for (const toolName of ["discord_send", "discord_ask", SILENT_TOOL]) {
    const ext = await loadProtocolExtension();
    const toolResult = ext.handlers.get("tool_result")?.[0];
    assert.ok(toolResult);

    await toolResult(toolResultEvent(toolName, false, "codemode-1"), createStubExtensionContext());

    assert.equal(await settleResult(ext), undefined);
  }

  const failedExt = await loadProtocolExtension();
  const failedResult = failedExt.handlers.get("tool_result")?.[0];
  assert.ok(failedResult);
  await failedResult(
    toolResultEvent("discord_send", true, "codemode-1"),
    createStubExtensionContext(),
  );

  const result = await settleResult(failedExt);
  assert.ok(isRecord(result));
  assert.equal(result.continue, true);
});

test("recovers only once per run", async () => {
  const ext = await loadProtocolExtension();

  const first = await settleResult(ext);
  assert.ok(isRecord(first));
  assert.equal(first.continue, true);
  assert.equal(await settleResult(ext), undefined);
});

test("skips recovery for aborted and error outcomes", async () => {
  for (const outcome of ["aborted", "error"] as const) {
    const ext = await loadProtocolExtension();
    assert.equal(await settleResult(ext, createStubAgentBeforeSettleEvent({ outcome })), undefined);
  }
});

test("resets delivery state on before_agent_start and not on agent_start", async () => {
  const ext = await loadProtocolExtension();
  const toolResult = ext.handlers.get("tool_result")?.[0];
  const beforeAgentStart = ext.handlers.get("before_agent_start")?.[0];
  assert.ok(toolResult);
  assert.ok(beforeAgentStart);
  assert.equal(ext.handlers.has("agent_start"), false);

  await toolResult(toolResultEvent("discord_send"), createStubExtensionContext());
  assert.equal(await settleResult(ext), undefined);

  await beforeAgentStart({ type: "before_agent_start" }, createStubExtensionContext());

  const result = await settleResult(ext);
  assert.ok(isRecord(result));
  assert.equal(result.continue, true);
});

test("preserves existing boundary entries", async () => {
  const ext = await loadProtocolExtension();
  const existing = { type: "custom" as const, customType: "test-entry", data: { ok: true } };

  const result = await settleResult(ext, createStubAgentBeforeSettleEvent({ entries: [existing] }));

  assert.ok(isRecord(result));
  assert.ok(Array.isArray(result.entries));
  assert.equal(result.entries.length, 2);
  assert.deepEqual(result.entries[0], existing);
  assert.equal(recoveryEntry(result).customType, CONVERSATION_TURN_PROTOCOL_CUSTOM_TYPE);
});

test("does not register a context handler", async () => {
  const ext = await loadProtocolExtension();

  assert.equal(ext.handlers.has("context"), false);
  assert.equal(ext.handlers.has("message_end"), false);
});

async function createConversationRuntime(options: {
  readonly agentDir: string;
  readonly provider: FauxProviderHandle;
  readonly modelRuntime: ModelRuntime;
  readonly tools: readonly PiTool[];
}) {
  const model = options.provider.getModel();
  const factory = createPiAgentFactory({
    agentDir: options.agentDir,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime: options.modelRuntime,
    sessionMode: "new",
  });
  return factory.create({ systemPrompt: "Speak when a reply is needed." }, () => options.tools, {
    role: { kind: "conversation" },
    sessionKey: "turn-protocol",
  });
}

async function createModelRuntime(provider: FauxProviderHandle): Promise<ModelRuntime> {
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  return modelRuntime;
}

function restoreAgentDir(previousAgentDir: string | undefined): void {
  if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
}

test("recovers a completed run once and accepts discord_silent", async () => {
  await using temp = await createTempDir("klein-turn-protocol-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const modelRuntime = await createModelRuntime(provider);
  const runtime = await createConversationRuntime({
    agentDir: temp.path,
    provider,
    modelRuntime,
    tools: [makeSurfaceTool("discord_send"), createDiscordSilentTool()],
  });

  try {
    const requests: TranscriptContext[] = [];
    provider.setResponses([
      (context) => {
        requests.push(context);
        return fauxAssistantMessage("I stayed quiet");
      },
      (context) => {
        requests.push(context);
        return fauxAssistantMessage(fauxToolCall("discord_silent", {}));
      },
      (context) => {
        requests.push(context);
        return fauxAssistantMessage("done");
      },
    ]);

    await runtime.prompt({
      event: {
        id: "protocol-event-1",
        type: "message",
        source: "test",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "hello" }],
      },
      context: {},
    });

    assert.equal(requests.length, 3);
    const [first, second, third] = requests;
    assert.ok(first && second && third);
    assert.deepEqual(assistantTexts(first), []);
    assert.deepEqual(assistantTexts(second), ["I stayed quiet"]);
    assert.deepEqual(assistantTexts(third), ["I stayed quiet"]);

    const secondRecovery = recoveryMessages(second);
    assert.equal(secondRecovery.length, 1);
    const recovery = secondRecovery[0];
    assert.ok(recovery);
    assert.match(recovery, /discord_send/);
    assert.match(recovery, /discord_silent/);
    assert.equal(recoveryMessages(third).length, 1);
  } finally {
    runtime.dispose();
    restoreAgentDir(previousAgentDir);
  }
});

test("does not recover twice in the same run", async () => {
  await using temp = await createTempDir("klein-turn-protocol-once-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const modelRuntime = await createModelRuntime(provider);
  const runtime = await createConversationRuntime({
    agentDir: temp.path,
    provider,
    modelRuntime,
    tools: [makeSurfaceTool("discord_send"), createDiscordSilentTool()],
  });

  try {
    const requests: TranscriptContext[] = [];
    provider.setResponses([
      (context) => {
        requests.push(context);
        return fauxAssistantMessage("still no reply");
      },
      (context) => {
        requests.push(context);
        return fauxAssistantMessage("still nothing");
      },
    ]);

    await runtime.prompt({
      event: {
        id: "protocol-event-2",
        type: "message",
        source: "test",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "hello" }],
      },
      context: {},
    });

    assert.equal(requests.length, 2);
    const second = requests[1];
    assert.ok(second);
    assert.deepEqual(assistantTexts(second), ["still no reply"]);
    assert.equal(recoveryMessages(second).length, 1);
  } finally {
    runtime.dispose();
    restoreAgentDir(previousAgentDir);
  }
});

test("skips recovery after a successful discord_send", async () => {
  await using temp = await createTempDir("klein-turn-protocol-send-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const modelRuntime = await createModelRuntime(provider);
  const runtime = await createConversationRuntime({
    agentDir: temp.path,
    provider,
    modelRuntime,
    tools: [makeSurfaceTool("discord_send"), createDiscordSilentTool()],
  });

  try {
    const requests: TranscriptContext[] = [];
    provider.setResponses([
      (context) => {
        requests.push(context);
        return fauxAssistantMessage([fauxToolCall("discord_send", { content: "hi" })]);
      },
      (context) => {
        requests.push(context);
        return fauxAssistantMessage("done");
      },
    ]);

    await runtime.prompt({
      event: {
        id: "protocol-event-3",
        type: "message",
        source: "test",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "hello" }],
      },
      context: {},
    });

    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(recoveryMessages(request).length, 0);
    }
  } finally {
    runtime.dispose();
    restoreAgentDir(previousAgentDir);
  }
});
