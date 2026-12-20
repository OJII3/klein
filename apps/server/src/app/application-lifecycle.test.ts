import assert from "node:assert/strict";
import test from "node:test";
import pino from "pino";

import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import { createApplicationShutdown, startApplicationRuntime } from "./application-lifecycle";

test("starts Discord, restores pending reactions, and starts Slack", async () => {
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
  const slackMessage = {
    id: "slack-1",
    channelId: "slack-channel",
    channelType: "im",
    occurredAt: "2026-12-20T00:00:00.000Z",
    author: { id: "user-1", bot: false },
    content: "hello",
    mentionsSelf: false,
  };

  const result = await startApplicationRuntime({
    logger: pino({ level: "silent" }),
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
    slackGateway: {
      async start(handler) {
        events.push("slack-start");
        await handler(slackMessage);
        await handler(slackMessage);
      },
      async stop() {
        events.push("slack-stop");
      },
    },
    slackConversationRunner: {
      async handle(message) {
        events.push(`slack-handle:${message.id}`);
      },
    },
  });

  assert.ok(result.slackGateway);
  assert.deepEqual(events, [
    "worker-load",
    "discord-start",
    "discord-reconcile",
    "agent-initialize",
    "worker-resume",
    "reaction:message-1",
    "slack-start",
    "slack-handle:slack-1",
    "slack-handle:slack-1",
  ]);
  assert.deepEqual(handledReactions, ["message-1"]);
  assert.ok(reactionHandler);
});

test("disables Slack when gateway startup fails", async () => {
  const events: string[] = [];
  const result = await startApplicationRuntime({
    logger: pino({ level: "silent" }),
    operatingStatus: { isActive: () => true },
    workerAgentCoordinator: {
      async load() {},
      async resumePendingWork() {},
    },
    discordService: {
      async start() {},
      async reconcileApprovals() {},
    },
    agentCoordinator: {
      async acceptDiscordMessage() {},
      async initialize() {},
    },
    evalFeedbackObserver: {
      async handleReaction() {},
    },
    slackGateway: {
      async start() {
        throw new Error("slack unavailable");
      },
      async stop() {
        events.push("slack-stop");
      },
    },
    slackConversationRunner: {
      async handle() {},
    },
  });

  assert.equal(result.slackGateway, undefined);
  assert.deepEqual(events, ["slack-stop"]);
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
    getSlackGateway: () => ({
      async stop() {
        order.push("slack-gateway-stop");
      },
    }),
    slackConversationRunner: {
      async dispose() {
        order.push("slack-runner-dispose");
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
    "slack-gateway-stop",
    "slack-runner-dispose",
    "discord-stop-accepting",
    "worker-dispose",
    "shared-memory-flush",
    "user-memory-flush",
    "shared-memory-dispose",
    "user-memory-dispose",
    "tasks-wait",
    "discord-stop",
    "agent-dispose",
    "browser-display-shutdown",
    "eval-feedback-flush",
    "discord-user-directory-flush",
    "logs-flush",
  ]);
});
