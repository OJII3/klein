import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  fauxAssistantMessage,
  fauxProvider,
  InMemoryCredentialStore,
  type Api,
  type AssistantMessage,
  type Context,
  type Model,
  type ModelsSimpleStreamOptions,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";

import { createLogger } from "@app/logger";
import { createTempDir } from "../../testing/temp-dir";
import { PiStandaloneSessionRunner, standaloneSessionDir } from "./pi-standalone-session-runner";
import { resolveConfiguredModel } from "./pi-model-runtime";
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

test("standalone sessions reject silent tools", async () => {
  const runner = new PiStandaloneSessionRunner({
    agentDir: "/tmp/klein-agent",
    logger,
    modelRuntime: await createTestModelRuntime(),
  });

  await assert.rejects(
    runner.createSession({
      cwd: "/tmp",
      model: resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash"),
      sessionId: "user-memory-2",
      systemPrompt: "system",
      toolNames: [],
      tools: [{ ...createStubToolDefinition({ name: "discord_silent" }), silent: true }],
    }),
    /standalone agent role may not use the silent tool discord_silent/,
  );
});

test("advertises the given skill directories and drops the excluded skills", async () => {
  await using temp = await createTempDir("klein-pi-skills-");
  const skillsDirectory = join(temp.path, "skills");
  await writeSkill(join(skillsDirectory, "repo-skill"), "repo-skill", "Repository workflow.");
  await writeSkill(join(skillsDirectory, "coding-task"), "coding-task", "Coding workflow.");

  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const transcripts: string[] = [];
  provider.setResponses([
    (context) => {
      transcripts.push(JSON.stringify(context.messages));
      return fauxAssistantMessage("ok");
    },
  ]);
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const runner = new PiStandaloneSessionRunner({ agentDir: temp.path, logger, modelRuntime });
  const session = await runner.createSession({
    cwd: temp.path,
    model: provider.getModel(),
    sessionId: "coding-1",
    toolNames: ["read"],
    tools: [],
    skillPaths: [skillsDirectory],
    excludedSkillNames: new Set(["coding-task"]),
  });

  try {
    await session.prompt("hello");
  } finally {
    session.dispose();
  }

  const transcript = transcripts[0] ?? "";
  assert.match(transcript, /<available_skills>/);
  assert.match(transcript, /<name>repo-skill<\/name>/);
  assert.doesNotMatch(transcript, /coding-task/);
});

test("ignores project Pi settings when creating a standalone session", async () => {
  await using temp = await createTempDir("klein-pi-standalone-settings-");
  const workspace = join(temp.path, "workspace");
  const agentDir = join(temp.path, "agent");
  await mkdir(agentDir, { recursive: true });
  await mkdir(join(workspace, ".pi"), { recursive: true });
  await writeFile(
    join(workspace, ".pi", "settings.json"),
    JSON.stringify({ httpIdleTimeoutMs: "invalid" }),
    "utf8",
  );
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const runner = new PiStandaloneSessionRunner({ agentDir, logger, modelRuntime });
  const session = await runner.createSession({
    cwd: workspace,
    model: provider.getModel(),
    sessionId: "settings-parity",
    toolNames: ["read"],
    tools: [],
  });

  try {
    await session.prompt("hello");
  } finally {
    session.dispose();
  }
});

test("sends the session header for a one-shot completion", async () => {
  const message = assistantMessage();
  let receivedModel: Model<Api> | undefined;
  const receivedOptions: { maxTokens?: number; sessionId?: string }[] = [];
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
  });

  const response = await runner.createCompleter("memory-session")(
    resolveConfiguredModel("opencode-go", "deepseek-v4.1-flash"),
    { messages: [], systemPrompt: "system" },
    { maxTokens: 100 },
  );

  assert.equal(response, message);
  assert.equal(receivedModel?.headers?.["x-opencode-session"], "memory-session");
  assert.equal(receivedOptions[0]?.maxTokens, 100);
  assert.equal(receivedOptions[0]?.sessionId, "memory-session");
});

async function writeSkill(directory: string, name: string, description: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`,
    "utf8",
  );
}
