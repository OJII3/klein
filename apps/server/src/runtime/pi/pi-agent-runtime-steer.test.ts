import assert from "node:assert/strict";
import test from "node:test";

import pino from "pino";
import { Type } from "typebox";

import { defineTool, ModelRuntime, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  InMemoryCredentialStore,
} from "@earendil-works/pi-ai";

import { createSessionManagerStub } from "./pi-agent-runtime-test-helpers";
import { createTempDir } from "../../testing/temp-dir";
import { createPiAgentFactory, PiAgentRuntime } from "./pi-agent-runtime";
import { createPiEventPrompt } from "./pi-event-prompt";
import { createStubPiRuntimeSession } from "./pi-test-helpers";

test("keeps queued prompt turns from overwriting the active turn requester", async () => {
  const observedRequesters: Array<string | undefined> = [];
  let releaseFirstPrompt!: () => void;
  let notifyFirstStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => {
    notifyFirstStarted = resolve;
  });
  const firstPromptGate = new Promise<void>((resolve) => {
    releaseFirstPrompt = resolve;
  });
  const turnState: { requesterId?: string } = {};
  let callIndex = 0;
  const runtime = new PiAgentRuntime(
    createStubPiRuntimeSession({
      sessionManager: createSessionManagerStub(),
      async prompt() {
        const current = callIndex;
        callIndex += 1;
        if (current === 0) {
          notifyFirstStarted();
          await firstPromptGate;
        }
        observedRequesters.push(turnState.requesterId);
      },
    }),
    undefined,
    undefined,
    undefined,
    undefined,
    "none",
    turnState,
  );

  const first = runtime.prompt({
    event: {
      id: "event-1",
      type: "discord.message",
      source: "discord",
      occurredAt: "2026-10-14T09:30:42.123Z",
      content: [{ type: "text", text: "first" }],
    },
    context: { requesterId: "user-1" },
  });
  await firstStarted;
  const second = runtime.prompt({
    event: {
      id: "event-2",
      type: "discord.message",
      source: "discord",
      occurredAt: "2026-10-14T09:30:43.123Z",
      content: [{ type: "text", text: "second" }],
    },
    context: { requesterId: "user-2" },
  });

  assert.equal(turnState.requesterId, "user-1");
  releaseFirstPrompt();
  await Promise.all([first, second]);

  assert.deepEqual(observedRequesters, ["user-1", "user-2"]);
  assert.equal(turnState.requesterId, undefined);
  runtime.dispose();
});

test("keeps pending steered requester context when a prompt finishes", async () => {
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  let notifyPromptStarted!: () => void;
  const promptStarted = new Promise<void>((resolve) => {
    notifyPromptStarted = resolve;
  });
  let releasePrompt!: () => void;
  const promptGate = new Promise<void>((resolve) => {
    releasePrompt = resolve;
  });
  const turnState: { requesterId?: string } = {};
  const runtime = new PiAgentRuntime(
    createStubPiRuntimeSession({
      sessionManager: createSessionManagerStub(),
      isStreaming: true,
      subscribe(handler) {
        listener = handler;
        return () => {
          listener = undefined;
        };
      },
      async prompt() {
        notifyPromptStarted();
        await promptGate;
      },
    }),
    undefined,
    undefined,
    undefined,
    undefined,
    "none",
    turnState,
  );

  const firstEvent = {
    id: "event-1",
    type: "discord.message",
    source: "discord",
    occurredAt: "2026-10-14T09:30:42.123Z",
    content: [{ type: "text" as const, text: "first" }],
  };
  const steerEvent = {
    id: "event-2",
    type: "discord.message",
    source: "discord",
    occurredAt: "2026-10-14T09:30:43.123Z",
    content: [{ type: "text" as const, text: "second" }],
  };
  const first = runtime.prompt({ event: firstEvent, context: { requesterId: "user-1" } });
  await promptStarted;
  await runtime.steer({ event: steerEvent, context: { requesterId: "user-2" } });
  assert.equal(turnState.requesterId, "user-1");

  releasePrompt();
  await first;
  assert.equal(turnState.requesterId, undefined);

  const steerText = createPiEventPrompt(steerEvent).text;
  listener?.({
    type: "message_start",
    message: { role: "user", content: steerText, timestamp: 1 },
  });
  assert.equal(turnState.requesterId, "user-2");
  runtime.dispose();
});

test("assigns requester context per concurrent steered input", async () => {
  let listener: ((event: AgentSessionEvent) => void) | undefined;
  let notifyPromptStarted!: () => void;
  const promptStarted = new Promise<void>((resolve) => {
    notifyPromptStarted = resolve;
  });
  let releasePrompt!: () => void;
  const promptGate = new Promise<void>((resolve) => {
    releasePrompt = resolve;
  });
  const turnState: { requesterId?: string } = {};
  const runtime = new PiAgentRuntime(
    createStubPiRuntimeSession({
      sessionManager: createSessionManagerStub(),
      isStreaming: true,
      subscribe(handler) {
        listener = handler;
        return () => {
          listener = undefined;
        };
      },
      async prompt() {
        notifyPromptStarted();
        await promptGate;
      },
    }),
    undefined,
    undefined,
    undefined,
    undefined,
    "none",
    turnState,
  );

  const promptEvent = {
    id: "event-1",
    type: "discord.message",
    source: "discord",
    occurredAt: "2026-10-14T09:30:42.123Z",
    content: [{ type: "text" as const, text: "first" }],
  };
  const firstSteerEvent = {
    id: "event-2",
    type: "discord.message",
    source: "discord",
    occurredAt: "2026-10-14T09:30:43.123Z",
    content: [{ type: "text" as const, text: "second" }],
  };
  const secondSteerEvent = {
    id: "event-3",
    type: "discord.message",
    source: "discord",
    occurredAt: "2026-10-14T09:30:44.123Z",
    content: [{ type: "text" as const, text: "third" }],
  };
  const first = runtime.prompt({ event: promptEvent, context: { requesterId: "user-1" } });
  await promptStarted;
  await Promise.all([
    runtime.steer({ event: firstSteerEvent, context: { requesterId: "user-2" } }),
    runtime.steer({ event: secondSteerEvent, context: { requesterId: "user-3" } }),
  ]);

  for (const [event, requesterId] of [
    [firstSteerEvent, "user-2"],
    [secondSteerEvent, "user-3"],
  ] as const) {
    listener?.({
      type: "message_start",
      message: { role: "user", content: createPiEventPrompt(event).text, timestamp: 1 },
    });
    assert.equal(turnState.requesterId, requesterId);
  }

  releasePrompt();
  await first;
  runtime.dispose();
});

test("dispose is idempotent and rejects later or queued work without running it", async () => {
  let notifyPromptStarted!: () => void;
  const promptStarted = new Promise<void>((resolve) => {
    notifyPromptStarted = resolve;
  });
  let releasePrompt!: () => void;
  const promptGate = new Promise<void>((resolve) => {
    releasePrompt = resolve;
  });
  let promptCalls = 0;
  let abortCalls = 0;
  let disposeCalls = 0;
  let onDisposeCalls = 0;
  const session = createStubPiRuntimeSession({
    sessionManager: createSessionManagerStub(),
    async prompt() {
      promptCalls += 1;
      notifyPromptStarted();
      await promptGate;
    },
    async abort() {
      abortCalls += 1;
      releasePrompt();
    },
    dispose() {
      disposeCalls += 1;
    },
  });
  const runtime = new PiAgentRuntime(session, undefined, undefined, undefined, () => {
    onDisposeCalls += 1;
  });
  const turn = {
    event: {
      id: "event-1",
      type: "discord.message",
      source: "discord",
      occurredAt: "2026-10-14T09:30:42.123Z",
      content: [{ type: "text" as const, text: "hello" }],
    },
    context: { requesterId: "user-1" },
  };

  const first = runtime.prompt(turn);
  await promptStarted;
  const queued = runtime.prompt({ ...turn, event: { ...turn.event, id: "event-2" } });
  runtime.dispose();
  runtime.dispose();

  assert.equal(abortCalls, 1);
  assert.equal(disposeCalls, 1);
  assert.equal(onDisposeCalls, 1);
  await assert.rejects(queued, /disposed/u);
  await Promise.allSettled([first]);
  assert.equal(promptCalls, 1);

  await assert.rejects(() => runtime.prompt(turn), /disposed/u);
  await assert.rejects(() => runtime.steer(turn), /disposed/u);
  await assert.rejects(() => runtime.markInterrupted("event-1"), /disposed/u);
  await assert.rejects(() => runtime.compactForHandoff(), /disposed/u);
});

test("updates requesterId only when a steered message begins its turn", async () => {
  await using temp = await createTempDir("klein-steer-requester-");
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

  let getRequesterId!: () => string | undefined;
  let notifyFirstToolStarted!: () => void;
  let releaseFirstTool!: () => void;
  const firstToolStarted = new Promise<void>((resolve) => {
    notifyFirstToolStarted = resolve;
  });
  const firstToolGate = new Promise<void>((resolve) => {
    releaseFirstTool = resolve;
  });
  const requestersObservedInTool: Array<{ label: string; requesterId: string | undefined }> = [];

  const runtime = await factory.create(
    { systemPrompt: "Call probe_requester.", toolNames: ["probe_requester"] },
    (toolContext) => {
      getRequesterId = toolContext.requesterId;
      return [
        defineTool({
          name: "probe_requester",
          label: "Probe Requester",
          description: "Records the active requester id",
          parameters: Type.Object({ label: Type.String() }),
          async execute(_toolCallId, params) {
            requestersObservedInTool.push({
              label: params.label,
              requesterId: toolContext.requesterId(),
            });
            if (params.label === "first") {
              notifyFirstToolStarted();
              await firstToolGate;
              requestersObservedInTool.push({
                label: "first-after-steer-call",
                requesterId: toolContext.requesterId(),
              });
            }
            return {
              content: [{ type: "text", text: "ok" }],
              details: {},
            };
          },
        }),
      ];
    },
    { role: { kind: "conversation" }, sessionKey: "steer-requester" },
  );

  try {
    provider.setResponses([
      fauxAssistantMessage([fauxToolCall("probe_requester", { label: "first" })]),
      fauxAssistantMessage([fauxToolCall("probe_requester", { label: "second" })]),
      fauxAssistantMessage([fauxToolCall("probe_requester", { label: "third-event" })]),
      fauxAssistantMessage("done"),
    ]);

    const processing = runtime.prompt({
      event: {
        id: "turn-1",
        type: "discord.message",
        source: "discord",
        occurredAt: "2026-10-14T09:30:42.123Z",
        content: [{ type: "text", text: "first message" }],
      },
      context: { requesterId: "user-1" },
    });

    await firstToolStarted;
    const steer = runtime.steer?.bind(runtime);
    assert.ok(steer);
    await steer({
      event: {
        id: "turn-2",
        type: "discord.message",
        source: "discord",
        occurredAt: "2026-10-14T09:30:43.123Z",
        content: [{ type: "text", text: "second message" }],
      },
      context: { requesterId: "user-2" },
    });
    assert.equal(getRequesterId(), "user-1");

    releaseFirstTool();
    await processing;

    assert.deepEqual(requestersObservedInTool, [
      { label: "first", requesterId: "user-1" },
      { label: "first-after-steer-call", requesterId: "user-1" },
      { label: "second", requesterId: "user-2" },
      { label: "third-event", requesterId: "user-2" },
    ]);
    assert.equal(getRequesterId(), undefined);

    let notifyEventToolStarted!: () => void;
    let releaseEventTool!: () => void;
    const eventToolStarted = new Promise<void>((resolve) => {
      notifyEventToolStarted = resolve;
    });
    const eventToolGate = new Promise<void>((resolve) => {
      releaseEventTool = resolve;
    });
    const eventSteerRequesters: Array<{ label: string; requesterId: string | undefined }> = [];

    const runtime2 = await factory.create(
      { systemPrompt: "Call probe_requester.", toolNames: ["probe_requester"] },
      (toolContext) => [
        defineTool({
          name: "probe_requester",
          label: "Probe Requester",
          description: "Records the active requester id",
          parameters: Type.Object({ label: Type.String() }),
          async execute(_toolCallId, params) {
            eventSteerRequesters.push({
              label: params.label,
              requesterId: toolContext.requesterId(),
            });
            if (params.label === "first") {
              notifyEventToolStarted();
              await eventToolGate;
            }
            return { content: [{ type: "text", text: "ok" }], details: {} };
          },
        }),
      ],
      { role: { kind: "conversation" }, sessionKey: "steer-requester-clear" },
    );

    try {
      provider.setResponses([
        fauxAssistantMessage([fauxToolCall("probe_requester", { label: "first" })]),
        fauxAssistantMessage([fauxToolCall("probe_requester", { label: "after-steer-event" })]),
        fauxAssistantMessage("done"),
      ]);
      const p2 = runtime2.prompt({
        event: {
          id: "turn-a",
          type: "discord.message",
          source: "discord",
          occurredAt: "2026-10-14T09:30:44.123Z",
          content: [{ type: "text", text: "user message" }],
        },
        context: { requesterId: "user-1" },
      });
      await eventToolStarted;
      const steer2 = runtime2.steer?.bind(runtime2);
      assert.ok(steer2);
      await steer2({
        event: {
          id: "turn-b",
          type: "reminder.due",
          source: "reminder",
          occurredAt: "2026-10-14T09:30:45.123Z",
          content: [{ type: "text", text: "reminder" }],
        },
        context: {},
      });
      releaseEventTool();
      await p2;

      assert.deepEqual(eventSteerRequesters, [
        { label: "first", requesterId: "user-1" },
        { label: "after-steer-event", requesterId: undefined },
      ]);
    } finally {
      runtime2.dispose();
    }
  } finally {
    runtime.dispose();
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});
