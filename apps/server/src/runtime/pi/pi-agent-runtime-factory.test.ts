import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import pino from "pino";
import { Type } from "typebox";

import {
  defineTool,
  ModelRuntime,
  type AgentSession,
  type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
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
import { createStubExtensionToolContext, createStubToolDefinition } from "./pi-test-helpers";
import { createTempDir } from "../../testing/temp-dir";
import { createPiAgentFactory } from "./pi-agent-runtime";
import { WORKER_CONTEXT_WINDOW_TOKENS } from "./pi-agent-factory";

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

    const bystanderWorker = await factory.create({ systemPrompt: "Worker." }, () => [], {
      role: { kind: "worker", workerId: "bystander-worker" },
      sessionKey: "bystander-worker",
      ownerFeaturesAllowed: false,
      accessScope: "owner:owner-user",
    });
    bystanderWorker.dispose();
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
  assert.equal(
    sessionCwds.find((session) => session.sessionKey === "bystander-worker")?.cwd,
    process.cwd(),
  );
  assert.equal(existsSync(workspaceDirectory), true);
  assert.ok(
    sessionTools
      .find((session) => session.sessionKey === "linked-worker")
      ?.toolNames.includes("bash"),
  );
  assert.equal(
    sessionTools
      .find((session) => session.sessionKey === "bystander-worker")
      ?.toolNames.includes("bash"),
    false,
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

test("wires the eval feedback extension only into Discord conversation sessions", async () => {
  await using temp = await createTempDir("klein-eval-wiring-");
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
  const observed: { sessionKey: string; ownerFeaturesAllowed?: boolean }[] = [];
  const evalFeedbackObserver = {
    createExtension(context: {
      sessionKey: string;
      ownerFeaturesAllowed?: boolean;
    }): ExtensionFactory {
      observed.push(context);
      return (pi) => {
        pi.registerTool(
          defineTool({
            name: "eval_feedback_marker",
            label: "Eval Feedback Marker",
            description: "Marker tool for the eval feedback extension test",
            parameters: Type.Object({}),
            async execute() {
              return { content: [{ type: "text", text: "ok" }], details: {} };
            },
          }),
        );
      };
    },
  };
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    sessionMode: "new",
    evalFeedbackObserver,
    resolveBrowserDisplay: async () => ({ display: ":0" }),
    onSessionCreated(session, options) {
      sessions.set(options.sessionKey, session);
    },
  });

  try {
    const conversation = await factory.create({ systemPrompt: "Conversation." }, () => [], {
      role: { kind: "conversation" },
      sessionKey: "discord-channel:ch-1",
      ownerFeaturesAllowed: true,
      accessScope: "owner:owner-user",
    });
    conversation.dispose();

    const voice = await factory.create({ systemPrompt: "Voice." }, () => [], {
      role: { kind: "conversation" },
      sessionKey: "discord-voice:guild:channel:voice-1",
    });
    voice.dispose();

    const worker = await factory.create({ systemPrompt: "Worker." }, () => [], {
      role: { kind: "worker", workerId: "worker-1" },
      sessionKey: "worker-1",
    });
    worker.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }

  const conversationSession = sessions.get("discord-channel:ch-1");
  const voiceSession = sessions.get("discord-voice:guild:channel:voice-1");
  const workerSession = sessions.get("worker-1");
  assert.ok(conversationSession);
  assert.ok(voiceSession);
  assert.ok(workerSession);
  assert.ok(conversationSession.getActiveToolNames().includes("eval_feedback_marker"));
  assert.equal(voiceSession.getActiveToolNames().includes("eval_feedback_marker"), false);
  assert.equal(workerSession.getActiveToolNames().includes("eval_feedback_marker"), false);
  assert.deepEqual(observed, [{ sessionKey: "discord-channel:ch-1", ownerFeaturesAllowed: true }]);
});

test("overrides read with the restricted skills reader and keeps it authorized", async () => {
  await using temp = await createTempDir("klein-restricted-read-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const skillsDirectory = join(temp.path, "skills");
  const outsideFile = join(temp.path, "outside.md");
  await mkdir(join(skillsDirectory, "demo"), { recursive: true });
  await writeFile(join(skillsDirectory, "demo", "SKILL.md"), "line 1\nline 2", "utf8");
  await writeFile(outsideFile, "secret", "utf8");

  let session: AgentSession | undefined;
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    permissions: { tools: { overrides: { read: "deny" } } },
    sessionMode: "new",
    skillsDirectories: [skillsDirectory],
    resolveBrowserDisplay: async () => ({ display: ":0" }),
    onSessionCreated(created) {
      session = created;
    },
  });

  try {
    const runtime = await factory.create({ systemPrompt: "Base prompt." }, () => [], {
      role: { kind: "conversation" },
      sessionKey: "restricted-read",
      ownerFeaturesAllowed: true,
      accessScope: "owner:owner-user",
    });
    runtime.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }

  assert.ok(session);
  assert.ok(session.getActiveToolNames().includes("read"));
  const read = session.getToolDefinition("read");
  assert.ok(read);
  assert.match(read.description, /configured skills directories/u);
  assert.match(read.promptSnippet ?? "", /skill's SKILL\.md and references/u);
  assert.deepEqual(read.promptGuidelines, [
    "Use read only for files under the configured skills directories.",
  ]);
  const ctx = createStubExtensionToolContext();
  const result = await read.execute("call", { path: "demo/SKILL.md" }, undefined, undefined, ctx);
  const text = result.content[0]?.type === "text" ? result.content[0].text : "";
  assert.equal(text, "line 1\nline 2");
  await assert.rejects(
    read.execute("call", { path: outsideFile }, undefined, undefined, ctx),
    /Skill file is not readable/u,
  );
});

test("hides and blocks the worker bash tool when permissions deny bash", async () => {
  await using temp = await createTempDir("klein-worker-bash-deny-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);

  let session: AgentSession | undefined;
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    permissions: { tools: { overrides: { bash: "deny" } } },
    sessionMode: "new",
    resolveBrowserDisplay: async () => ({ display: ":0" }),
    onSessionCreated(created) {
      session = created;
    },
  });

  try {
    const runtime = await factory.create({ systemPrompt: "Worker prompt." }, () => [], {
      role: { kind: "worker", workerId: "denied-bash-worker" },
      sessionKey: "denied-bash-worker",
      ownerFeaturesAllowed: true,
      accessScope: "owner:owner-user",
    });
    runtime.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }

  assert.ok(session);
  assert.equal(session.getActiveToolNames().includes("bash"), false);
  const bash = session.getToolDefinition("bash");
  assert.ok(bash);
  await assert.rejects(
    async () =>
      bash.execute(
        "call",
        { command: "echo blocked" },
        undefined,
        undefined,
        createStubExtensionToolContext(),
      ),
    /not permitted/u,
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

test("rejects silent tools for non-conversation roles", async () => {
  await using temp = await createTempDir("klein-silent-tool-role-");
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
    resolveBrowserDisplay: async () => ({ display: ":0" }),
  });

  try {
    await assert.rejects(
      factory.create(
        { systemPrompt: "Worker prompt." },
        () => [{ ...createStubToolDefinition({ name: "discord_silent" }), silent: true }],
        {
          role: { kind: "worker", workerId: "silent-worker" },
          sessionKey: "silent-worker",
        },
      ),
      /worker agent role may not use the silent tool discord_silent/,
    );
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
});

test("caps worker context windows while honoring the conversation ratio and smaller windows", async () => {
  await using temp = await createTempDir("klein-worker-context-window-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({
    provider: "faux-context-window",
    models: [
      {
        id: "huge-model",
        reasoning: true,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_000_000,
        maxTokens: 32_000,
      },
      {
        id: "small-model",
        reasoning: true,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 65_536,
        maxTokens: 8_192,
      },
    ],
    tokensPerSecond: 100_000,
  });
  const hugeModel = provider.getModel("huge-model");
  const smallModel = provider.getModel("small-model");
  assert.ok(hugeModel);
  assert.ok(smallModel);
  assert.ok(hugeModel.contextWindow > WORKER_CONTEXT_WINDOW_TOKENS);
  assert.ok(smallModel.contextWindow < WORKER_CONTEXT_WINDOW_TOKENS);
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);

  const sessions: { sessionKey: string; session: AgentSession }[] = [];
  const createFactory = (workerModelId: string) =>
    createPiAgentFactory({
      agentDir: temp.path,
      characterName: "クライン",
      llm: { provider: hugeModel.provider, model: hugeModel.id, contextWindowRatio: 0.5 },
      workerLlm: { provider: hugeModel.provider, model: workerModelId },
      logger: pino({ level: "silent" }),
      modelRuntime,
      sessionMode: "new",
      resolveBrowserDisplay: async () => ({ display: ":0" }),
      onSessionCreated(session, context) {
        sessions.push({ sessionKey: context.sessionKey, session });
      },
    });

  let originalWorkerSessionId: string | undefined;
  try {
    const conversationRuntime = await createFactory("huge-model").create(
      { systemPrompt: "Conversation." },
      () => [],
      { role: { kind: "conversation" }, sessionKey: "conversation-ratio" },
    );
    conversationRuntime.dispose();

    const hugeWorkerRuntime = await createFactory("huge-model").create(
      { systemPrompt: "Worker." },
      () => [],
      { role: { kind: "worker", workerId: "worker-huge" }, sessionKey: "worker-huge" },
    );
    const originalWorkerSession = sessions.find(
      (entry) => entry.sessionKey === "worker-huge",
    )?.session;
    assert.ok(originalWorkerSession);
    originalWorkerSessionId = originalWorkerSession.sessionManager.getSessionId();
    originalWorkerSession.sessionManager.appendMessage({
      role: "user",
      content: "persist the worker session",
      timestamp: Date.now(),
    });
    hugeWorkerRuntime.dispose();

    const resumedWorkerRuntime = await createFactory("huge-model").create(
      { systemPrompt: "Worker." },
      () => [],
      {
        role: { kind: "worker", workerId: "worker-huge" },
        sessionKey: "worker-huge",
        resumeSession: true,
      },
    );
    resumedWorkerRuntime.dispose();

    const smallWorkerRuntime = await createFactory("small-model").create(
      { systemPrompt: "Worker." },
      () => [],
      { role: { kind: "worker", workerId: "worker-small" }, sessionKey: "worker-small" },
    );
    smallWorkerRuntime.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }

  const conversationSession = sessions.find(
    (entry) => entry.sessionKey === "conversation-ratio",
  )?.session;
  const hugeWorkerSessions = sessions.filter((entry) => entry.sessionKey === "worker-huge");
  const smallWorkerSession = sessions.find((entry) => entry.sessionKey === "worker-small")?.session;
  assert.ok(conversationSession);
  assert.ok(smallWorkerSession);
  assert.equal(hugeWorkerSessions.length, 2);
  assert.equal(conversationSession.model?.contextWindow, Math.floor(hugeModel.contextWindow * 0.5));
  for (const { session } of hugeWorkerSessions) {
    assert.equal(session.model?.contextWindow, WORKER_CONTEXT_WINDOW_TOKENS);
  }
  assert.equal(
    hugeWorkerSessions[1]?.session.sessionManager.getSessionId(),
    originalWorkerSessionId,
  );
  assert.equal(smallWorkerSession.model?.contextWindow, smallModel.contextWindow);
  assert.equal(
    modelRuntime.getModel(hugeModel.provider, hugeModel.id)?.contextWindow,
    hugeModel.contextWindow,
  );
  assert.equal(provider.getModel(hugeModel.id)?.contextWindow, hugeModel.contextWindow);
});

test("caps a worker's context window even when llm.worker is not configured", async () => {
  await using temp = await createTempDir("klein-worker-context-fallback-");
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const provider = fauxProvider({
    provider: "faux-worker-fallback",
    models: [
      {
        id: "huge-model",
        reasoning: true,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_000_000,
        maxTokens: 32_000,
      },
    ],
    tokensPerSecond: 100_000,
  });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const sessions: { sessionKey: string; session: AgentSession }[] = [];
  const factory = createPiAgentFactory({
    agentDir: temp.path,
    characterName: "クライン",
    llm: { provider: model.provider, model: model.id },
    logger: pino({ level: "silent" }),
    modelRuntime,
    sessionMode: "new",
    resolveBrowserDisplay: async () => ({ display: ":0" }),
    onSessionCreated(session, context) {
      sessions.push({ sessionKey: context.sessionKey, session });
    },
  });

  try {
    const workerRuntime = await factory.create({ systemPrompt: "Worker." }, () => [], {
      role: { kind: "worker", workerId: "worker-fallback" },
      sessionKey: "worker-fallback",
    });
    workerRuntime.dispose();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }

  const workerSession = sessions.find((entry) => entry.sessionKey === "worker-fallback")?.session;
  assert.ok(workerSession);
  assert.equal(workerSession.model?.contextWindow, WORKER_CONTEXT_WINDOW_TOKENS);
});
