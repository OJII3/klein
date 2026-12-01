import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import type {
  Api,
  AssistantMessage,
  Context,
  Model,
  ModelsSimpleStreamOptions,
} from "@earendil-works/pi-ai";

import { createLogger } from "@app/logger";
import { isRecord } from "@shared/type-guards";
import { PiStandaloneSessionRunner, standaloneSessionDir } from "./pi-standalone-session-runner";
import { resolveConfiguredModel } from "./pi-model-runtime";
import { PiTelemetry } from "./pi-telemetry";
import { createStubToolDefinition, createTestModelRuntime } from "./pi-test-helpers";

const logger = createLogger({ level: "silent" });

function assistantMessage(): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    content: [{ type: "text", text: "ok" }],
    provider: "opencode-go",
    model: "deepseek-v4.1-flash",
    responseId: "response-1",
    stopReason: "stop",
    timestamp: 1_794_000_000_000,
    usage: {
      input: 10,
      output: 2,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 12,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

test("stores standalone sessions under the agent directory", () => {
  assert.equal(
    standaloneSessionDir("/tmp/klein-agent", "user-memory:1"),
    resolve("/tmp/klein-agent/sessions/standalone/user-memory%3A1"),
  );
});

test("standalone sessions reject surface tools", async () => {
  const runner = new PiStandaloneSessionRunner({
    agentDir: "/tmp/klein-agent",
    logger,
    modelRuntime: await createTestModelRuntime(),
  });

  await assert.rejects(
    runner.createSession({
      cwd: "/tmp",
      model: resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash"),
      sessionId: "user-memory-1",
      systemPrompt: "system",
      toolNames: [],
      tools: [{ ...createStubToolDefinition({ name: "discord_send" }), surface: true }],
    }),
    /standalone agent role may not use the surface tool discord_send/,
  );
});

test("traces a one-shot completion and keeps the session header", async () => {
  const message = assistantMessage();
  let receivedModel: Model<Api> | undefined;
  const receivedOptions: { maxTokens?: number; sessionId?: string; telemetry?: unknown }[] = [];
  const requests: unknown[] = [];
  const telemetry = new PiTelemetry({
    baseUrl: "https://cloud.langfuse.com",
    flushIntervalMs: 0,
    logger,
    publicKey: "pk-lf-test",
    secretKey: "sk-lf-test",
    fetch: async (_input, init) => {
      requests.push(typeof init?.body === "string" ? JSON.parse(init.body) : undefined);
      return new Response(null, { status: 204 });
    },
  });
  const modelRuntime = await createTestModelRuntime();
  modelRuntime.completeSimple = async (
    model: Model<Api>,
    _context: Context,
    options?: ModelsSimpleStreamOptions,
  ) => {
    receivedModel = model;
    receivedOptions.push(options ?? {});
    return message;
  };
  const runner = new PiStandaloneSessionRunner({
    agentDir: "/tmp/klein-agent",
    logger,
    modelRuntime,
    telemetry,
  });

  const response = await runner.createCompleter("memory-session")(
    resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash"),
    { messages: [], systemPrompt: "system" },
    { maxTokens: 100 },
  );
  await telemetry.flush();

  assert.equal(response, message);
  assert.equal(receivedModel?.headers?.["x-opencode-session"], "memory-session");
  assert.equal(receivedOptions[0]?.maxTokens, 100);
  assert.equal(receivedOptions[0]?.sessionId, "memory-session");
  assert.ok(receivedOptions[0]?.telemetry);

  const body = requests[0];
  assert.deepEqual(spanNames(body).toSorted(), ["klein.background", "pi.ai.request"]);
  await telemetry.shutdown();
});

function spanNames(body: unknown): string[] {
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
  return spans.flatMap((span) =>
    isRecord(span) && typeof span.name === "string" ? [span.name] : [],
  );
}
