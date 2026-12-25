import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import pino from "pino";

import type {
  AgentCreationOptions,
  AgentFactory,
  AgentToolContext,
} from "@agents/core/agent-factory";
import type { AgentRuntime } from "@agents/core/agent-runtime";
import type { AgentTurn } from "@agents/core/agent-turn";
import { fauxProvider, InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { TaskCoordinator } from "@shared/contracts/task-coordinator";
import type { WorkerStartInput } from "@shared/contracts/worker-control";
import { createWorkerRuntime } from "./bootstrap-worker";
import {
  PiStandaloneSessionRunner,
  type PiSessionOptions,
} from "@runtime/pi/pi-standalone-session-runner";
import {
  createStubExtensionToolContext,
  getRegisteredToolDefinition,
  loadTestExtension,
} from "@runtime/pi/pi-test-helpers";
import { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import { QuickJsWatchCheckRunner } from "@modules/scheduling/infrastructure/quickjs-watch-check-runner";
import { createTempDir } from "../testing/temp-dir";

interface CapturedWorker {
  readonly options: AgentCreationOptions;
  readonly toolNames: readonly string[];
  readonly tools: readonly unknown[];
}

interface ExecutableTool {
  readonly name: string;
  execute(
    toolCallId: string,
    params: unknown,
    signal?: AbortSignal,
    onUpdate?: unknown,
    context?: unknown,
  ): Promise<unknown>;
}

function isExecutableTool(value: unknown): value is ExecutableTool {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    typeof value.name === "string" &&
    "execute" in value &&
    typeof value.execute === "function"
  );
}

async function createHarness(
  agentDir: string,
  stateDir: string,
  harnessOptions: {
    readonly environment?: Readonly<Record<string, string | undefined>>;
    readonly captureCodingSessions?: PiSessionOptions[];
  } = {},
) {
  const captured: CapturedWorker[] = [];
  const prompts: string[] = [];
  const taskCoordinator = new TaskCoordinator();
  const provider = fauxProvider({ tokensPerSecond: 100_000 });
  const model = provider.getModel();
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(provider.provider);
  const logger = pino({ level: "silent" });
  const factory: AgentFactory = {
    async create(_definition, createTools, options): Promise<AgentRuntime> {
      const toolContext: AgentToolContext = { requesterId: () => undefined };
      const tools = createTools(toolContext);
      captured.push({ options, toolNames: tools.map((tool) => tool.name), tools });
      return {
        async prompt(turn: AgentTurn) {
          prompts.push(
            turn.event.content
              .filter((block) => block.type === "text")
              .map((block) => block.text)
              .join("\n"),
          );
          return "done";
        },
        dispose() {},
      };
    },
  };
  const sessionRunner = new PiStandaloneSessionRunner({
    agentDir,
    logger,
    modelRuntime,
  });
  if (harnessOptions.captureCodingSessions) {
    sessionRunner.createSession = async (sessionOptions) => {
      harnessOptions.captureCodingSessions?.push(sessionOptions);
      return {
        async prompt() {
          return "ok";
        },
        dispose() {},
      };
    };
  }
  const runtime = await createWorkerRuntime({
    agentDir,
    stateDir,
    skillsDirectories: [],
    llm: { provider: model.provider, model: model.id },
    logger,
    piAgentFactory: factory,
    modelRuntime,
    sessionRunner,
    taskCoordinator,
    scheduledTaskStore: new FileScheduledTaskStore(resolve(stateDir, "scheduled-tasks")),
    watchCheckRunner: new QuickJsWatchCheckRunner({ tools: [] }),
    discordUserDirectory: new DiscordUserDirectory({
      async load() {
        return [];
      },
      async save() {},
    }),
    ownerUserId: "owner-1",
    environment: harnessOptions.environment ?? {},
    browserDisplay: undefined,
    workerResultTranslateConfig: undefined,
    discordService: {
      async readMessage() {
        throw new Error("Discord reads are not used in this test");
      },
      async getChannelLocation() {
        throw new Error("Channel lookups are not used in this test");
      },
      async readUserProfile() {
        return undefined;
      },
      async requestSecret() {
        return { kind: "unavailable" };
      },
      async requestAuth() {
        return { kind: "unavailable" };
      },
    },
    outcomes: {
      async deliverWorkerResult() {},
      async releaseWorkerSchedules() {},
    },
  });
  return {
    captured,
    prompts,
    taskCoordinator,
    runtime,
  };
}

async function startWorker(
  runtime: Awaited<ReturnType<typeof createHarness>>["runtime"],
  input: WorkerStartInput,
): Promise<string> {
  return runtime.workerAgentCoordinator.start(input);
}

test("gives an owner worker owner tools and gives a bystander worker no owner capabilities", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-");
  const harness = await createHarness(temp.path, temp.path);
  try {
    await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: true,
      prompt: "owner work",
    });
    await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: false,
      prompt: "bystander work",
    });
  } finally {
    await harness.runtime.workerAgentCoordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }

  const owner = harness.captured[0];
  const bystander = harness.captured[1];
  assert.ok(owner);
  assert.ok(bystander);
  assert.equal(owner.options.ownerFeaturesAllowed, true);
  assert.equal(bystander.options.ownerFeaturesAllowed, false);

  for (const toolName of ["coding_session_start", "secret_run", "auth_request", "site_login"]) {
    assert.ok(owner.toolNames.includes(toolName), `owner worker should have ${toolName}`);
    assert.equal(
      bystander.toolNames.includes(toolName),
      false,
      `bystander worker should not have ${toolName}`,
    );
  }
  assert.ok(owner.toolNames.includes("discord_read"));
  assert.ok(bystander.toolNames.includes("discord_read"));
});

test("gives a linked-user worker their own secret tools without owner coding access", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-linked-");
  const harness = await createHarness(temp.path, temp.path);
  try {
    await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "user:linked-1",
      ownerFeaturesAllowed: false,
      prompt: "linked work",
    });
  } finally {
    await harness.runtime.workerAgentCoordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }

  const linked = harness.captured[0];
  assert.ok(linked);
  assert.ok(linked.toolNames.includes("secret_run"));
  assert.ok(linked.toolNames.includes("auth_request"));
  assert.equal(linked.toolNames.includes("coding_session_start"), false);
});

test("runs auth verification in the owner worker's host shell only after explicit approval", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-verify-");
  const hostBin = resolve(temp.path, "host-bin");
  const hostMarker = resolve(temp.path, "host-ran");
  const sandboxMarker = resolve(temp.path, "sandbox-ran");
  await mkdir(hostBin, { recursive: true });
  await writeFile(
    resolve(hostBin, "verify-marker"),
    `#!/bin/sh\nprintf ran > '${hostMarker.replaceAll("'", "'\\''")}'\nexit 0\n`,
    { mode: 0o755 },
  );
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(
    resolve(hostBin, "pasta"),
    `#!/bin/sh\nprintf ran > '${sandboxMarker.replaceAll("'", "'\\''")}'\nexit 0\n`,
    { mode: 0o755 },
  );
  const harness = await createHarness(temp.path, temp.path, {
    environment: { PATH: hostBin },
  });
  try {
    const workerId = await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: true,
      prompt: "owner work",
    });
    const created = await harness.runtime.authRequestService.createPending({
      userId: "owner-1",
      channelId: "channel-1",
      accessScope: "owner:owner-1",
      workerId,
      service: "github",
      label: "GitHub",
      reason: "login needed",
      url: "https://github.com/login/device",
      verify: "verify-marker",
    });
    assert.equal(created.kind, "requested");
    if (created.kind !== "requested") return;

    const confirmed = await harness.runtime.authRequestService.decide(
      created.request.requestId,
      "owner-1",
      "confirmed",
    );
    assert.equal(confirmed.kind, "verification-required");
    await assert.rejects(readFile(hostMarker, "utf8"));
    const resolved = await harness.runtime.authRequestService.decideVerification(
      created.request.requestId,
      "owner-1",
      "run",
    );

    assert.deepEqual(resolved, {
      kind: "confirmed",
      verification: { kind: "verified", output: "" },
    });
    assert.equal(await readFile(hostMarker, "utf8"), "ran");
    await assert.rejects(readFile(sandboxMarker, "utf8"));
  } finally {
    await harness.runtime.workerAgentCoordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});

test("runs auth verification in the sandbox for a non-owner worker", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-verify-linked-");
  const hostBin = resolve(temp.path, "host-bin");
  const sandboxMarker = resolve(temp.path, "sandbox-ran");
  await mkdir(hostBin, { recursive: true });
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(
    resolve(hostBin, "pasta"),
    `#!/bin/sh\nprintf ran > '${sandboxMarker.replaceAll("'", "'\\''")}'\nexit 0\n`,
    { mode: 0o755 },
  );
  const harness = await createHarness(temp.path, temp.path, {
    environment: { PATH: hostBin },
  });
  try {
    const workerId = await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "user:linked-1",
      ownerFeaturesAllowed: false,
      prompt: "linked work",
    });
    const created = await harness.runtime.authRequestService.createPending({
      userId: "linked-1",
      channelId: "channel-1",
      accessScope: "user:linked-1",
      workerId,
      service: "github",
      label: "GitHub",
      reason: "login needed",
      url: "https://github.com/login/device",
      verify: "true",
    });
    assert.equal(created.kind, "requested");
    if (created.kind !== "requested") return;

    const confirmed = await harness.runtime.authRequestService.decide(
      created.request.requestId,
      "linked-1",
      "confirmed",
    );
    assert.equal(confirmed.kind, "verification-required");
    await assert.rejects(readFile(sandboxMarker, "utf8"));
    const resolved = await harness.runtime.authRequestService.decideVerification(
      created.request.requestId,
      "linked-1",
      "run",
    );

    assert.deepEqual(resolved, {
      kind: "confirmed",
      verification: { kind: "verified", output: "" },
    });
    assert.equal(await readFile(sandboxMarker, "utf8"), "ran");
  } finally {
    await harness.runtime.workerAgentCoordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});

test("runs coding session bash in the sandbox", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-coding-");
  const hostBin = resolve(temp.path, "host-bin");
  const marker = resolve(temp.path, "sandbox-ran");
  await mkdir(hostBin, { recursive: true });
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(
    resolve(hostBin, "pasta"),
    `#!/bin/sh\nprintf ran > '${marker.replaceAll("'", "'\\''")}'\nexit 0\n`,
    { mode: 0o755 },
  );
  const codingSessions: PiSessionOptions[] = [];
  const harness = await createHarness(temp.path, temp.path, {
    environment: { PATH: hostBin },
    captureCodingSessions: codingSessions,
  });
  try {
    await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: true,
      prompt: "coding work",
    });
    const tool = harness.captured[0]?.tools.find(
      (candidate) => isExecutableTool(candidate) && candidate.name === "coding_session_start",
    );
    assert.ok(tool);
    if (!isExecutableTool(tool)) assert.fail("expected an executable coding session tool");
    const context = createStubExtensionToolContext();
    await tool.execute(
      "call",
      { message: "Run tests.", project: process.cwd(), wait: true },
      undefined,
      undefined,
      context,
    );

    const extension = codingSessions[0]?.extensions?.[0];
    assert.ok(extension);
    const loaded = await loadTestExtension(extension);
    const bash = getRegisteredToolDefinition(loaded.tools, "bash");
    await bash.execute("call", { command: "echo ok" }, undefined, undefined, context);
    assert.equal(await readFile(marker, "utf8"), "ran");
  } finally {
    await harness.runtime.workerAgentCoordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});

test("allows coding sessions only in git repositories under the derived roots", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-roots-");
  const ghqRoot = resolve(temp.path, "ghq");
  const allowedRepository = resolve(ghqRoot, "repo");
  const outsideRepository = resolve(temp.path, "outside-repo");
  await mkdir(allowedRepository, { recursive: true });
  await mkdir(outsideRepository, { recursive: true });
  await promisify(execFile)("git", ["init", "-q", allowedRepository]);
  await promisify(execFile)("git", ["init", "-q", outsideRepository]);
  const codingSessions: PiSessionOptions[] = [];
  const harness = await createHarness(temp.path, temp.path, {
    environment: { GHQ_ROOT: ghqRoot },
    captureCodingSessions: codingSessions,
  });
  try {
    await startWorker(harness.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: true,
      prompt: "coding work",
    });
    const tool = harness.captured[0]?.tools.find(
      (candidate) => isExecutableTool(candidate) && candidate.name === "coding_session_start",
    );
    assert.ok(tool);
    if (!isExecutableTool(tool)) assert.fail("expected an executable coding session tool");
    const context = createStubExtensionToolContext();
    await tool.execute(
      "call",
      { message: "Work.", project: allowedRepository, wait: true },
      undefined,
      undefined,
      context,
    );
    assert.equal(codingSessions.length, 1);
    await assert.rejects(
      tool.execute(
        "call",
        { message: "Escape.", project: outsideRepository, wait: true },
        undefined,
        undefined,
        context,
      ),
      /outside the allowed roots/u,
    );
  } finally {
    await harness.runtime.workerAgentCoordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});

test("delivers a secret resolution to an idle owner worker restored after a restart", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-secret-restart-");
  let workerId = "";
  let requestId = "";
  const first = await createHarness(temp.path, temp.path);
  try {
    workerId = await startWorker(first.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: true,
      prompt: "owner work",
    });
    await first.taskCoordinator.waitForCompletion();
    const created = await first.runtime.secretService.createPending({
      userId: "owner-1",
      channelId: "channel-1",
      accessScope: "owner:owner-1",
      workerId,
      service: "github",
      label: "GitHub",
      reason: "login needed",
      fields: [{ key: "token", label: "Token" }],
      allowedCommands: ["gh auth"],
    });
    assert.equal(created.kind, "requested");
    if (created.kind !== "requested") return;
    requestId = created.request.requestId;
  } finally {
    await first.runtime.workerAgentCoordinator.dispose();
    await first.taskCoordinator.waitForCompletion();
  }

  const second = await createHarness(temp.path, temp.path);
  try {
    await second.runtime.workerAgentCoordinator.load();
    const completed = await second.runtime.secretService.complete(requestId, "owner-1", {
      token: "secret-value",
    });
    assert.equal(completed.kind, "saved");
    await second.taskCoordinator.waitForCompletion();
    assert.equal(second.prompts.length, 1);
    assert.match(second.prompts[0] ?? "", /Secret "GitHub" \(github\) was saved/u);
  } finally {
    await second.runtime.workerAgentCoordinator.dispose();
    await second.taskCoordinator.waitForCompletion();
  }
});

test("verifies and notifies an auth request for an idle owner worker restored after a restart", async () => {
  await using temp = await createTempDir("klein-bootstrap-worker-auth-restart-");
  const hostBin = resolve(temp.path, "host-bin");
  const hostMarker = resolve(temp.path, "host-ran");
  await mkdir(hostBin, { recursive: true });
  await writeFile(
    resolve(hostBin, "verify-marker"),
    `#!/bin/sh\nprintf ran > '${hostMarker.replaceAll("'", "'\\''")}'\nexit 0\n`,
    { mode: 0o755 },
  );
  await writeFile(resolve(hostBin, "bwrap"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await writeFile(resolve(hostBin, "pasta"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });

  let workerId = "";
  let requestId = "";
  const first = await createHarness(temp.path, temp.path, { environment: { PATH: hostBin } });
  try {
    workerId = await startWorker(first.runtime, {
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:owner-1",
      ownerFeaturesAllowed: true,
      prompt: "owner work",
    });
    await first.taskCoordinator.waitForCompletion();
    const created = await first.runtime.authRequestService.createPending({
      userId: "owner-1",
      channelId: "channel-1",
      accessScope: "owner:owner-1",
      workerId,
      service: "github",
      label: "GitHub",
      reason: "login needed",
      url: "https://github.com/login/device",
      verify: "verify-marker",
    });
    assert.equal(created.kind, "requested");
    if (created.kind !== "requested") return;
    requestId = created.request.requestId;
  } finally {
    await first.runtime.workerAgentCoordinator.dispose();
    await first.taskCoordinator.waitForCompletion();
  }

  const second = await createHarness(temp.path, temp.path, { environment: { PATH: hostBin } });
  try {
    await second.runtime.workerAgentCoordinator.load();
    const confirmed = await second.runtime.authRequestService.decide(
      requestId,
      "owner-1",
      "confirmed",
    );
    assert.equal(confirmed.kind, "verification-required");
    const resolved = await second.runtime.authRequestService.decideVerification(
      requestId,
      "owner-1",
      "run",
    );
    assert.deepEqual(resolved, {
      kind: "confirmed",
      verification: { kind: "verified", output: "" },
    });
    assert.equal(await readFile(hostMarker, "utf8"), "ran");
    await second.taskCoordinator.waitForCompletion();
    assert.equal(second.prompts.length, 1);
    assert.match(second.prompts[0] ?? "", /Auth step "GitHub" \(github\) was marked done/u);
    assert.match(second.prompts[0] ?? "", /succeeds now/u);
  } finally {
    await second.runtime.workerAgentCoordinator.dispose();
    await second.taskCoordinator.waitForCompletion();
  }
});
