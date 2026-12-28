import assert from "node:assert/strict";
import test from "node:test";
import pino from "pino";

import type { WorkerScope, WorkerStartInput } from "@shared/model/worker/worker-control";
import type { AccessScope } from "@shared/model/access";
import type {
  AgentCreationOptions,
  AgentFactory,
  AgentToolContext,
} from "@agents/core/agent-factory";
import type { AgentRuntime } from "@agents/core/agent-runtime";
import {
  buildWorkerSystemPrompt,
  WORKER_ENGLISH_RESULT_GUIDANCE,
  WORKER_IDLE_CLOSE_MS,
  WORKER_SYSTEM_PROMPT,
  WorkerAgentCoordinator,
  type WorkerDelivery,
  type WorkerReference,
  type ClosedWorker,
} from "./worker-agent-coordinator";
import type { WorkerStore, StoredWorker } from "./worker-store";
import { TaskCoordinator } from "@shared/kernel/task-coordinator";
import { TerminalInboxEventError } from "../conversation/conversation-inbox";

function scope(
  channelId: string,
  accessScope: AccessScope = "public",
  ownerFeaturesAllowed = false,
): WorkerScope {
  return {
    conversationKey: { kind: "discord", channelId },
    accessScope,
    ownerFeaturesAllowed,
  };
}

function startInput(
  channelId: string,
  prompt: string,
  options: {
    readonly accessScope?: AccessScope;
    readonly ownerFeaturesAllowed?: boolean;
    readonly closeAfterResult?: boolean;
  } = {},
): WorkerStartInput {
  return {
    ...scope(channelId, options.accessScope ?? "public"),
    ownerFeaturesAllowed: options.ownerFeaturesAllowed ?? false,
    prompt,
    ...(options.closeAfterResult !== undefined
      ? { closeAfterResult: options.closeAfterResult }
      : {}),
  };
}

class MemoryWorkerStore implements WorkerStore {
  readonly workers = new Map<string, StoredWorker>();
  readonly saves: StoredWorker[] = [];

  async list(): Promise<readonly StoredWorker[]> {
    return [...this.workers.values()];
  }

  async save(worker: StoredWorker): Promise<void> {
    this.saves.push(worker);
    this.workers.set(worker.id, worker);
  }

  async delete(id: string): Promise<void> {
    this.workers.delete(id);
  }
}

interface Harness {
  readonly coordinator: WorkerAgentCoordinator;
  readonly prompts: string[];
  readonly disposed: string[];
  readonly deliveries: WorkerDelivery[];
  readonly closedWorkers: ClosedWorker[];
  readonly deletedSessions: string[];
  readonly roles: AgentCreationOptions["role"][];
  readonly resumeSessions: (boolean | undefined)[];
  readonly inheritedContextFiles: (string | undefined)[];
  readonly toolWorkerIds: string[];
  readonly toolOwnerFeaturesAllowed: boolean[];
  readonly receivedToolContexts: AgentToolContext[];
  readonly store: MemoryWorkerStore;
  readonly taskCoordinator: TaskCoordinator;
}

function createHarness(
  createRuntime?: (options: AgentCreationOptions) => Promise<AgentRuntime>,
  store = new MemoryWorkerStore(),
  options?: {
    readonly idleCloseMs?: number;
    readonly maxWorkers?: number;
    readonly deleteWorkerSession?: (workerId: string) => Promise<void>;
    readonly hasOwnedWatches?: (worker: WorkerReference) => Promise<boolean>;
    readonly onResult?: (delivery: WorkerDelivery) => Promise<void>;
    readonly onWorkerClosed?: (worker: ClosedWorker) => Promise<void>;
    readonly toolContext?: AgentToolContext;
  },
): Harness {
  const prompts: string[] = [];
  const disposed: string[] = [];
  const deliveries: WorkerDelivery[] = [];
  const closedWorkers: ClosedWorker[] = [];
  const deletedSessions: string[] = [];
  const roles: AgentCreationOptions["role"][] = [];
  const resumeSessions: (boolean | undefined)[] = [];
  const inheritedContextFiles: (string | undefined)[] = [];
  const toolWorkerIds: string[] = [];
  const toolOwnerFeaturesAllowed: boolean[] = [];
  const receivedToolContexts: AgentToolContext[] = [];
  const taskCoordinator = new TaskCoordinator();
  const factory: AgentFactory = {
    async create(_definition, createTools, creationOptions) {
      roles.push(creationOptions.role);
      resumeSessions.push(creationOptions.resumeSession);
      inheritedContextFiles.push(creationOptions.inheritContextFromSessionFile);
      createTools(options?.toolContext ?? { requesterId: () => undefined });
      if (createRuntime) return createRuntime(creationOptions);
      return {
        async prompt(turn) {
          const text = turn.event.content
            .filter((block) => block.type === "text")
            .map((block) => block.text)
            .join("\n");
          prompts.push(text);
          return `result for ${text}`;
        },
        dispose() {
          disposed.push(creationOptions.sessionKey);
        },
      };
    },
  };
  const coordinator = new WorkerAgentCoordinator({
    factory,
    systemPrompt: "system",
    logger: pino({ level: "silent" }),
    store,
    taskCoordinator,
    ...(options?.idleCloseMs !== undefined ? { idleCloseMs: options.idleCloseMs } : {}),
    ...(options?.maxWorkers !== undefined ? { maxWorkers: options.maxWorkers } : {}),
    deleteWorkerSession: async (workerId) => {
      deletedSessions.push(workerId);
      await options?.deleteWorkerSession?.(workerId);
    },
    ...(options?.hasOwnedWatches ? { hasOwnedWatches: options.hasOwnedWatches } : {}),
    createTools: (_conversationKey, _accessScope, ownerFeaturesAllowed, workerId, toolContext) => {
      toolWorkerIds.push(workerId);
      toolOwnerFeaturesAllowed.push(ownerFeaturesAllowed);
      receivedToolContexts.push(toolContext);
      return [];
    },
    onResult: async (delivery) => {
      deliveries.push(delivery);
      await options?.onResult?.(delivery);
    },
    onWorkerClosed: async (worker) => {
      closedWorkers.push(worker);
      await options?.onWorkerClosed?.(worker);
    },
  });
  return {
    coordinator,
    prompts,
    disposed,
    deliveries,
    closedWorkers,
    deletedSessions,
    roles,
    resumeSessions,
    inheritedContextFiles,
    toolWorkerIds,
    toolOwnerFeaturesAllowed,
    receivedToolContexts,
    store,
    taskCoordinator,
  };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1);
    });
  }
  throw new Error("condition was not met");
}

test("starts a worker and delivers the worker's text to the conversation", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "investigate"));

  assert.match(workerId, /^worker-/);
  assert.deepEqual(harness.roles, [{ kind: "worker", workerId }]);
  await waitFor(() => harness.deliveries.length === 1);
  const delivery = harness.deliveries[0];
  assert.ok(delivery);
  assert.deepEqual(delivery.conversationKey, { kind: "discord", channelId: "channel-1" });
  assert.equal(delivery.accessScope, "public");
  assert.equal(delivery.result.workerId, workerId);
  assert.equal(delivery.result.status, "completed");
  assert.equal(delivery.result.text, "result for investigate");
  assert.equal(typeof delivery.result.resultId, "string");
  assert.ok((delivery.result.resultId ?? "").length > 0);
  assert.deepEqual(harness.prompts, ["investigate"]);
});

test("creates a unique result id for each worker turn even when the text matches", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "same"));
  await waitFor(() => harness.deliveries.length === 1);

  assert.equal(await harness.coordinator.send(scope("channel-1"), workerId, "same"), true);
  await waitFor(() => harness.deliveries.length === 2);

  assert.equal(harness.deliveries[0]?.result.text, "result for same");
  assert.equal(harness.deliveries[1]?.result.text, "result for same");
  assert.notEqual(harness.deliveries[0]?.result.resultId, harness.deliveries[1]?.result.resultId);
  assert.deepEqual(await harness.coordinator.close(scope("channel-1"), workerId), true);
});

test("passes the worker id to its tools", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);

  assert.deepEqual(harness.toolWorkerIds, [workerId]);
});

test("forwards ownerFeaturesAllowed to worker tools for started and restored workers", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-bystander",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "owner:123",
    ownerFeaturesAllowed: false,
    prompt: "bystander work",
    status: "idle",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: false,
  });
  const harness = createHarness(undefined, store);
  await harness.coordinator.load();

  await harness.coordinator.start(
    startInput("channel-1", "owner work", {
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
    }),
  );
  await harness.coordinator.send(scope("channel-1", "owner:123"), "worker-bystander", "next");
  await waitFor(() => harness.deliveries.length === 2);
  await harness.taskCoordinator.waitForCompletion();

  assert.deepEqual(harness.toolOwnerFeaturesAllowed, [true, false]);
});

test("starts a worker from the conversation session it was given", async () => {
  const harness = createHarness();
  await harness.coordinator.start({
    ...startInput("channel-1", "look into the discussion so far"),
    contextSessionFile: "/tmp/conversation.jsonl",
  });
  await waitFor(() => harness.deliveries.length === 1);

  assert.deepEqual(harness.inheritedContextFiles, ["/tmp/conversation.jsonl"]);
});

test("queues follow-ups on the same session", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);

  assert.equal(await harness.coordinator.send(scope("channel-1"), workerId, "second"), true);
  await waitFor(() => harness.deliveries.length === 2);
  assert.deepEqual(harness.prompts, ["first", "second"]);
  assert.equal(harness.deliveries[1]?.result.text, "result for second");
});

test("closes a worker and disposes its session", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);

  assert.equal(await harness.coordinator.close(scope("channel-1"), workerId), true);
  assert.deepEqual(harness.disposed, [workerId]);
  assert.deepEqual(harness.deletedSessions, [workerId]);
  assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);
  assert.equal(await harness.coordinator.send(scope("channel-1"), workerId, "late"), false);
});

test("lists only the workers of the requested conversation", async () => {
  const harness = createHarness();
  const first = await harness.coordinator.start(startInput("channel-1", "first"));
  const second = await harness.coordinator.start(startInput("channel-2", "second"));
  await waitFor(() => harness.deliveries.length === 2);

  const workers = harness.coordinator.list(scope("channel-1"));
  assert.equal(workers.length, 1);
  assert.equal(workers[0]?.id, first);
  assert.equal(workers[0]?.status, "idle");
  assert.notEqual(first, second);
});

test("closes a worker after delivering its result when requested", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(
    startInput("channel-1", "remind", { closeAfterResult: true }),
  );

  await waitFor(() => harness.deliveries.length === 1);
  await waitFor(() => harness.disposed.length === 1);
  assert.deepEqual(harness.disposed, [workerId]);
  assert.deepEqual(harness.deletedSessions, [workerId]);
  assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);
  assert.equal(harness.store.workers.has(workerId), false);
});

test("restores a saved worker and resumes its session on the next prompt", async () => {
  const store = new MemoryWorkerStore();
  const first = createHarness(undefined, store);
  const workerId = await first.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => first.deliveries.length === 1);
  await first.coordinator.dispose();

  const second = createHarness(undefined, store);
  await second.coordinator.load();
  const workers = second.coordinator.list(scope("channel-1"));
  assert.equal(workers.length, 1);
  assert.equal(workers[0]?.id, workerId);
  assert.equal(workers[0]?.status, "idle");
  assert.deepEqual(second.resumeSessions, []);

  assert.equal(await second.coordinator.send(scope("channel-1"), workerId, "second"), true);
  await waitFor(() => second.deliveries.length === 1);
  assert.deepEqual(second.resumeSessions, [true]);
  assert.deepEqual(second.inheritedContextFiles, [undefined]);
  assert.deepEqual(second.prompts, ["second"]);
  assert.equal(second.deliveries[0]?.result.text, "result for second");
});

test("marks a worker that was running at shutdown as interrupted", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "first",
    status: "running",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: false,
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();

  assert.equal(harness.coordinator.list(scope("channel-1"))[0]?.status, "interrupted");
  assert.equal(store.workers.get("worker-1")?.status, "interrupted");
});

test("keeps the saved workers when the process disposes the coordinator", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);

  await harness.coordinator.dispose();

  assert.equal(harness.store.workers.has(workerId), true);
  assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);
});

test("delivers a failed result when the worker throws", async () => {
  const harness = createHarness(async () => ({
    async prompt() {
      throw new Error("boom");
    },
    dispose() {},
  }));
  await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);

  assert.equal(harness.deliveries[0]?.result.status, "failed");
  assert.equal(harness.deliveries[0]?.result.error, "boom");
});

test("aborts a running worker on dispose, marks it interrupted, and lets taskCoordinator complete", async () => {
  let promptStarted = false;
  let aborted = false;
  let disposed = false;
  let releasePrompt: (() => void) | undefined;
  const harness = createHarness(async () => ({
    async prompt() {
      promptStarted = true;
      await new Promise<void>((resolve) => {
        releasePrompt = resolve;
      });
      return undefined;
    },
    async abort() {
      aborted = true;
      releasePrompt?.();
    },
    dispose() {
      disposed = true;
    },
  }));

  const workerId = await harness.coordinator.start(startInput("channel-1", "long work"));
  await waitFor(() => promptStarted);

  await harness.coordinator.dispose();
  await harness.taskCoordinator.waitForCompletion();

  assert.equal(aborted, true);
  assert.equal(disposed, true);
  assert.equal(harness.deliveries.length, 0);
  assert.equal(harness.store.workers.get(workerId)?.status, "interrupted");
});

test("keeps an interrupted closeAfterResult worker on dispose for the next start", async () => {
  let promptStarted = false;
  let releasePrompt: (() => void) | undefined;
  const harness = createHarness(async () => ({
    async prompt() {
      promptStarted = true;
      await new Promise<void>((resolve) => {
        releasePrompt = resolve;
      });
      return undefined;
    },
    async abort() {
      releasePrompt?.();
    },
    dispose() {},
  }));

  const workerId = await harness.coordinator.start(
    startInput("channel-1", "remind", {
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
      closeAfterResult: true,
    }),
  );
  await waitFor(() => promptStarted);

  await harness.coordinator.dispose();

  const stored = harness.store.workers.get(workerId);
  assert.equal(stored?.status, "interrupted");
  assert.equal(stored?.lastResult, undefined);
  assert.equal(stored?.resultDeliveredAt, undefined);
  assert.deepEqual(harness.closedWorkers, []);
});

test("keeps a leftover closeAfterResult worker on load and resumes it on resumePendingWork", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "remind",
    status: "running",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: true,
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();

  assert.deepEqual(
    harness.coordinator.list(scope("channel-1")).map((worker) => worker.status),
    ["interrupted"],
  );
  assert.equal(store.workers.get("worker-1")?.status, "interrupted");
  assert.deepEqual(harness.prompts, []);
  assert.deepEqual(harness.closedWorkers, []);

  await harness.coordinator.resumePendingWork();

  await waitFor(() => harness.deliveries.length === 1);
  assert.deepEqual(harness.prompts, ["remind"]);
  assert.deepEqual(harness.resumeSessions, [true]);
  assert.equal(harness.deliveries[0]?.result.text, "result for remind");
  await waitFor(() => !store.workers.has("worker-1"));
  assert.deepEqual(harness.closedWorkers, [
    {
      id: "worker-1",
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "public",
      ownerFeaturesAllowed: false,
    },
  ]);
});

test("persists a completed result before delivering it, then deletes a closeAfterResult worker", async () => {
  const store = new MemoryWorkerStore();
  const harness = createHarness(undefined, store);
  const workerId = await harness.coordinator.start(
    startInput("channel-1", "remind", { closeAfterResult: true }),
  );

  await waitFor(() => harness.deliveries.length === 1);
  await waitFor(() => !store.workers.has(workerId));

  assert.equal(harness.deliveries.length, 1);
  assert.equal(harness.deliveries[0]?.result.text, "result for remind");

  const saves = store.saves.filter((worker) => worker.id === workerId);
  const resultIndex = saves.findIndex((worker) => worker.lastResult !== undefined);
  const deliveryIndex = saves.findIndex((worker) => worker.resultDeliveredAt !== undefined);
  assert.ok(resultIndex >= 0);
  assert.ok(deliveryIndex > resultIndex);
  const savedResult = saves[resultIndex]?.lastResult;
  assert.ok(savedResult);
  assert.equal(savedResult.workerId, workerId);
  assert.equal(savedResult.status, "completed");
  assert.equal(savedResult.text, "result for remind");
  assert.equal(savedResult.resultId, harness.deliveries[0]?.result.resultId);
  assert.equal(saves[resultIndex]?.resultDeliveredAt, undefined);
});

test("delivers a stored result with no delivery time on resumePendingWork", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "remind",
    status: "idle",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: true,
    lastResult: { workerId: "worker-1", status: "completed", text: "stored result" },
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();
  await harness.coordinator.resumePendingWork();

  assert.deepEqual(
    harness.deliveries.map((delivery) => delivery.result),
    [{ workerId: "worker-1", status: "completed", text: "stored result" }],
  );
  assert.equal(store.workers.has("worker-1"), false);
  assert.equal(harness.closedWorkers.length, 1);
});

test("deletes a stored worker whose result was already delivered without delivering again", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "remind",
    status: "idle",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:05:00.000Z",
    closeAfterResult: true,
    lastResult: { workerId: "worker-1", status: "completed", text: "stored result" },
    resultDeliveredAt: "2026-01-01T00:05:00.000Z",
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();
  await harness.coordinator.resumePendingWork();

  assert.deepEqual(harness.deliveries, []);
  assert.equal(harness.prompts.length, 0);
  assert.equal(store.workers.has("worker-1"), false);
  assert.equal(harness.closedWorkers.length, 1);
});

test("re-prompts a stored interrupted closeAfterResult worker on resumePendingWork", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "remind",
    status: "interrupted",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: true,
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();
  await harness.coordinator.resumePendingWork();

  await waitFor(() => harness.deliveries.length === 1);
  assert.deepEqual(harness.prompts, ["remind"]);
  assert.deepEqual(harness.resumeSessions, [true]);
  assert.equal(harness.deliveries[0]?.result.text, "result for remind");
  await waitFor(() => !store.workers.has("worker-1"));
});

test("resumes the same interrupted worker only once", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "remind",
    status: "interrupted",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: true,
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();
  await harness.coordinator.resumePendingWork();
  await harness.coordinator.resumePendingWork();

  await waitFor(() => harness.deliveries.length === 1);
  await waitFor(() => !store.workers.has("worker-1"));
  assert.deepEqual(harness.prompts, ["remind"]);
});

test("does not re-prompt a normal interrupted worker on resumePendingWork", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-1",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "restored",
    status: "interrupted",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: false,
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();
  await harness.coordinator.resumePendingWork();
  await harness.taskCoordinator.waitForCompletion();

  assert.deepEqual(harness.prompts, []);
  assert.deepEqual(harness.deliveries, []);
  assert.equal(store.workers.get("worker-1")?.status, "interrupted");
});

test("clears a delivered result when a new prompt starts so a crash cannot redeliver it", async () => {
  let promptCall = 0;
  let secondPromptStarted = false;
  let releaseSecondPrompt: (() => void) | undefined;
  const store = new MemoryWorkerStore();
  const harness = createHarness(
    async () => ({
      async prompt() {
        promptCall += 1;
        if (promptCall === 1) return "first result";
        secondPromptStarted = true;
        await new Promise<void>((resolve) => {
          releaseSecondPrompt = resolve;
        });
        return "second result";
      },
      async abort() {
        releaseSecondPrompt?.();
      },
      dispose() {},
    }),
    store,
  );

  const workerId = await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);
  await waitFor(() => harness.store.workers.get(workerId)?.resultDeliveredAt !== undefined);

  assert.equal(await harness.coordinator.send(scope("channel-1"), workerId, "second"), true);
  await waitFor(() => secondPromptStarted);

  const running = harness.store.workers.get(workerId);
  assert.equal(running?.status, "running");
  assert.equal(running?.lastResult, undefined);
  assert.equal(running?.resultDeliveredAt, undefined);

  await harness.coordinator.dispose();
  await harness.taskCoordinator.waitForCompletion();

  const stored = harness.store.workers.get(workerId);
  assert.equal(stored?.status, "interrupted");
  assert.equal(stored?.lastResult, undefined);
  assert.equal(stored?.resultDeliveredAt, undefined);
});

test("retries an undelivered result on closeIdleWorkers instead of deleting the worker", async () => {
  let failDeliveries = true;
  let deliveredCount = 0;
  const harness = createHarness(undefined, new MemoryWorkerStore(), {
    onResult: async () => {
      if (failDeliveries) throw new Error("discord unavailable");
      deliveredCount += 1;
    },
  });

  const workerId = await harness.coordinator.start(startInput("channel-1", "investigate"));
  await waitFor(() => harness.deliveries.length === 1);
  await harness.taskCoordinator.waitForCompletion();

  const stored = harness.store.workers.get(workerId);
  assert.equal(stored?.lastResult?.text, "result for investigate");
  assert.equal(stored?.resultDeliveredAt, undefined);

  const futureNow = Date.now() + WORKER_IDLE_CLOSE_MS + 1_000;
  assert.equal(await harness.coordinator.closeIdleWorkers(futureNow), 0);
  assert.equal(harness.store.workers.has(workerId), true);
  assert.equal(deliveredCount, 0);

  failDeliveries = false;
  assert.equal(await harness.coordinator.closeIdleWorkers(futureNow), 1);
  assert.equal(deliveredCount, 1);
  assert.equal(harness.store.workers.has(workerId), false);
  assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);
});

test("closes a worker instead of retrying a terminally failed result delivery", async () => {
  let deliveryAttempts = 0;
  const harness = createHarness(undefined, new MemoryWorkerStore(), {
    onResult: async () => {
      deliveryAttempts += 1;
      throw new TerminalInboxEventError("Exceeded 3 attempts without completing the turn");
    },
  });

  const workerId = await harness.coordinator.start(startInput("channel-1", "investigate"));
  await waitFor(() => harness.closedWorkers.length === 1);
  await harness.taskCoordinator.waitForCompletion();

  assert.equal(deliveryAttempts, 1);
  assert.equal(harness.store.workers.has(workerId), false);
  assert.deepEqual(
    harness.closedWorkers.map((worker) => worker.id),
    [workerId],
  );
  assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);

  assert.equal(
    await harness.coordinator.closeIdleWorkers(Date.now() + WORKER_IDLE_CLOSE_MS + 1_000),
    0,
  );
  assert.equal(deliveryAttempts, 1);
});

test("aborts a running worker on close, runs onWorkerClosed, and prevents stale persistence", async () => {
  let promptStarted = false;
  let aborted = false;
  let disposed = false;
  let releasePrompt: (() => void) | undefined;
  const harness = createHarness(async () => ({
    async prompt() {
      promptStarted = true;
      await new Promise<void>((resolve) => {
        releasePrompt = resolve;
      });
      return undefined;
    },
    async abort() {
      aborted = true;
      releasePrompt?.();
    },
    dispose() {
      disposed = true;
    },
  }));

  const workerId = await harness.coordinator.start(startInput("channel-1", "investigate"));
  await waitFor(() => promptStarted);

  assert.equal(await harness.coordinator.close(scope("channel-1"), workerId), true);
  await harness.taskCoordinator.waitForCompletion();

  assert.equal(aborted, true);
  assert.equal(disposed, true);
  assert.equal(harness.deliveries.length, 0);
  assert.equal(harness.store.workers.has(workerId), false);
  assert.deepEqual(harness.closedWorkers, [
    {
      id: workerId,
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "public",
      ownerFeaturesAllowed: false,
    },
  ]);
});

test("closing a worker while onResult is waiting does not deadlock", async () => {
  let releaseDelivery: (() => void) | undefined;
  let deliveryStarted = false;
  let workerId = "";
  const harness = createHarness(undefined, new MemoryWorkerStore(), {
    onResult: async () => {
      deliveryStarted = true;
      await new Promise<void>((resolve) => {
        releaseDelivery = resolve;
      });
    },
  });

  workerId = await harness.coordinator.start(
    startInput("channel-1", "investigate", { closeAfterResult: true }),
  );
  await waitFor(() => deliveryStarted);

  assert.equal(await harness.coordinator.close(scope("channel-1"), workerId), true);
  assert.equal(harness.closedWorkers.length, 1);
  releaseDelivery?.();
  await harness.taskCoordinator.waitForCompletion();
  assert.equal(harness.closedWorkers.length, 1);
});

test("rejects new starts and ignores send/close after dispose", async () => {
  const harness = createHarness();
  const workerId = await harness.coordinator.start(startInput("channel-1", "first"));
  await waitFor(() => harness.deliveries.length === 1);

  await harness.coordinator.dispose();

  await assert.rejects(
    () => harness.coordinator.start(startInput("channel-1", "after")),
    /disposed/,
  );
  assert.equal(await harness.coordinator.send(scope("channel-1"), workerId, "follow-up"), false);
  assert.equal(await harness.coordinator.close(scope("channel-1"), workerId), false);
});

test("closeIdleWorkers closes idle workers past the timeout unless they own watches", async () => {
  const watchedIds = new Set<string>();
  const checkedWatchRefs: WorkerReference[] = [];
  const harness = createHarness(undefined, new MemoryWorkerStore(), {
    hasOwnedWatches: async (worker) => {
      checkedWatchRefs.push(worker);
      return watchedIds.has(worker.id);
    },
  });

  const idleWorkerId = await harness.coordinator.start(startInput("channel-1", "idle worker"));
  const watchedWorkerId = await harness.coordinator.start(
    startInput("channel-1", "watched worker", {
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
    }),
  );
  watchedIds.add(watchedWorkerId);
  await waitFor(() => harness.deliveries.length === 2);
  await harness.taskCoordinator.waitForCompletion();

  const idleWorker = harness.store.workers.get(idleWorkerId);
  if (!idleWorker) assert.fail("Expected idle worker to be stored");
  const updatedAtMs = Date.parse(idleWorker.updatedAt);
  assert.equal(
    await harness.coordinator.closeIdleWorkers(updatedAtMs + WORKER_IDLE_CLOSE_MS - 1),
    0,
  );
  assert.equal(harness.coordinator.list(scope("channel-1", "public")).length, 1);
  assert.equal(harness.coordinator.list(scope("channel-1", "owner:123", true)).length, 1);

  assert.equal(
    await harness.coordinator.closeIdleWorkers(updatedAtMs + WORKER_IDLE_CLOSE_MS + 1_000),
    1,
  );
  assert.deepEqual(checkedWatchRefs, [
    {
      id: idleWorkerId,
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "public",
      ownerFeaturesAllowed: false,
    },
    {
      id: watchedWorkerId,
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
    },
  ]);
  assert.deepEqual(harness.disposed, [idleWorkerId]);
  assert.equal(harness.store.workers.has(idleWorkerId), false);
  assert.deepEqual(harness.closedWorkers, [
    {
      id: idleWorkerId,
      conversationKey: { kind: "discord", channelId: "channel-1" },
      accessScope: "public",
      ownerFeaturesAllowed: false,
    },
  ]);
  assert.deepEqual(harness.coordinator.list(scope("channel-1", "public")), []);
  assert.deepEqual(
    harness.coordinator.list(scope("channel-1", "owner:123", true)).map((worker) => worker.id),
    [watchedWorkerId],
  );
});

test("closeIdleWorkers skips running workers, watch-check failures, and workers receiving a concurrent send", async () => {
  let releaseRunning: (() => void) | undefined;
  let runningStarted = false;
  let watchCheckStarted = false;
  let releaseWatchCheck: (() => void) | undefined;
  let failWatchCheckFor: string | undefined;

  const harness = createHarness(
    async (creationOptions) => {
      if (creationOptions.sessionKey === failWatchCheckFor) {
        return {
          async prompt() {
            return "ok";
          },
          dispose() {},
        };
      }
      return {
        async prompt(turn) {
          const text = turn.event.content
            .filter((block) => block.type === "text")
            .map((block) => block.text)
            .join("\n");
          if (text === "long") {
            runningStarted = true;
            await new Promise<void>((resolve) => {
              releaseRunning = resolve;
            });
          }
          return "done";
        },
        dispose() {},
      };
    },
    new MemoryWorkerStore(),
    {
      hasOwnedWatches: async ({ id }) => {
        if (id === failWatchCheckFor) {
          throw new Error("watch store unavailable");
        }
        watchCheckStarted = true;
        await new Promise<void>((resolve) => {
          releaseWatchCheck = resolve;
        });
        return false;
      },
    },
  );

  const sendRaceWorkerId = await harness.coordinator.start(startInput("channel-1", "quick"));
  const watchErrorWorkerId = await harness.coordinator.start(startInput("channel-1", "quick"));
  failWatchCheckFor = watchErrorWorkerId;
  await waitFor(() => harness.deliveries.length === 2);
  await harness.taskCoordinator.waitForCompletion();

  const runningWorkerId = await harness.coordinator.start(startInput("channel-1", "long"));
  await waitFor(() => runningStarted);

  const cleanupPromise = harness.coordinator.closeIdleWorkers(
    Date.now() + WORKER_IDLE_CLOSE_MS + 10_000,
  );
  await waitFor(() => watchCheckStarted);
  assert.equal(
    await harness.coordinator.send(scope("channel-1"), sendRaceWorkerId, "follow-up"),
    true,
  );
  releaseWatchCheck?.();

  assert.equal(await cleanupPromise, 0);
  await waitFor(() => harness.deliveries.length === 3);
  assert.equal(harness.coordinator.list(scope("channel-1")).length, 3);

  releaseRunning?.();
  await waitFor(() => harness.deliveries.length === 4);
  await harness.taskCoordinator.waitForCompletion();
  assert.equal(harness.store.workers.has(runningWorkerId), true);
  assert.equal(harness.store.workers.has(sendRaceWorkerId), true);
  assert.equal(harness.store.workers.has(watchErrorWorkerId), true);
});

test("closeIdleWorkers closes failed and restored interrupted workers after timeout", async () => {
  const store = new MemoryWorkerStore();
  const staleTime = "2026-01-01T00:00:00.000Z";
  await store.save({
    id: "worker-interrupted",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "restored",
    status: "interrupted",
    createdAt: staleTime,
    updatedAt: staleTime,
    closeAfterResult: false,
  });

  const harness = createHarness(
    async () => ({
      async prompt() {
        throw new Error("boom");
      },
      dispose() {},
    }),
    store,
  );
  await harness.coordinator.load();

  const failedWorkerId = await harness.coordinator.start(startInput("channel-1", "fail"));
  await waitFor(() => harness.deliveries.length === 1);
  await harness.taskCoordinator.waitForCompletion();

  const futureNow = Date.now() + WORKER_IDLE_CLOSE_MS + 1_000;
  assert.equal(await harness.coordinator.closeIdleWorkers(futureNow), 2);
  assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);
  assert.equal(store.workers.has("worker-interrupted"), false);
  assert.equal(store.workers.has(failedWorkerId), false);
});

test("forwards AgentToolContext to createTools for started and restored workers", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-restored",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "public",
    ownerFeaturesAllowed: false,
    prompt: "restored",
    status: "idle",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: false,
  });
  const toolContext: AgentToolContext = {
    analyzeImage: async () => "解析結果",
    requesterId: () => undefined,
  };
  const harness = createHarness(undefined, store, { toolContext });
  await harness.coordinator.load();

  await harness.coordinator.start(startInput("channel-1", "new worker"));
  assert.equal(
    await harness.coordinator.send(scope("channel-1"), "worker-restored", "follow-up"),
    true,
  );
  await waitFor(() => harness.deliveries.length === 2);
  await harness.taskCoordinator.waitForCompletion();

  assert.equal(harness.receivedToolContexts.length, 2);
  assert.equal(harness.receivedToolContexts[0], toolContext);
  assert.equal(harness.receivedToolContexts[1], toolContext);
});

test("isolates send, close, and list across channels and accessScopes", async () => {
  const harness = createHarness();
  const ownerWorkerId = await harness.coordinator.start(
    startInput("channel-1", "owner work", {
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
    }),
  );
  const publicWorkerId = await harness.coordinator.start(startInput("channel-1", "public work"));
  await waitFor(() => harness.deliveries.length === 2);

  assert.deepEqual(
    harness.coordinator.list(scope("channel-1", "owner:123", true)).map((worker) => worker.id),
    [ownerWorkerId],
  );
  assert.deepEqual(
    harness.coordinator.list(scope("channel-1", "public")).map((worker) => worker.id),
    [publicWorkerId],
  );

  assert.equal(
    await harness.coordinator.send(
      scope("channel-2", "owner:123", true),
      ownerWorkerId,
      "cross-channel",
    ),
    false,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-2", "owner:123", true), ownerWorkerId),
    false,
  );

  assert.equal(
    await harness.coordinator.send(scope("channel-1", "public"), ownerWorkerId, "cross-scope"),
    false,
  );
  assert.equal(await harness.coordinator.close(scope("channel-1", "public"), ownerWorkerId), false);

  await harness.taskCoordinator.waitForCompletion();
  assert.equal(harness.prompts.length, 2);
  assert.equal(harness.disposed.length, 0);

  assert.equal(
    await harness.coordinator.send(
      scope("channel-1", "owner:123", true),
      ownerWorkerId,
      "owner follow-up",
    ),
    true,
  );
  await waitFor(() => harness.deliveries.length === 3);
  assert.equal(harness.prompts[2], "owner follow-up");
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", true), ownerWorkerId),
    true,
  );
  assert.deepEqual(harness.disposed, [ownerWorkerId]);
});

test("enforces conversationKey and accessScope boundaries for restored workers", async () => {
  const store = new MemoryWorkerStore();
  await store.save({
    id: "worker-owner",
    conversationKey: { kind: "discord", channelId: "channel-1" },
    accessScope: "owner:123",
    ownerFeaturesAllowed: true,
    prompt: "owner worker",
    status: "idle",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    closeAfterResult: false,
  });

  const harness = createHarness(undefined, store);
  await harness.coordinator.load();

  assert.deepEqual(harness.coordinator.list(scope("channel-1", "public")), []);
  assert.deepEqual(harness.coordinator.list(scope("channel-1", "owner:123", false)), []);
  assert.equal(
    await harness.coordinator.send(scope("channel-1", "public"), "worker-owner", "hijack"),
    false,
  );
  assert.equal(
    await harness.coordinator.send(
      scope("channel-1", "owner:123", false),
      "worker-owner",
      "hijack",
    ),
    false,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", false), "worker-owner"),
    false,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-2", "owner:123", true), "worker-owner"),
    false,
  );
  assert.equal(
    harness.coordinator.list(scope("channel-1", "owner:123", true)).map((worker) => worker.id)
      .length,
    1,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", true), "worker-owner"),
    true,
  );
  assert.equal(store.workers.has("worker-owner"), false);
});

test("separates owner and bystander workers that share an owner access scope", async () => {
  const harness = createHarness();
  const ownerWorkerId = await harness.coordinator.start(
    startInput("channel-1", "owner work", {
      accessScope: "owner:123",
      ownerFeaturesAllowed: true,
    }),
  );
  const bystanderWorkerId = await harness.coordinator.start(
    startInput("channel-1", "bystander work", {
      accessScope: "owner:123",
      ownerFeaturesAllowed: false,
    }),
  );
  await waitFor(() => harness.deliveries.length === 2);

  const ownerDelivery = harness.deliveries.find(
    (delivery) => delivery.result.workerId === ownerWorkerId,
  );
  const bystanderDelivery = harness.deliveries.find(
    (delivery) => delivery.result.workerId === bystanderWorkerId,
  );
  assert.equal(ownerDelivery?.result.ownerFeaturesAllowed, true);
  assert.equal(bystanderDelivery?.result.ownerFeaturesAllowed, false);

  assert.deepEqual(
    harness.coordinator.list(scope("channel-1", "owner:123", true)).map((worker) => worker.id),
    [ownerWorkerId],
  );
  assert.deepEqual(
    harness.coordinator.list(scope("channel-1", "owner:123", false)).map((worker) => worker.id),
    [bystanderWorkerId],
  );

  assert.equal(
    await harness.coordinator.send(scope("channel-1", "owner:123", false), ownerWorkerId, "hijack"),
    false,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", false), ownerWorkerId),
    false,
  );
  assert.equal(
    await harness.coordinator.send(
      scope("channel-1", "owner:123", true),
      bystanderWorkerId,
      "hijack",
    ),
    false,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", true), bystanderWorkerId),
    false,
  );

  assert.equal(
    await harness.coordinator.send(
      scope("channel-1", "owner:123", true),
      ownerWorkerId,
      "owner follow-up",
    ),
    true,
  );
  assert.equal(
    await harness.coordinator.send(
      scope("channel-1", "owner:123", false),
      bystanderWorkerId,
      "bystander follow-up",
    ),
    true,
  );
  await waitFor(() => harness.deliveries.length === 4);
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", true), ownerWorkerId),
    true,
  );
  assert.equal(
    await harness.coordinator.close(scope("channel-1", "owner:123", false), bystanderWorkerId),
    true,
  );
});

test("buildWorkerSystemPrompt appends English result guidance only when enabled", () => {
  assert.equal(buildWorkerSystemPrompt(), WORKER_SYSTEM_PROMPT);
  assert.equal(buildWorkerSystemPrompt({ preferEnglishResult: false }), WORKER_SYSTEM_PROMPT);
  const prompt = buildWorkerSystemPrompt({ preferEnglishResult: true });
  assert.ok(prompt.startsWith(WORKER_SYSTEM_PROMPT));
  assert.ok(prompt.endsWith(WORKER_ENGLISH_RESULT_GUIDANCE));
});

test("enforces the configured maximum number of active workers", async () => {
  const harness = createHarness(undefined, new MemoryWorkerStore(), { maxWorkers: 2 });
  try {
    const first = await harness.coordinator.start(startInput("channel-1", "first"));
    const second = await harness.coordinator.start(startInput("channel-1", "second"));
    await assert.rejects(
      () => harness.coordinator.start(startInput("channel-1", "third")),
      /limit of 2 active workers/u,
    );

    assert.equal(await harness.coordinator.close(scope("channel-1"), first), true);
    const third = await harness.coordinator.start(startInput("channel-1", "third"));
    assert.notEqual(third, first);
    assert.notEqual(third, second);
    assert.deepEqual(
      harness.coordinator
        .list(scope("channel-1"))
        .map((worker) => worker.id)
        .toSorted(),
      [second, third].toSorted(),
    );
  } finally {
    await harness.coordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});

test("reserves a worker id before runtime creation so concurrent starts with the same id reject", async () => {
  let notifyCreationStarted!: () => void;
  const creationStarted = new Promise<void>((resolve) => {
    notifyCreationStarted = resolve;
  });
  let releaseCreation!: () => void;
  const creationGate = new Promise<void>((resolve) => {
    releaseCreation = resolve;
  });
  const harness = createHarness(async () => {
    notifyCreationStarted();
    await creationGate;
    return {
      async prompt() {
        return "done";
      },
      dispose() {},
    };
  });
  try {
    const input = { ...startInput("channel-1", "race"), id: "worker-race" };
    const first = harness.coordinator.start(input);
    await creationStarted;
    await assert.rejects(() => harness.coordinator.start(input), /already exists: worker-race/u);
    await assert.rejects(
      () => harness.coordinator.start({ ...input, prompt: "other" }),
      /already exists: worker-race/u,
    );
    releaseCreation();
    assert.equal(await first, "worker-race");
    await waitFor(() => harness.deliveries.length === 1);
  } finally {
    await harness.coordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});

test("releases reserved id and capacity when runtime creation fails", async () => {
  let shouldFail = true;
  const harness = createHarness(
    async () => {
      if (shouldFail) throw new Error("runtime creation failed");
      return {
        async prompt() {
          return "ok";
        },
        dispose() {},
      };
    },
    new MemoryWorkerStore(),
    { maxWorkers: 1 },
  );
  try {
    const input = { ...startInput("channel-1", "first"), id: "worker-fail" };
    await assert.rejects(() => harness.coordinator.start(input), /runtime creation failed/u);
    assert.deepEqual(harness.coordinator.list(scope("channel-1")), []);

    shouldFail = false;
    assert.equal(await harness.coordinator.start(input), "worker-fail");
    await waitFor(() => harness.deliveries.length === 1);
  } finally {
    await harness.coordinator.dispose();
    await harness.taskCoordinator.waitForCompletion();
  }
});
