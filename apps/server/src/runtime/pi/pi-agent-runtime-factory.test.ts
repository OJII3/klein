import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import test from "node:test";

import pino from "pino";
import { Type } from "typebox";

import { defineTool, ModelRuntime, type AgentSession } from "@earendil-works/pi-coding-agent";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  InMemoryCredentialStore,
} from "@earendil-works/pi-ai";
import { resolveUserEnvironment } from "@shared/io/user-environment";

import {
  makeWorkerStart,
  makeCodingSessionStart,
  makeSurfaceTool,
} from "./pi-agent-runtime-test-helpers";
import { createTempDir } from "../../testing/temp-dir";
import { createPiAgentFactory } from "./pi-agent-runtime";

test("runs linked-user workers in the sandbox workspace and owner workers in the host home", async () => {
  await using temp = await createTempDir("klein-user-workspace-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const sessionCwds: { sessionKey: string; cwd: string }[] = [];
  const sessionTools: { sessionKey: string; toolNames: string[] }[] = [];
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    sessionMode: "new",
    resolveBrowserDisplay: async () => ({ display: ":0" }),
    onSessionCreated(session, context) {
      sessionCwds.push({ sessionKey: context.sessionKey, cwd: session.sessionManager.getCwd() });
      sessionTools.push({
        sessionKey: context.sessionKey,
        toolNames: session.getAllTools().map((tool) => tool.name),
      });
    },
  });

  try {
    const conversation = await factory.create({ systemPrompt: "Conversation." }, () => [], {
      role: { kind: "conversation" },
      sessionKey: "conversation",
      accessScope: "user:123",
    });
    conversation.dispose();

    const linkedWorker = await factory.create({ systemPrompt: "Worker." }, () => [], {
      role: { kind: "worker", workerId: "linked-worker" },
      sessionKey: "linked-worker",
      accessScope: "user:123",
    });
    linkedWorker.dispose();

    const ownerWorker = await factory.create({ systemPrompt: "Worker." }, () => [], {
      role: { kind: "worker", workerId: "owner-worker" },
      sessionKey: "owner-worker",
      ownerFeaturesAllowed: true,
      accessScope: "owner:owner-user",
    });
    ownerWorker.dispose();

    const publicWorker = await factory.create({ systemPrompt: "Worker." }, () => [], {
      role: { kind: "worker", workerId: "public-worker" },
      sessionKey: "public-worker",
    });
    publicWorker.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }

  const workspaceDirectory = resolveUserEnvironment(temp.path, "123").workspaceDirectory;
  assert.equal(
    sessionCwds.find((session) => session.sessionKey === "linked-worker")?.cwd,
    workspaceDirectory,
  );
  assert.equal(
    sessionCwds.find((session) => session.sessionKey === "owner-worker")?.cwd,
    homedir(),
  );
  assert.equal(
    sessionCwds.find((session) => session.sessionKey === "conversation")?.cwd,
    process.cwd(),
  );
  assert.equal(
    sessionCwds.find((session) => session.sessionKey === "public-worker")?.cwd,
    process.cwd(),
  );
  assert.equal(existsSync(workspaceDirectory), true);
  assert.ok(
    sessionTools
      .find((session) => session.sessionKey === "linked-worker")
      ?.toolNames.includes("bash"),
  );
  assert.ok(
    sessionTools
      .find((session) => session.sessionKey === "owner-worker")
      ?.toolNames.includes("bash"),
  );
  assert.ok(
    !sessionTools
      .find((session) => session.sessionKey === "conversation")
      ?.toolNames.includes("bash"),
  );
  assert.ok(
    !sessionTools
      .find((session) => session.sessionKey === "public-worker")
      ?.toolNames.includes("bash"),
  );
});

test("appends worker delegation guidance to text conversation prompts based on owner permissions", async () => {
  await using temp = await createTempDir("klein-worker-prompt-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);

  const capturedPrompts: string[] = [];
  const createFactory = (permissions?: {
    readonly tools?: { readonly overrides?: Readonly<Record<string, "allow" | "owner" | "deny">> };
    readonly mcp?: { readonly servers?: Readonly<Record<string, "allow" | "owner" | "deny">> };
  }) =>
    createPiAgentFactory({
      agentDir: temp.path,
      characterName: "クライン",
      llm: { provider: model.provider, model: model.id },
      logger: pino({ level: "silent" }),
      modelRuntime,
      permissions,
      sessionMode: "new",
      resolveBrowserDisplay: async () => ({ display: ":0" }),
      onSessionCreated(session) {
        capturedPrompts.push(session.systemPrompt);
      },
    });

  try {
    const ownerRuntime = await createFactory().create(
      { systemPrompt: "Base prompt." },
      () => [makeSurfaceTool("discord_send"), makeWorkerStart()],
      {
        role: { kind: "conversation" },
        sessionKey: "owner-conv",
        ownerFeaturesAllowed: true,
        accessScope: "owner:owner-user",
      },
    );
    ownerRuntime.dispose();

    const publicRuntime = await createFactory().create(
      { systemPrompt: "Base prompt." },
      () => [makeSurfaceTool("discord_send"), makeWorkerStart()],
      { role: { kind: "conversation" }, sessionKey: "public-conv", ownerFeaturesAllowed: false },
    );
    publicRuntime.dispose();

    const voiceRuntime = await createFactory().create(
      { systemPrompt: "Base prompt." },
      () => [makeSurfaceTool("discord_speak"), makeWorkerStart()],
      { role: { kind: "conversation" }, sessionKey: "voice-conv", ownerFeaturesAllowed: false },
    );
    voiceRuntime.dispose();

    const restrictedOwnerRuntime = await createFactory({
      tools: { overrides: { coding_session_start: "deny" } },
      mcp: { servers: { agent_browser: "deny" } },
    }).create(
      { systemPrompt: "Base prompt." },
      () => [makeSurfaceTool("discord_send"), makeWorkerStart()],
      {
        role: { kind: "conversation" },
        sessionKey: "restricted-owner-conv",
        ownerFeaturesAllowed: true,
        accessScope: "owner:owner-user",
      },
    );
    restrictedOwnerRuntime.dispose();

    const ownerWorkerRuntime = await createFactory().create(
      { systemPrompt: "Worker prompt." },
      () => [makeCodingSessionStart()],
      {
        role: { kind: "worker", workerId: "task-owner" },
        sessionKey: "owner-worker",
        ownerFeaturesAllowed: true,
        accessScope: "owner:owner-user",
      },
    );
    ownerWorkerRuntime.dispose();

    const publicWorkerRuntime = await createFactory().create(
      { systemPrompt: "Worker prompt." },
      () => [],
      {
        role: { kind: "worker", workerId: "task-public" },
        sessionKey: "public-worker",
        ownerFeaturesAllowed: false,
      },
    );
    publicWorkerRuntime.dispose();

    const linkedWorkerRuntime = await createFactory().create(
      { systemPrompt: "Worker prompt." },
      () => [],
      {
        role: { kind: "worker", workerId: "task-linked" },
        sessionKey: "linked-worker",
        ownerFeaturesAllowed: false,
        accessScope: "user:member-user",
      },
    );
    linkedWorkerRuntime.dispose();

    const [
      ownerPrompt,
      publicPrompt,
      voicePrompt,
      restrictedOwnerPrompt,
      ownerWorkerPrompt,
      publicWorkerPrompt,
      linkedWorkerPrompt,
    ] = capturedPrompts;
    assert.ok(
      ownerPrompt &&
        publicPrompt &&
        voicePrompt &&
        restrictedOwnerPrompt &&
        ownerWorkerPrompt &&
        publicWorkerPrompt &&
        linkedWorkerPrompt,
    );
    assert.match(ownerPrompt, /## Workers \(`worker_start`\)/);
    assert.match(ownerPrompt, /agent-browser/);
    assert.match(ownerPrompt, /coding_session_start/);
    assert.match(ownerPrompt, /unsandboxed shell/);
    assert.doesNotMatch(ownerPrompt, /<name>(?:browser-use|coding-task|self-improvement)<\/name>/);
    assert.match(publicPrompt, /## Workers \(`worker_start`\)/);
    assert.match(publicPrompt, /This conversation does not have/);
    assert.doesNotMatch(publicPrompt, /<name>(?:browser-use|coding-task|self-improvement)<\/name>/);
    assert.doesNotMatch(voicePrompt, /## Workers \(`worker_start`\)/);
    assert.doesNotMatch(voicePrompt, /<name>(?:browser-use|coding-task|self-improvement)<\/name>/);
    assert.match(restrictedOwnerPrompt, /This conversation does not have/);
    assert.match(ownerWorkerPrompt, /<name>browser-use<\/name>/);
    assert.match(ownerWorkerPrompt, /<name>coding-task<\/name>/);
    assert.match(ownerWorkerPrompt, /<name>self-improvement<\/name>/);
    assert.match(ownerWorkerPrompt, /Use when a task needs repository work/);
    assert.doesNotMatch(ownerWorkerPrompt, /## Coding sessions/);
    assert.doesNotMatch(
      publicWorkerPrompt,
      /browser-use|coding-task|self-improvement|## Coding sessions/,
    );
    assert.match(linkedWorkerPrompt, /<name>browser-use<\/name>/);
    assert.doesNotMatch(linkedWorkerPrompt, /coding-task|self-improvement|## Coding sessions/);
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});

test("keeps deferred custom tools out of initial active tools and attaches watch declarations on demand", async () => {
  await using temp = await createTempDir("klein-deferred-tools-");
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
    watchToolCatalog: {
      tools: [
        {
          name: "fetch_content",
          description: "Fetch a URL as text.",
          inputSchema: {
            type: "object",
            properties: { url: { type: "string" } },
            required: ["url"],
          },
          async execute() {
            return { body: "ok" };
          },
        },
        {
          name: "github_api",
          audience: "owner",
          description: "Read-only GitHub API.",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
          },
          async execute() {
            return { ok: true };
          },
        },
      ],
    },
    resolveBrowserDisplay: async () => ({ display: ":0" }),
    onSessionCreated(session, options) {
      sessions.set(options.sessionKey, session);
    },
  });

  let reminderCalled = false;
  const makeDeferredTool = (name: string) =>
    defineTool({
      name,
      label: name,
      description: `Deferred tool ${name}`,
      exposure: "deferred",
      parameters: Type.Object({ value: Type.Optional(Type.String()) }),
      async execute(_toolCallId, params) {
        if (name === "reminder_add") reminderCalled = true;
        return {
          content: [{ type: "text", text: `${name}:${params.value ?? ""}` }],
          details: {},
        };
      },
    });

  try {
    const ownerRuntime = await factory.create(
      { systemPrompt: "Base prompt." },
      () => [
        makeSurfaceTool("discord_send"),
        makeDeferredTool("watch_add"),
        makeDeferredTool("watch_update"),
        makeDeferredTool("reminder_add"),
      ],
      {
        role: { kind: "conversation" },
        sessionKey: "owner-deferred",
        ownerFeaturesAllowed: true,
        accessScope: "owner:owner-user",
      },
    );
    const ownerSession = sessions.get("owner-deferred");
    assert.ok(ownerSession);

    const initialActive = ownerSession.getActiveToolNames();
    assert.equal(initialActive.includes("discord_send"), true);
    assert.equal(initialActive.includes("tool_search"), true);
    assert.equal(initialActive.includes("codemode"), true);
    assert.equal(initialActive.includes("watch_add"), false);
    assert.equal(initialActive.includes("watch_update"), false);
    assert.equal(initialActive.includes("reminder_add"), false);
    assert.doesNotMatch(ownerSession.systemPrompt, /declare const tools/);
    assert.doesNotMatch(ownerSession.systemPrompt, /github_api/);

    const observedActiveTools: string[][] = [];
    const seenWatchDescriptions: string[] = [];
    provider.setResponses([
      () => {
        observedActiveTools.push(ownerSession.getActiveToolNames());
        return fauxAssistantMessage([
          fauxToolCall("tool_search", { query: "watch_add watch_update" }),
        ]);
      },
      () => {
        observedActiveTools.push(ownerSession.getActiveToolNames());
        for (const tool of ownerSession.getAllTools()) {
          if (tool.name === "watch_add" || tool.name === "watch_update") {
            seenWatchDescriptions.push(tool.description);
          }
        }
        return fauxAssistantMessage([
          fauxToolCall("codemode", { code: 'return await tools.reminder_add({ value: "hi" });' }),
        ]);
      },
      fauxAssistantMessage([fauxToolCall("discord_send", { content: "done" })]),
      fauxAssistantMessage("Sent a message to Discord."),
    ]);

    await ownerRuntime.prompt({
      event: {
        id: "ev-deferred-1",
        type: "discord.message",
        source: "discord",
        content: [{ type: "text", text: "set a watch" }],
        occurredAt: "2026-12-10T00:00:00.000Z",
      },
      context: {},
    });

    assert.equal(observedActiveTools[0]?.includes("watch_add"), false);
    assert.equal(observedActiveTools[1]?.includes("watch_add"), true);
    assert.equal(observedActiveTools[1]?.includes("watch_update"), true);
    assert.equal(reminderCalled, true);
    assert.equal(seenWatchDescriptions.length, 2);
    for (const description of seenWatchDescriptions) {
      assert.match(description, /declare const tools/);
      assert.match(description, /fetch_content/);
      assert.match(description, /github_api/);
    }
    ownerRuntime.dispose();

    const publicRuntime = await factory.create(
      { systemPrompt: "Base prompt." },
      () => [makeSurfaceTool("discord_send"), makeDeferredTool("watch_add")],
      {
        role: { kind: "conversation" },
        sessionKey: "public-deferred",
        ownerFeaturesAllowed: false,
      },
    );
    const publicSession = sessions.get("public-deferred");
    assert.ok(publicSession);
    const publicWatchAdd = publicSession.getAllTools().find((tool) => tool.name === "watch_add");
    assert.ok(publicWatchAdd);
    assert.match(publicWatchAdd.description, /fetch_content/);
    assert.doesNotMatch(publicWatchAdd.description, /github_api/);
    publicRuntime.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});
