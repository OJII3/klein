import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import pino from "pino";

import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import { SharedMemoryCoordinator } from "@modules/shared-memory/application/shared-memory-coordinator";
import { MarkdownSharedMemoryStore } from "@modules/shared-memory/infrastructure/markdown-shared-memory-store";
import { TaskCoordinator } from "@shared/contracts/task-coordinator";
import { createTempDir } from "../testing/temp-dir";
import { createApplicationShutdown, startApplicationRuntime } from "./application-lifecycle";
import {
  APPLICATION_SHUTDOWN_STEPS,
  APPLICATION_STARTUP_STEPS,
  runLifecycleSteps,
} from "./application-lifecycle-plan";

test("starts Discord and restores pending reactions", async () => {
  const events: string[] = [];
  const handledReactions: string[] = [];
  let reactionHandler: ((reaction: DiscordReactionEvent) => Promise<void>) | undefined;
  const reaction: DiscordReactionEvent = {
    emoji: "👎",
    messageId: "message-1",
    channelId: "channel-1",
    userId: "user-1",
    userIsBot: false,
    occurredAt: "2026-12-20T00:00:00.000Z",
  };

  await startApplicationRuntime({
    operatingStatus: { isActive: () => true },
    workerAgentCoordinator: {
      async load() {
        events.push("worker-load");
      },
      async resumePendingWork() {
        events.push("worker-resume");
      },
    },
    discordService: {
      async start(_, onReaction) {
        events.push("discord-start");
        reactionHandler = onReaction;
        await reactionHandler?.(reaction);
      },
      async reconcileApprovals() {
        events.push("discord-reconcile");
      },
    },
    agentCoordinator: {
      async acceptDiscordMessage(message: DiscordMessage) {
        events.push(`message:${message.id}`);
      },
      async initialize() {
        events.push("agent-initialize");
      },
    },
    evalFeedbackObserver: {
      async handleReaction(handledReaction) {
        events.push(`reaction:${handledReaction.messageId}`);
        handledReactions.push(handledReaction.messageId);
      },
    },
  });

  assert.deepEqual(events, [
    "worker-load",
    "discord-start",
    "discord-reconcile",
    "agent-initialize",
    "worker-resume",
    "reaction:message-1",
  ]);
  assert.deepEqual(handledReactions, ["message-1"]);
  assert.ok(reactionHandler);
});

test("shuts down resources in dependency order including browser display", async () => {
  const order: string[] = [];
  const shutdown = createApplicationShutdown({
    logger: pino({ level: "silent" }),
    scheduler: {
      stop() {
        order.push("scheduler-stop");
      },
    },
    webUi: {
      async stop() {
        order.push("webui-stop");
      },
    },
    discordService: {
      stopAccepting() {
        order.push("discord-stop-accepting");
      },
      async stop() {
        order.push("discord-stop");
      },
    },
    workerAgentCoordinator: {
      async dispose() {
        order.push("worker-dispose");
      },
    },
    sharedMemoryCoordinator: {
      async flush() {
        order.push("shared-memory-flush");
      },
      dispose() {
        order.push("shared-memory-dispose");
      },
    },
    userMemoryCoordinator: {
      async flush() {
        order.push("user-memory-flush");
      },
      dispose() {
        order.push("user-memory-dispose");
      },
    },
    taskCoordinator: {
      async waitForCompletion() {
        order.push("tasks-wait");
      },
    },
    agentCoordinator: {
      async dispose() {
        order.push("agent-dispose");
      },
    },
    browserDisplayManager: {
      async shutdown() {
        order.push("browser-display-shutdown");
      },
    },
    evalFeedbackObserver: {
      async flush() {
        order.push("eval-feedback-flush");
      },
    },
    discordUserDirectory: {
      async flush() {
        order.push("discord-user-directory-flush");
      },
    },
    flushLogs() {
      order.push("logs-flush");
    },
  });

  await shutdown("SIGTERM");

  assert.deepEqual(order, [
    "scheduler-stop",
    "webui-stop",
    "discord-stop-accepting",
    "worker-dispose",
    "tasks-wait",
    "shared-memory-flush",
    "user-memory-flush",
    "shared-memory-dispose",
    "user-memory-dispose",
    "discord-stop",
    "agent-dispose",
    "browser-display-shutdown",
    "eval-feedback-flush",
    "discord-user-directory-flush",
    "logs-flush",
  ]);
});

test("flushes shared memory updates made by a turn that finishes during shutdown", async () => {
  await using temp = await createTempDir("klein-shutdown-memory-");
  const store = new MarkdownSharedMemoryStore(join(temp.path, "memory"));
  await store.write("guild-a", { type: "guild" }, { facts: ["既存の記憶"], preferences: [] });
  const processed: string[] = [];
  const taskCoordinator = new TaskCoordinator();
  const coordinator = new SharedMemoryCoordinator({
    store,
    idleSeconds: 60,
    logger: pino({ level: "silent" }),
    maxBatchAgeSeconds: 60,
    maxBatchMessages: 10,
    processor: {
      async process(guildId, _scopes, messages) {
        processed.push(...messages.map((message) => message.id));
        await store.write(guildId, { type: "guild" }, { facts: ["保存した記憶"], preferences: [] });
      },
    },
    taskCoordinator,
  });

  let releaseTurn!: () => void;
  const turnGate = new Promise<void>((resolve) => {
    releaseTurn = resolve;
  });
  let contextDuringShutdown: string | undefined;
  const turn = taskCoordinator.run(async () => {
    await turnGate;
    contextDuringShutdown = await coordinator.getContext({
      channelId: "guild-a-channel",
      guildId: "guild-a",
    });
    coordinator.enqueue({
      author: { bot: false, displayName: "ユーザー", id: "user-1", username: "user" },
      channelId: "guild-a-channel",
      content: "停止直前のメッセージ",
      guildId: "guild-a",
      id: "message-a1",
      occurredAt: "2026-10-14T09:30:42.123Z",
      images: [],
    });
  });

  const events: string[] = [];
  const shutdown = createApplicationShutdown({
    logger: pino({ level: "silent" }),
    scheduler: { stop() {} },
    webUi: undefined,
    discordService: {
      stopAccepting() {},
      async stop() {},
    },
    workerAgentCoordinator: { async dispose() {} },
    sharedMemoryCoordinator: {
      async flush() {
        events.push("memory-flush-start");
        await coordinator.flush();
        events.push("memory-flush-done");
      },
      dispose() {
        events.push("memory-dispose");
        coordinator.dispose();
      },
    },
    userMemoryCoordinator: undefined,
    taskCoordinator,
    agentCoordinator: { async dispose() {} },
    browserDisplayManager: { async shutdown() {} },
    evalFeedbackObserver: { async flush() {} },
    discordUserDirectory: { async flush() {} },
    flushLogs() {},
  });

  const shutdownPromise = shutdown("SIGTERM");
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });
  assert.deepEqual(events, []);
  releaseTurn();
  await shutdownPromise;
  await turn;

  assert.match(contextDuringShutdown ?? "", /既存の記憶/u);
  assert.deepEqual(processed, ["message-a1"]);
  assert.deepEqual(events, ["memory-flush-start", "memory-flush-done", "memory-dispose"]);
  const memory = await store.read("guild-a", { type: "guild" });
  assert.deepEqual(memory.facts, ["保存した記憶"]);
});

test("declares the lifecycle order in one place", () => {
  assert.deepEqual(
    [...APPLICATION_STARTUP_STEPS],
    [
      "workers.load",
      "discord.start",
      "discord.reconcileApprovals",
      "agent.initialize",
      "workers.resumePendingWork",
      "reactions.restore",
    ],
  );
  assert.deepEqual(
    [...APPLICATION_SHUTDOWN_STEPS],
    [
      "scheduler.stop",
      "webUi.stop",
      "discord.stopAccepting",
      "workerAgentCoordinator.dispose",
      "taskCoordinator.waitForCompletion",
      "memory.flush",
      "memory.dispose",
      "discord.stop",
      "agentCoordinator.dispose",
      "browserDisplayManager.shutdown",
      "evalFeedbackObserver.flush",
      "discordUserDirectory.flush",
      "logs.flush",
    ],
  );
});

test("runs lifecycle steps in the declared order and awaits each step", async () => {
  const events: string[] = [];
  await runLifecycleSteps(["first", "second"] as const, {
    async first() {
      events.push("first-start");
      await Promise.resolve();
      events.push("first-end");
    },
    second() {
      events.push("second");
    },
  });
  assert.deepEqual(events, ["first-start", "first-end", "second"]);
});
