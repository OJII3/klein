import assert from "node:assert/strict";
import test from "node:test";

import { fauxAssistantMessage, fauxProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime, type AgentSessionEventListener } from "@earendil-works/pi-coding-agent";

import { createLogger } from "@app/logger";
import { isRecord } from "@shared/type-guards";
import {
  createStubAssistantMessage,
  createStubModel,
  createStubPiTraceSession,
  createStubUsage,
  createTestModelRuntime,
} from "./pi-test-helpers";
import {
  createPiTelemetryFromEnv,
  PiTelemetry,
  withPiTelemetry,
  type PiTelemetrySession,
} from "./pi-telemetry";
import { PiRuntimeTrace } from "./pi-runtime-trace";

function createTestLogger() {
  return createLogger({
    level: "debug",
    destination: { write: () => undefined },
  });
}

interface CapturedRequest {
  readonly url: string;
  readonly headers: Headers;
  readonly body: unknown;
}

function createTelemetry() {
  const requests: CapturedRequest[] = [];
  let now = 1_700_000_000_000;
  const telemetry = new PiTelemetry({
    baseUrl: "https://cloud.langfuse.com",
    flushIntervalMs: 0,
    logger: createTestLogger(),
    now: () => {
      now += 1;
      return now;
    },
    publicKey: "pk-lf-test",
    secretKey: "sk-lf-test",
    fetch: async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      requests.push({
        url: request.url,
        headers: request.headers,
        body: await request.json(),
      });
      return new Response(null, { status: 204 });
    },
  });
  return { telemetry, requests };
}

function createSession(telemetry: PiTelemetry): PiTelemetrySession {
  return telemetry.createSession({
    sessionId: "session-1",
    sessionKey: "channel-1",
    provider: "mistral",
    model: "mistral-large-latest",
    thinkingLevel: "medium",
    userId: "owner-1",
  });
}

function requireItem<T>(items: readonly T[], index = 0): T {
  const item = items[index];
  assert.ok(item, `Expected item at index ${index}`);
  return item;
}

interface SpanRecord {
  readonly name: string;
  readonly spanId: string;
  readonly traceId: string;
  readonly parentSpanId?: string;
  readonly [key: string]: unknown;
}

function isSpanRecord(value: unknown): value is SpanRecord {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.spanId === "string" &&
    typeof value.traceId === "string"
  );
}

function spansFrom(body: unknown): SpanRecord[] {
  if (!isRecord(body)) return [];
  const resourceSpans: unknown = body.resourceSpans;
  if (!Array.isArray(resourceSpans)) return [];
  const resource: unknown = resourceSpans[0];
  if (!isRecord(resource)) return [];
  const scopeSpans: unknown = resource.scopeSpans;
  if (!Array.isArray(scopeSpans)) return [];
  const scope: unknown = scopeSpans[0];
  if (!isRecord(scope)) return [];
  const spans: unknown = scope.spans;
  if (!Array.isArray(spans)) return [];
  return spans.filter((span) => isSpanRecord(span));
}

function requireSpan(spans: readonly SpanRecord[], name: string): SpanRecord {
  const span = spans.find((candidate) => candidate.name === name);
  assert.ok(span, `Expected span ${name}`);
  return span;
}

function attributesOf(span: SpanRecord): Record<string, unknown> {
  if (!Array.isArray(span.attributes)) return {};
  const result: Record<string, unknown> = {};
  for (const attribute of span.attributes) {
    if (!isRecord(attribute) || typeof attribute.key !== "string") continue;
    if (!isRecord(attribute.value)) continue;
    const value = attribute.value;
    if (typeof value.stringValue === "string") result[attribute.key] = value.stringValue;
    else if (typeof value.intValue === "string") result[attribute.key] = Number(value.intValue);
    else if (typeof value.doubleValue === "number") result[attribute.key] = value.doubleValue;
    else if (typeof value.boolValue === "boolean") result[attribute.key] = value.boolValue;
    else if (isRecord(value.arrayValue) && Array.isArray(value.arrayValue.values)) {
      result[attribute.key] = value.arrayValue.values.map((item) => {
        if (!isRecord(item)) return undefined;
        return item.stringValue ?? item.intValue ?? item.boolValue;
      });
    } else {
      result[attribute.key] = value;
    }
  }
  return result;
}

function eventNames(span: SpanRecord): string[] {
  if (!Array.isArray(span.events)) return [];
  return span.events.flatMap((event) =>
    isRecord(event) && typeof event.name === "string" ? [event.name] : [],
  );
}

function parseJsonField(value: unknown): unknown {
  if (typeof value !== "string") return undefined;
  const parsed: unknown = JSON.parse(value);
  return parsed;
}

test("exports Pi spans to Langfuse OTLP with generations, tools, and trace context", async () => {
  const { telemetry, requests } = createTelemetry();
  const session = createSession(telemetry);

  session.startAgent();
  session.startTurn();
  const turn = session.currentSpan();
  assert.ok(turn);

  await turn.startSpan(
    {
      name: "pi.ai.request",
      attributes: {
        provider: "mistral",
        api: "mistral-conversations",
        model: "mistral-large-latest",
        reasoning: "medium",
      },
    },
    async (span) => {
      span.addEvent("pi.ai.first_chunk");
      span.setAttributes({
        stop: "stop",
        "usage.input": 100,
        "usage.output": 50,
        "usage.cache_read": 10,
        "usage.cache_write": 5,
        "cost.total": 0.01,
        "response.id": "resp-1",
      });
    },
  );

  session.startTool("call-1", "discord_send");
  session.endTool("call-1", { "tool.is_error": false });
  session.endTurn();
  session.endAgent();
  await telemetry.flush();

  assert.equal(requests.length, 1);
  const request = requireItem(requests);
  assert.equal(request.url, "https://cloud.langfuse.com/api/public/otel/v1/traces");
  assert.equal(
    request.headers.get("authorization"),
    `Basic ${Buffer.from("pk-lf-test:sk-lf-test").toString("base64")}`,
  );
  assert.equal(request.headers.get("x-langfuse-ingestion-version"), "4");

  const spans = spansFrom(request.body);
  assert.equal(spans.length, 4);
  const agent = requireSpan(spans, "klein.agent");
  const turnSpan = requireSpan(spans, "klein.turn");
  const generation = requireSpan(spans, "pi.ai.request");
  const tool = requireSpan(spans, "klein.tool");

  assert.equal(agent.parentSpanId, undefined);
  assert.equal(turnSpan.parentSpanId, agent.spanId);
  assert.equal(generation.parentSpanId, turnSpan.spanId);
  assert.equal(tool.parentSpanId, turnSpan.spanId);
  assert.equal(generation.traceId, agent.traceId);
  assert.equal(tool.traceId, agent.traceId);

  const generationAttributes = attributesOf(generation);
  assert.equal(generationAttributes["langfuse.observation.type"], "generation");
  assert.equal(generationAttributes["gen_ai.request.model"], "mistral-large-latest");
  assert.equal(generationAttributes["gen_ai.provider.name"], "mistral");
  assert.deepEqual(generationAttributes["gen_ai.response.finish_reasons"], ["stop"]);
  assert.deepEqual(parseJsonField(generationAttributes["langfuse.observation.usage_details"]), {
    input: 100,
    output: 50,
    cache_read_input_tokens: 10,
    cache_creation_input_tokens: 5,
  });
  assert.deepEqual(parseJsonField(generationAttributes["langfuse.observation.cost_details"]), {
    total: 0.01,
  });
  assert.equal(generationAttributes["langfuse.session.id"], "channel-1");
  assert.equal(generationAttributes["langfuse.user.id"], "owner-1");

  const toolAttributes = attributesOf(tool);
  assert.equal(toolAttributes["langfuse.observation.type"], "tool");
  assert.equal(toolAttributes["gen_ai.tool.name"], "discord_send");
  assert.equal(toolAttributes["gen_ai.tool.call.id"], "call-1");

  const agentAttributes = attributesOf(agent);
  assert.equal(agentAttributes["langfuse.observation.type"], "agent");
  assert.equal(agentAttributes["langfuse.trace.name"], "klein.agent");
  assert.deepEqual(agentAttributes["langfuse.trace.tags"], ["pi", "discord"]);
});

test("exports error statuses and span events", async () => {
  const { telemetry, requests } = createTelemetry();
  const session = createSession(telemetry);

  session.startAgent();
  session.startTurn();
  const turn = session.currentSpan();
  assert.ok(turn);

  await assert.rejects(
    turn.startSpan({ name: "pi.ai.request" }, async (span) => {
      span.addEvent("pi.ai.first_chunk");
      throw new Error("provider exploded");
    }),
    /provider exploded/,
  );

  session.endTurn();
  session.endAgent();
  await telemetry.flush();

  const generation = requireSpan(spansFrom(requireItem(requests).body), "pi.ai.request");
  assert.deepEqual(generation.status, {
    code: 2,
    message: "provider exploded",
  });
  assert.deepEqual(eventNames(generation), ["pi.ai.first_chunk"]);
});

test("injects the active turn span into Pi model requests", async () => {
  const { telemetry } = createTelemetry();
  const session = createSession(telemetry);
  session.startAgent();
  session.startTurn();
  const turn = session.currentSpan();
  assert.ok(turn);

  const calls: Array<{ telemetry?: unknown }> = [];
  const modelRuntime = new Proxy(await createTestModelRuntime(), {
    get(target, property, receiver) {
      if (property === "completeSimple" || property === "streamSimple") {
        return (_model: unknown, _context: unknown, options?: { telemetry?: unknown }) => {
          calls.push(options ?? {});
          return {};
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return value;
    },
  });

  const wrapped = withPiTelemetry(modelRuntime, telemetry);
  const model = createStubModel();
  wrapped.streamSimple(model, { messages: [] }, { sessionId: "session-1" });
  await wrapped.completeSimple(model, { messages: [] }, { sessionId: "session-1" });

  assert.equal(calls[0]?.telemetry, turn);
  const completionTelemetry = calls[1]?.telemetry;
  assert.ok(isRecord(completionTelemetry));
  assert.equal(completionTelemetry.name, "pi.ai.request");

  session.endTurn();
  session.endAgent();
  await telemetry.flush();
});

test("traces background completions when no turn is active", async () => {
  const { telemetry, requests } = createTelemetry();
  createSession(telemetry);

  const modelRuntime = new Proxy(await createTestModelRuntime(), {
    get(target, property, receiver) {
      if (property !== "completeSimple" && property !== "streamSimple") {
        const value: unknown = Reflect.get(target, property, receiver);
        return value;
      }
      return (_model: unknown, _context: unknown, options?: { telemetry?: unknown }) => {
        assert.ok(options?.telemetry);
        return {};
      };
    },
  });

  const wrapped = withPiTelemetry(modelRuntime, telemetry, "session-1");
  await wrapped.completeSimple(
    createStubModel(),
    { messages: [] },
    { sessionId: "background-job" },
  );
  await telemetry.flush();

  const spans = spansFrom(requireItem(requests).body);
  assert.equal(spans.length, 2);
  const span = requireSpan(spans, "klein.background");
  const attributes = attributesOf(span);
  assert.equal(attributes["langfuse.observation.type"], "span");
  assert.equal(attributes["langfuse.session.id"], "channel-1");
  const generation = requireSpan(spans, "pi.ai.request");
  assert.equal(attributesOf(generation)["langfuse.observation.type"], "generation");
});

test("emits one generation span with cost for a completed model request", async () => {
  const { telemetry, requests } = createTelemetry();
  const session = createSession(telemetry);
  session.startAgent();
  session.startTurn();

  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  provider.setResponses([() => fauxAssistantMessage("hello")]);
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const wrapped = withPiTelemetry(modelRuntime, telemetry, "session-1");
  const model = provider.getModel();

  await wrapped.completeSimple(model, { messages: [] }, { sessionId: "session-1" });
  session.endTurn();
  session.endAgent();
  await telemetry.flush();

  const spans = spansFrom(requireItem(requests).body);
  const generation = requireSpan(spans, "pi.ai.request");
  const generationAttributes = attributesOf(generation);
  assert.equal(generationAttributes["langfuse.observation.type"], "generation");
  assert.equal(generationAttributes["gen_ai.request.model"], model.id);
  assert.notEqual(generationAttributes["langfuse.observation.cost_details"], undefined);

  const costSpans = spans.filter(
    (span) => attributesOf(span)["langfuse.observation.cost_details"] !== undefined,
  );
  assert.equal(costSpans.length, 1);
});

test("records usage and cost on the open generation, not the turn", async () => {
  const { telemetry, requests } = createTelemetry();
  const session = createSession(telemetry);
  session.startAgent();
  session.startTurn();
  session.startGeneration({});
  session.recordAssistantMessage(
    createStubAssistantMessage({
      content: [{ type: "text", text: "hello" }],
      usage: createStubUsage({
        input: 10,
        output: 5,
        cacheRead: 1,
        cacheWrite: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.001 },
      }),
      stopReason: "stop",
    }),
  );
  session.endTurn();
  session.endAgent();
  await telemetry.flush();

  const spans = spansFrom(requireItem(requests).body);
  const generation = requireSpan(spans, "pi.ai.request");
  const generationAttributes = attributesOf(generation);
  assert.equal(generationAttributes["langfuse.observation.type"], "generation");
  assert.equal(generationAttributes["gen_ai.request.model"], "test-model");
  assert.equal(generationAttributes["gen_ai.provider.name"], "test");
  assert.notEqual(generationAttributes["langfuse.observation.cost_details"], undefined);

  const turn = requireSpan(spans, "klein.turn");
  const turnAttributes = attributesOf(turn);
  assert.equal(turnAttributes["langfuse.observation.cost_details"], undefined);
  assert.equal(turnAttributes["output.chars"], 5);

  const costSpans = spans.filter(
    (span) => attributesOf(span)["langfuse.observation.cost_details"] !== undefined,
  );
  assert.equal(costSpans.length, 1);
});

test("PiRuntimeTrace emits agent, turn, and tool spans", async () => {
  const { telemetry, requests } = createTelemetry();
  const trace = new PiRuntimeTrace(createTestLogger(), {
    telemetry,
    sessionKey: "channel-1",
    userId: "owner-1",
  });
  let listener: AgentSessionEventListener | undefined;
  trace.attach(
    createStubPiTraceSession({
      sessionManager: {
        getSessionId: () => "session-1",
        getBranch: () => [],
        appendCustomEntry: () => "entry-1",
      },
      model: createStubModel({ provider: "mistral", id: "mistral-large-latest" }),
      thinkingLevel: "medium",
      subscribe: (next) => {
        listener = next;
        return () => undefined;
      },
    }),
  );

  const emit = (event: Parameters<AgentSessionEventListener>[0]) => {
    assert.ok(listener, "Expected a subscribed listener");
    listener(event);
  };
  emit({ type: "agent_start" });
  emit({ type: "turn_start" });
  emit({
    type: "message_end",
    message: createStubAssistantMessage({
      content: [{ type: "text", text: "hello" }],
      provider: "mistral",
      model: "mistral-large-latest",
      stopReason: "stop",
    }),
  });
  emit({ type: "tool_execution_start", toolCallId: "call-1", toolName: "discord_send", args: {} });
  emit({
    type: "tool_execution_end",
    toolCallId: "call-1",
    toolName: "discord_send",
    result: { content: [], details: {} },
    isError: false,
  });
  emit({ type: "agent_settled", aborted: false });
  await telemetry.flush();

  const spans = spansFrom(requireItem(requests).body);
  assert.deepEqual(spans.map((span) => span.name).toSorted(), [
    "klein.agent",
    "klein.tool",
    "klein.turn",
  ]);
  const turn = requireSpan(spans, "klein.turn");
  const turnAttributes = attributesOf(turn);
  assert.equal(turnAttributes["output.chars"], 5);
  assert.deepEqual(turnAttributes["gen_ai.response.finish_reasons"], ["stop"]);
  assert.equal(turnAttributes["langfuse.observation.usage_details"], undefined);
  assert.equal(turnAttributes["langfuse.observation.cost_details"], undefined);

  const tool = requireSpan(spans, "klein.tool");
  assert.equal(tool.parentSpanId, turn.spanId);
  const toolAttributes = attributesOf(tool);
  assert.equal(toolAttributes["langfuse.observation.type"], "tool");
  assert.equal(toolAttributes["gen_ai.tool.name"], "discord_send");

  trace.dispose();
});

test("enables tracing from Langfuse credentials unless LANGFUSE_TRACING disables it", async () => {
  assert.equal(createPiTelemetryFromEnv({ env: {}, logger: createTestLogger() }), undefined);
  assert.equal(
    createPiTelemetryFromEnv({
      env: { LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk", LANGFUSE_TRACING: "0" },
      logger: createTestLogger(),
    }),
    undefined,
  );

  const telemetry = createPiTelemetryFromEnv({
    env: { LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk" },
    logger: createTestLogger(),
  });
  assert.ok(telemetry);
  await telemetry.shutdown();
});
