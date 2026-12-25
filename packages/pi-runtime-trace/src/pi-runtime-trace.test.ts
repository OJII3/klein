import assert from "node:assert/strict";
import test from "node:test";

import type {
  AgentSessionEvent,
  AgentSessionEventListener,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import {
  PiRuntimeTrace,
  type PiRuntimeTraceOptions,
  type PiTraceSession,
  type TraceLogger,
} from "./pi-runtime-trace";

type MessageEndEvent = Extract<AgentSessionEvent, { type: "message_end" }>;
type AgentMessage = MessageEndEvent["message"];
type AssistantMessage = Extract<AgentMessage, { role: "assistant" }>;
type Usage = AssistantMessage["usage"];
type ExtensionHandler = (event: unknown, context: ExtensionContext) => unknown;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLogEntries(lines: readonly string[]): Record<string, unknown>[] {
  return lines.map((line) => {
    const parsed: unknown = JSON.parse(line);
    if (!isRecord(parsed)) {
      throw new Error(`Expected JSON object log line: ${line}`);
    }
    return parsed;
  });
}

function findRequiredEntry(
  entries: readonly Record<string, unknown>[],
  eventName: string,
): Record<string, unknown> {
  const match = entries.find((entry) => entry.event === eventName);
  assert.ok(match, `Expected log entry for event ${eventName}`);
  return match;
}

function createStubUsage(overrides: Partial<Usage> = {}): Usage {
  return {
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    ...overrides,
  };
}

function createStubAssistantMessage(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: "test",
    model: "test-model",
    usage: createStubUsage(),
    stopReason: "stop",
    timestamp: 1_794_000_000_000,
    ...overrides,
  };
}

// Why: The trace extension only reads model from the context, so the stub implements that field.
function isExtensionContext(value: unknown): value is ExtensionContext {
  return typeof value === "object" && value !== null && "model" in value;
}

// Why: The trace extension only registers event handlers, so the stub implements on().
function isExtensionApi(value: unknown): value is ExtensionAPI {
  return typeof value === "object" && value !== null && "on" in value;
}

function createExtensionContext(model: ExtensionContext["model"]): ExtensionContext {
  const candidate = { model };
  if (!isExtensionContext(candidate)) {
    throw new TypeError("Extension context stub must expose model");
  }
  return candidate;
}

function createStubPiTraceSession(
  overrides: {
    readonly sessionManager?: PiTraceSession["sessionManager"];
    readonly settingsManager?: PiTraceSession["settingsManager"];
    readonly model?: PiTraceSession["model"];
    readonly thinkingLevel?: PiTraceSession["thinkingLevel"];
    readonly steeringMode?: PiTraceSession["steeringMode"];
    readonly cacheWarmingStatus?: PiTraceSession["cacheWarmingStatus"];
    readonly subscribe?: PiTraceSession["subscribe"];
    readonly abort?: PiTraceSession["abort"];
  } = {},
): PiTraceSession {
  return {
    sessionManager: overrides.sessionManager ?? {
      getSessionId: () => "session-test",
      getBranch: () => [],
      appendCustomEntry: () => "entry-1",
    },
    settingsManager: overrides.settingsManager ?? {
      getHttpIdleTimeoutMs: () => 60_000,
      getProviderRetrySettings: () => ({ maxRetries: 3, maxRetryDelayMs: 5_000 }),
    },
    model: overrides.model,
    thinkingLevel: overrides.thinkingLevel ?? "high",
    steeringMode: overrides.steeringMode ?? "one-at-a-time",
    cacheWarmingStatus: overrides.cacheWarmingStatus,
    subscribe: overrides.subscribe ?? (() => () => undefined),
    abort: overrides.abort ?? (async () => undefined),
  };
}

async function createTrace(
  overrides: {
    readonly trace?: PiRuntimeTraceOptions;
    readonly sessionManager?: PiTraceSession["sessionManager"];
    readonly abort?: PiTraceSession["abort"];
  } = {},
) {
  const lines: string[] = [];
  const write = (fields: Record<string, unknown>, msg: string) => {
    lines.push(JSON.stringify({ sessionKey: "voice-test", ...fields, msg }));
  };
  const logger: TraceLogger = { info: write, debug: write };
  let now = 0;
  let listener: AgentSessionEventListener | undefined;
  let unsubscribed = false;
  const handlers = new Map<string, ExtensionHandler[]>();
  const candidate = {
    on(event: string, handler: ExtensionHandler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const current = handlers.get(event);
        if (!current) return;
        const index = current.indexOf(handler);
        if (index !== -1) current.splice(index, 1);
        if (current.length === 0) handlers.delete(event);
      };
    },
  };
  if (!isExtensionApi(candidate)) {
    throw new TypeError("Extension API stub must implement on()");
  }
  const trace = new PiRuntimeTrace(logger, { ...overrides.trace, now: () => now });
  await trace.extension(candidate);
  trace.attach(
    createStubPiTraceSession({
      sessionManager: overrides.sessionManager,
      model: undefined,
      subscribe: (next) => {
        listener = next;
        return () => {
          unsubscribed = true;
        };
      },
      abort: overrides.abort,
    }),
  );
  return {
    trace,
    at: (time: number) => {
      now = time;
    },
    emit: (event: AgentSessionEvent) => {
      listener?.(event);
    },
    provider: async (type: string, fields: Record<string, unknown> = {}) => {
      const handler = handlers.get(type)?.[0];
      assert.ok(handler, `Expected extension handler for ${type}`);
      return handler({ type, ...fields }, createExtensionContext(undefined));
    },
    entries: () => parseLogEntries(lines),
    serialized: () => lines.join(""),
    unsubscribed: () => unsubscribed,
  };
}

test("separates HTTP wait, reasoning progress, and blocking tool time", async () => {
  const h = await createTrace();
  const assistantMsg = createStubAssistantMessage({
    provider: "test-provider",
    model: "test-model",
    stopReason: "toolUse",
    usage: createStubUsage({ input: 10, output: 5 }),
    content: [{ type: "text", text: "private response" }],
  });
  h.trace.registerInput("private transcript", "asr-request");
  h.emit({ type: "agent_start" });
  h.emit({ type: "turn_start" });
  h.emit({
    type: "message_start",
    message: {
      role: "user",
      content: [{ type: "text", text: "private transcript" }],
      timestamp: 0,
    },
  });
  h.at(5);
  const headers = { authorization: "private credential" };
  assert.equal(await h.provider("before_provider_headers", { headers }), undefined);
  assert.deepEqual(headers, { authorization: "private credential" });
  h.at(10);
  assert.equal(
    await h.provider("before_provider_request", { payload: { secret: "private payload" } }),
    undefined,
  );
  h.at(180_010);
  await h.provider("after_provider_response", { status: 200, headers });
  h.at(180_015);
  await h.provider("provider_stream_event", {
    provider: "test-provider",
    model: "test-model",
    data: "private provider data",
  });
  h.at(180_020);
  h.emit({
    type: "message_update",
    message: assistantMsg,
    assistantMessageEvent: {
      type: "thinking_delta",
      contentIndex: 0,
      delta: "private reasoning",
      partial: assistantMsg,
    },
  });
  h.at(180_040);
  h.emit({
    type: "message_end",
    message: assistantMsg,
  });
  h.at(180_045);
  h.emit({
    type: "tool_execution_start",
    toolCallId: "speak-call",
    toolName: "discord_speak",
    args: { text: "private spoken text" },
  });
  h.at(180_545);
  h.emit({
    type: "tool_execution_end",
    toolCallId: "speak-call",
    toolName: "discord_speak",
    isError: false,
    result: { content: [{ type: "text", text: "private result" }], details: {} },
  });

  const entries = h.entries();
  const response = findRequiredEntry(entries, "pi_llm_http_response");
  const delta = findRequiredEntry(entries, "pi_llm_first_delta");
  const completed = findRequiredEntry(entries, "pi_llm_completed");
  const tool = findRequiredEntry(entries, "pi_tool_completed");
  assert.equal(response.requestWaitMs, 180_000);
  assert.equal(response.providerElapsedMs, 180_005);
  assert.equal(delta.kind, "thinking_delta");
  assert.equal(delta.turnElapsedMs, 180_020);
  assert.equal(completed.durationMs, 180_040);
  assert.equal(tool.durationMs, 500);
  assert.equal(tool.toolCallId, "speak-call");
  for (const entry of [response, delta, completed, tool]) {
    assert.equal(entry.sessionKey, "voice-test");
    assert.equal(entry.sessionId, "session-test");
    assert.equal(entry.inputId, "asr-request");
    assert.equal(entry.runId, response.runId);
    assert.equal(entry.llmCallId, response.llmCallId);
    assert.equal(entry.providerRequestId, response.providerRequestId);
  }
  assert.ok(response.llmCallId);
  assert.ok(entries.some((r) => r.event === "pi_llm_progress"));
  assert.ok(!h.serialized().includes("private"));
});

test("tracks repeated steering inputs without leaking queue contents", async () => {
  const h = await createTrace();
  h.trace.registerInput("same private input", "first-asr");
  h.trace.registerInput("same private input", "second-asr");
  h.emit({ type: "agent_start" });
  h.emit({
    type: "queue_update",
    steering: ["same private input", "same private input"],
    followUp: [],
  });
  const consume = () =>
    h.emit({
      type: "message_start",
      message: {
        role: "user",
        content: [{ type: "text", text: "same private input" }],
        timestamp: 0,
      },
    });
  h.emit({ type: "turn_start" });
  consume();
  await h.provider("before_provider_headers");
  await h.provider("before_provider_request");
  h.at(40);
  await h.provider("after_provider_response", { status: 200 });
  h.emit({
    type: "auto_retry_start",
    attempt: 1,
    maxAttempts: 3,
    delayMs: 2_000,
    errorMessage: "private failure body",
  });
  h.at(2_040);
  await h.provider("before_provider_headers");
  await h.provider("before_provider_request");
  h.at(2_080);
  await h.provider("after_provider_response", { status: 200 });
  h.emit({ type: "turn_start" });
  consume();
  const entries = h.entries();
  const consumed = entries.filter((r) => r.event === "pi_input_consumed");
  assert.deepEqual(
    consumed.map((r) => r.inputId),
    ["first-asr", "second-asr"],
  );
  const [consumed0, consumed1] = consumed;
  assert.ok(consumed0 && consumed1);
  assert.notEqual(consumed0.llmCallId, consumed1.llmCallId);
  const responses = entries.filter((r) => r.event === "pi_llm_http_response");
  const [response0, response1] = responses;
  assert.ok(response0 && response1);
  assert.notEqual(response0.providerRequestId, response1.providerRequestId);
  assert.deepEqual(
    responses.map((r) => r.requestWaitMs),
    [40, 40],
  );
  assert.equal(findRequiredEntry(entries, "pi_queue_updated").steeringCount, 2);
  assert.equal(findRequiredEntry(entries, "pi_retry_scheduled").delayMs, 2_000);
  assert.ok(!h.serialized().includes("private"));
  h.trace.dispose();
  assert.ok(h.unsubscribed());
});

test("background cache warming cannot overwrite the active model's provider timings", async () => {
  const h = await createTrace();
  const assistantMsg = createStubAssistantMessage({ stopReason: "stop" });
  h.emit({ type: "agent_start" });
  h.emit({ type: "turn_start" });
  await h.provider("before_provider_headers");
  await h.provider("before_provider_request");
  h.at(100);
  await h.provider("cache_warming_decision", { action: "warm" });
  await h.provider("before_provider_headers");
  await h.provider("before_provider_request");
  h.at(200);
  await h.provider("after_provider_response", { status: 200 });
  await h.provider("provider_stream_event", { data: "warm data" });
  h.emit({
    type: "message_update",
    message: assistantMsg,
    assistantMessageEvent: {
      type: "thinking_delta",
      contentIndex: 0,
      delta: "",
      partial: assistantMsg,
    },
  });
  h.emit({ type: "message_end", message: assistantMsg });
  const entries = h.entries();
  assert.equal(entries.filter((r) => r.event === "pi_llm_provider_started").length, 1);
  assert.ok(!entries.some((r) => r.event === "pi_llm_http_response"));
  assert.ok(entries.some((r) => r.event === "pi_provider_timing_ambiguous"));
  const completed = findRequiredEntry(entries, "pi_llm_completed");
  assert.equal(completed.durationMs, 200);
  assert.equal(completed.providerTimingAmbiguous, true);
  assert.equal(completed.providerRequestId, undefined);
  assert.ok(completed.llmCallId);
  assert.ok(entries.some((r) => r.event === "pi_llm_first_delta"));
});

test("blocks a session only through the configured status predicate", async () => {
  const appended: { readonly customType: string; readonly data: unknown }[] = [];
  let abortCalls = 0;
  const h = await createTrace({
    trace: {
      blockedSessionEntryType: "custom-block",
      shouldBlockSession: (status) => status === 400,
    },
    sessionManager: {
      getSessionId: () => "session-block",
      getBranch: () => [],
      appendCustomEntry: (customType, data) => {
        appended.push({ customType, data });
        return "entry-1";
      },
    },
    abort: async () => {
      abortCalls += 1;
    },
  });

  await h.provider("after_provider_response", { status: 200 });
  assert.equal(h.trace.isSessionBlocked(), false);
  assert.deepEqual(appended, []);
  assert.equal(abortCalls, 0);

  await h.provider("after_provider_response", { status: 400 });
  assert.equal(h.trace.isSessionBlocked(), true);
  assert.deepEqual(appended, [
    { customType: "custom-block", data: { reason: "provider_http_400" } },
  ]);
  assert.equal(abortCalls, 1);
  const blocked = findRequiredEntry(h.entries(), "pi_session_blocked");
  assert.equal(blocked.reason, "provider_http_400");
});

test("does not block by default even when the provider returns HTTP 400", async () => {
  let appendCalls = 0;
  let abortCalls = 0;
  const h = await createTrace({
    sessionManager: {
      getSessionId: () => "session-default",
      getBranch: () => [],
      appendCustomEntry: () => {
        appendCalls += 1;
        return "entry-1";
      },
    },
    abort: async () => {
      abortCalls += 1;
    },
  });

  await h.provider("after_provider_response", { status: 400 });
  assert.equal(h.trace.isSessionBlocked(), false);
  assert.equal(appendCalls, 0);
  assert.equal(abortCalls, 0);
  assert.ok(!h.entries().some((entry) => entry.event === "pi_session_blocked"));
  assert.ok(
    h.entries().some((entry) => entry.event === "pi_llm_http_response" && entry.status === 400),
  );
});

test("reattaching replaces the old subscription and ignores a duplicate attach", () => {
  const logger: TraceLogger = { info: () => undefined, debug: () => undefined };
  const trace = new PiRuntimeTrace(logger);
  let firstSubscriptions = 0;
  let firstUnsubscribed = false;
  const firstSession = createStubPiTraceSession({
    subscribe: () => {
      firstSubscriptions += 1;
      return () => {
        firstUnsubscribed = true;
      };
    },
  });
  trace.attach(firstSession);
  trace.attach(firstSession);
  assert.equal(firstSubscriptions, 1);
  assert.equal(firstUnsubscribed, false);

  let secondUnsubscribed = false;
  const secondSession = createStubPiTraceSession({
    sessionManager: {
      getSessionId: () => "session-second",
      getBranch: () => [],
      appendCustomEntry: () => "entry-1",
    },
    subscribe: () => () => {
      secondUnsubscribed = true;
    },
  });
  trace.attach(secondSession);
  assert.equal(firstUnsubscribed, true);
  trace.dispose();
  assert.equal(secondUnsubscribed, true);
});

test("resolves input IDs through the configured resolver", async () => {
  const h = await createTrace({
    trace: { resolveInputId: (text) => (text === "external" ? "external-id" : undefined) },
  });
  h.trace.registerInput("registered", "registered-id");
  h.emit({ type: "agent_start" });
  h.emit({
    type: "message_start",
    message: { role: "user", content: "external", timestamp: 0 },
  });
  h.emit({
    type: "message_start",
    message: { role: "user", content: "registered", timestamp: 0 },
  });
  const consumed = h.entries().filter((entry) => entry.event === "pi_input_consumed");
  assert.deepEqual(
    consumed.map((entry) => entry.inputId),
    ["external-id", "registered-id"],
  );
});
