import assert from "node:assert/strict";
import test from "node:test";

import pino from "pino";

import { ModelRuntime, type AgentSession } from "@earendil-works/pi-coding-agent";
import {
  fauxAssistantMessage,
  fauxProvider,
  InMemoryCredentialStore,
  type TranscriptContext,
} from "@earendil-works/pi-ai";

import { assistantTexts, createSessionManagerStub } from "./pi-agent-runtime-test-helpers";
import { createTempDir } from "../../testing/temp-dir";
import { createPiAgentFactory, PiAgentRuntime } from "./pi-agent-runtime";
import { createStubAssistantMessage, createStubPiRuntimeSession } from "./pi-test-helpers";

test("returns assistant text from prompt only when the role sends it to the caller", async () => {
  const session = createStubPiRuntimeSession({
    messages: [
      { role: "user", content: "hello", timestamp: 0 },
      createStubAssistantMessage({ content: [{ type: "text", text: "result" }] }),
    ],
    sessionManager: createSessionManagerStub(),
  });
  const turn = {
    event: {
      id: "event-1",
      type: "worker.prompt",
      source: "worker",
      occurredAt: "2026-10-14T09:30:42.123Z",
      content: [{ type: "text" as const, text: "hello" }],
    },
    context: {},
  };

  const caller = new PiAgentRuntime(session, undefined, undefined, undefined, undefined, "caller");
  assert.equal(await caller.prompt(turn), "result");

  const conversation = new PiAgentRuntime(session);
  assert.equal(await conversation.prompt(turn), undefined);
});

test("returns recent conversation text without event metadata", () => {
  const session = createStubPiRuntimeSession({
    messages: [
      {
        role: "user",
        content:
          '<event-metadata>\n{"type":"discord.message"}\n</event-metadata>\n\nAlice:\n最初の話',
        timestamp: 1,
      },
      createStubAssistantMessage({
        content: [
          { type: "thinking", thinking: "hidden" },
          { type: "text", text: "返答" },
        ],
      }),
      { role: "user", content: "次の話", timestamp: 2 },
    ],
    sessionManager: createSessionManagerStub(),
  });
  const runtime = new PiAgentRuntime(session);

  assert.deepEqual(runtime.getRecentConversation(), [
    { role: "user", text: "Alice:\n最初の話" },
    { role: "assistant", text: "返答" },
    { role: "user", text: "次の話" },
  ]);
  assert.deepEqual(runtime.getRecentConversation(2), [
    { role: "assistant", text: "返答" },
    { role: "user", text: "次の話" },
  ]);
  assert.deepEqual(runtime.getRecentConversation(0), []);
});

test("keeps caller assistant text for workers", async () => {
  await using temp = await createTempDir("klein-worker-runtime-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    sessionMode: "new",
  });
  const runtime = await factory.create({ systemPrompt: "You are a worker." }, () => [], {
    role: { kind: "worker", workerId: "task-1" },
    sessionKey: "task-1",
  });

  try {
    const requests: TranscriptContext[] = [];
    provider.setResponses([
      fauxAssistantMessage("first result"),
      (context) => {
        requests.push(context);
        return fauxAssistantMessage("second result");
      },
    ]);

    const firstOutput = await runtime.prompt({
      event: {
        id: "worker-event-1",
        type: "worker.prompt",
        source: "worker",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "first task" }],
      },
      context: {},
    });
    assert.equal(firstOutput, "first result");

    await runtime.prompt({
      event: {
        id: "worker-event-2",
        type: "worker.prompt",
        source: "worker",
        occurredAt: "2026-10-14T09:30:43.123Z",
        content: [{ type: "text", text: "second task" }],
      },
      context: {},
    });

    const req0 = requests[0];
    assert.ok(req0);
    assert.deepEqual(assistantTexts(req0), ["first result"]);
  } finally {
    runtime.dispose();
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});

test("uses workerLlm for worker sessions and the main llm for conversation sessions", async () => {
  await using temp = await createTempDir("klein-worker-model-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const mainProvider = fauxProvider({
    provider: "faux-main",
    models: [{ id: "main-model", reasoning: true }],
    tokensPerSecond: 100_000,
  });
  const workerProvider = fauxProvider({
    provider: "faux-worker",
    models: [{ id: "worker-model", reasoning: true }],
    tokensPerSecond: 100_000,
  });
  const mainModel = mainProvider.getModel();
  const workerModel = workerProvider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(mainProvider.provider);
  modelRuntime.registerNativeProvider(workerProvider.provider);
  const sessions = new Map<string, AgentSession>();
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: mainModel.provider, model: mainModel.id, thinkingLevel: "high" },
    workerLlm: {
      provider: workerModel.provider,
      model: workerModel.id,
      thinkingLevel: "low",
    },
    logger: pino({ level: "silent" }),
    modelRuntime,
    sessionMode: "new",
    onSessionCreated(session, context) {
      sessions.set(context.sessionKey, session);
    },
  });

  let conversationRuntime: Awaited<ReturnType<typeof factory.create>> | undefined;
  let workerRuntime: Awaited<ReturnType<typeof factory.create>> | undefined;
  try {
    conversationRuntime = await factory.create(
      { systemPrompt: "You are the conversation agent." },
      () => [],
      { role: { kind: "conversation" }, sessionKey: "worker-model-conversation" },
    );
    workerRuntime = await factory.create({ systemPrompt: "You are a worker." }, () => [], {
      role: { kind: "worker", workerId: "task-worker-model" },
      sessionKey: "task-worker-model",
    });

    const conversationSession = sessions.get("worker-model-conversation");
    const workerSession = sessions.get("task-worker-model");
    assert.equal(conversationSession?.model?.provider, mainModel.provider);
    assert.equal(conversationSession?.model?.id, mainModel.id);
    assert.equal(conversationSession?.thinkingLevel, "high");
    assert.equal(workerSession?.model?.provider, workerModel.provider);
    assert.equal(workerSession?.model?.id, workerModel.id);
    assert.equal(workerSession?.thinkingLevel, "low");

    const mainRequests: TranscriptContext[] = [];
    const workerRequests: TranscriptContext[] = [];
    mainProvider.setResponses([
      (context) => {
        mainRequests.push(context);
        return fauxAssistantMessage("main reply");
      },
    ]);
    workerProvider.setResponses([
      (context) => {
        workerRequests.push(context);
        return fauxAssistantMessage("worker reply");
      },
    ]);

    await conversationRuntime.prompt({
      event: {
        id: "worker-model-conversation-event",
        type: "message",
        source: "test",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "conversation request" }],
      },
      context: {},
    });
    const workerOutput = await workerRuntime.prompt({
      event: {
        id: "worker-model-worker-event",
        type: "worker.prompt",
        source: "worker",
        occurredAt: "2026-10-14T09:30:43.123Z",
        content: [{ type: "text", text: "worker request" }],
      },
      context: {},
    });

    assert.equal(mainRequests.length, 1);
    assert.equal(workerRequests.length, 1);
    assert.equal(workerOutput, "worker reply");
  } finally {
    conversationRuntime?.dispose();
    workerRuntime?.dispose();
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});

test("uses the main llm for worker sessions when workerLlm is not configured", async () => {
  await using temp = await createTempDir("klein-worker-model-fallback-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const sessions = new Map<string, AgentSession>();
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    sessionMode: "new",
    onSessionCreated(session, context) {
      sessions.set(context.sessionKey, session);
    },
  });

  let workerRuntime: Awaited<ReturnType<typeof factory.create>> | undefined;
  try {
    workerRuntime = await factory.create({ systemPrompt: "You are a worker." }, () => [], {
      role: { kind: "worker", workerId: "task-worker-fallback" },
      sessionKey: "task-worker-fallback",
    });

    const workerSession = sessions.get("task-worker-fallback");
    assert.equal(workerSession?.model?.provider, model.provider);
    assert.equal(workerSession?.model?.id, model.id);

    provider.setResponses([fauxAssistantMessage("main reply")]);
    const workerOutput = await workerRuntime.prompt({
      event: {
        id: "worker-fallback-event",
        type: "worker.prompt",
        source: "worker",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "worker request" }],
      },
      context: {},
    });
    assert.equal(workerOutput, "main reply");
  } finally {
    workerRuntime?.dispose();
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});
