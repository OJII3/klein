import assert from "node:assert/strict";
import test from "node:test";

import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { AgentEvent } from "@shared/model/agent/agent-event";
import type { ProactiveSignal } from "@shared/model/proactivity/proactive-signal";
import type { InitiativeGoalResult } from "@modules/initiative/ports/initiative-operations";
import type { InitiativeGoal } from "@modules/initiative/domain/initiative-goal";

import {
  createHarness,
  createMessage,
  createProactiveStub,
  eventText,
} from "@testing/agent-coordinator-test-helpers";
import { MemoryInbox } from "../../testing/memory-inbox";

test("delivers a worker result to the conversation agent", async () => {
  const harness = createHarness();
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { workerId: "worker-1", status: "completed", text: "found it" },
    );

    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 2);
    assert.equal(turns[1]?.event.type, "worker.result");
    assert.match(eventText(turns[1]?.event), /found it/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("delivers a worker result started from an approved direct message", async () => {
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "approval" },
      "owner-123",
      undefined,
      undefined,
      undefined,
      (userId) => (userId === "user-456" ? "allow" : undefined),
    ),
    ownerUserId: "owner-123",
    directMessage: true,
  });
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("dm-channel", "m-1", "hello", {
        author: {
          bot: false,
          id: "user-456",
          username: "guest",
          displayName: "ゲスト",
        },
      }),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "dm-channel" },
      "user:user-456",
      { workerId: "worker-1", status: "completed", text: "found it" },
    );

    const turns = harness.prompts.get("dm-channel:user:user-456") ?? [];
    assert.equal(turns.length, 2);
    assert.equal(turns[1]?.event.type, "worker.result");
    assert.match(eventText(turns[1]?.event), /found it/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("does not prompt twice when the same worker result is redelivered", async () => {
  const harness = createHarness();
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    const result = { workerId: "worker-1", status: "completed" as const, text: "found it" };
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      result,
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      result,
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { ...result, text: "different" },
    );

    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 3);
    assert.equal(turns[1]?.event.type, "worker.result");
    assert.equal(turns[2]?.event.type, "worker.result");
    assert.notEqual(turns[1]?.event.id, turns[2]?.event.id);
    const item = harness.inbox.get(
      { kind: "discord", channelId: "test-channel" },
      turns[1]?.event.id ?? "",
    );
    assert.equal(item?.kind, "agent.event");
    assert.equal(item?.status, "done");
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("distinguishes worker results with identical text by result id without prompting duplicates", async () => {
  const harness = createHarness();
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    const base = { workerId: "worker-1", status: "completed" as const, text: "done" };
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { ...base, resultId: "result-1" },
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { ...base, resultId: "result-1" },
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { ...base, resultId: "result-2" },
    );

    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 3);
    assert.equal(turns[1]?.event.id, "worker:worker-1:result-1");
    assert.equal(turns[2]?.event.id, "worker:worker-1:result-2");
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("does not prompt twice when a persisted worker result is redelivered after restart", async () => {
  const inbox = new MemoryInbox();
  const conversationKey = { kind: "discord", channelId: "test-channel" } as const;
  const result = { workerId: "worker-1", status: "completed" as const, text: "found it" };
  const first = createHarness({ inbox });
  try {
    await first.agentCoordinator.deliverWorkerResult(conversationKey, "public", result);
  } finally {
    await first.agentCoordinator.dispose();
  }

  const restarted = createHarness({ inbox });
  try {
    await restarted.agentCoordinator.deliverWorkerResult(conversationKey, "public", result);

    assert.equal(restarted.prompts.get("test-channel")?.length ?? 0, 0);
    assert.equal(restarted.inbox.list().filter((item) => item.kind === "agent.event").length, 1);
  } finally {
    await restarted.agentCoordinator.dispose();
  }
});

test("finishes a completed worker result turn without prompting again and still runs its completion mark", async () => {
  const completed: { kind: string; id: string }[] = [];
  const harness = createHarness({
    proactive: createProactiveStub({
      async markWatcherCompleted(kind, id) {
        completed.push({ kind, id });
      },
    }),
    runtime: {
      turnProgress: (eventId) => (eventId.startsWith("worker:") ? "completed" : "none"),
    },
  });
  try {
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { workerId: "worker-1", status: "completed", text: "found it" },
    );

    assert.equal(harness.prompts.get("test-channel")?.length ?? 0, 0);
    const item = harness.inbox.list().find((entry) => entry.kind === "agent.event");
    assert.equal(item?.status, "done");
    assert.deepEqual(completed, [{ kind: "worker", id: "worker-1" }]);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("delivers an initiative result as an interrupt event", async () => {
  const delivered: string[] = [];
  const surfaced: { readonly ids: readonly string[]; readonly mode: string }[] = [];
  const initiativeResult = createInitiativeResult();
  const harness = createHarness({
    proactive: createProactiveStub({
      async markSignalsSurfaced(signals, mode) {
        surfaced.push({ ids: signals.map((signal) => signal.id), mode });
      },
    }),
    initiative: {
      async handleWorkerResult() {
        return initiativeResult;
      },
      async markResultDelivered(goalId) {
        delivered.push(goalId);
      },
    },
  });

  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { workerId: "worker-1", status: "completed", text: "ignored" },
    );

    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 2);
    assert.equal(turns[1]?.event.type, "initiative.result");
    assert.match(eventText(turns[1]?.event), /店を3軒見つけた/u);
    assert.match(
      eventText(turns[1]?.event),
      /Premise captured at: 2026-11-21T12:00:00\+09:00 \(JST: /u,
    );
    assert.match(eventText(turns[1]?.event), /Executed at: 2026-11-22T12:00:00\+09:00 \(JST: /u);
    assert.match(eventText(turns[1]?.event), /Elapsed since premise capture: 24\.0 hours/u);
    assert.match(eventText(turns[1]?.event), /say the situation changed/u);
    assert.deepEqual(surfaced, [{ ids: ["signal-1"], mode: "interrupt" }]);
    assert.deepEqual(delivered, ["goal-1"]);
    const item = harness.inbox.get(
      { kind: "discord", channelId: "test-channel" },
      "initiative:goal-1:signal-1",
    );
    assert.equal(item?.kind, "agent.event");
    assert.equal(item?.status, "done");
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("does not prompt twice when the same initiative result is redelivered", async () => {
  const delivered: string[] = [];
  const surfaced: string[] = [];
  const harness = createHarness({
    proactive: createProactiveStub({
      async markSignalsSurfaced(signals) {
        surfaced.push(...signals.map((signal) => signal.id));
      },
    }),
    initiative: {
      async handleWorkerResult() {
        return createInitiativeResult();
      },
      async markResultDelivered(goalId) {
        delivered.push(goalId);
      },
    },
  });

  try {
    const conversationKey = { kind: "discord", channelId: "test-channel" } as const;
    const result = { workerId: "worker-1", status: "completed" as const, text: "ignored" };
    await harness.agentCoordinator.deliverWorkerResult(conversationKey, "public", result);
    await harness.agentCoordinator.deliverWorkerResult(conversationKey, "public", result);

    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.event.type, "initiative.result");
    assert.deepEqual(surfaced, ["signal-1"]);
    assert.deepEqual(delivered, ["goal-1"]);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

function createInitiativeResult(): InitiativeGoalResult {
  return {
    goal: makeInitiativeGoal(),
    decision: { mode: "interrupt", reason: "test" },
    signal: makeInitiativeSignal(),
    resultText: "店を3軒見つけた",
    failed: false,
  };
}

function makeInitiativeGoal(): InitiativeGoal {
  return {
    version: 1,
    id: "goal-1",
    channelId: "test-channel",
    accessScope: "public",
    title: "店を調べる",
    rationale: "店の話をしていた",
    source: { kind: "conversation", messageIds: ["m1"] },
    plan: "好みに合う店を3軒調べる",
    dueAt: "2026-11-22T12:00:00+09:00",
    expiresAt: "2026-11-23T12:00:00+09:00",
    risk: "low",
    status: "ready",
    dedupeKey: "goal-dedupe",
    createdBy: "planner",
    createdAt: "2026-11-21T12:00:00+09:00",
    updatedAt: "2026-11-22T12:00:00+09:00",
  };
}

function makeInitiativeSignal(): ProactiveSignal {
  return {
    version: 1,
    id: "signal-1",
    channelId: "test-channel",
    accessScope: "public",
    audience: "public",
    source: { kind: "goal", ref: "goal-1" },
    topic: "店を調べる",
    title: "候補店を3軒発見",
    summary: "店を3軒見つけた",
    urgency: "now",
    dedupeKey: "signal-dedupe",
    observedAt: "2026-11-21T12:00:00.000Z",
    status: "queued",
    delivery: { mode: "interrupt" },
  };
}

test("translates completed English worker results before prompting the conversation agent", async () => {
  const calls: string[] = [];
  const harness = createHarness({
    workerResultTranslator: {
      async translate(request) {
        calls.push(request.text);
        return {
          text: "調査した結果、設定ファイルが見つかった。",
          model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
        };
      },
    },
  });
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      {
        workerId: "worker-1",
        status: "completed",
        text: "Checked the workspace and found the configuration file.",
      },
    );

    assert.deepEqual(calls, ["Checked the workspace and found the configuration file."]);
    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 2);
    assert.equal(turns[1]?.event.type, "worker.result");
    assert.match(eventText(turns[1]?.event), /調査した結果、設定ファイルが見つかった。/u);
    assert.doesNotMatch(eventText(turns[1]?.event), /Checked the workspace/u);
    assert.deepEqual(turns[1]?.event.workerResultTranslation, {
      workerId: "worker-1",
      originalText: "Checked the workspace and found the configuration file.",
      translatedText: "調査した結果、設定ファイルが見つかった。",
      model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
    });
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("translates completed English initiative results before prompting the conversation agent", async () => {
  const calls: string[] = [];
  const harness = createHarness({
    workerResultTranslator: {
      async translate(request) {
        calls.push(request.text);
        return {
          text: "調査した結果、設定ファイルが見つかった。",
          model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
        };
      },
    },
    initiative: {
      async handleWorkerResult() {
        return {
          ...createInitiativeResult(),
          resultText: "Checked the workspace and found the configuration file.",
        };
      },
      async markResultDelivered() {},
    },
  });
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { workerId: "worker-1", status: "completed", text: "ignored" },
    );

    assert.deepEqual(calls, ["Checked the workspace and found the configuration file."]);
    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 2);
    assert.equal(turns[1]?.event.type, "initiative.result");
    assert.match(eventText(turns[1]?.event), /調査した結果、設定ファイルが見つかった。/u);
    assert.doesNotMatch(eventText(turns[1]?.event), /Checked the workspace/u);
    assert.deepEqual(turns[1]?.event.workerResultTranslation, {
      workerId: "initiative:goal-1",
      originalText: "Checked the workspace and found the configuration file.",
      translatedText: "調査した結果、設定ファイルが見つかった。",
      model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
      source: "initiative",
    });
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("fails open with the original worker result when worker result translation throws", async () => {
  const harness = createHarness({
    workerResultTranslator: {
      async translate() {
        throw new Error("translation timeout");
      },
    },
  });
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      {
        workerId: "worker-1",
        status: "completed",
        text: "Investigated the error and restarted the service.",
      },
    );

    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 2);
    assert.match(eventText(turns[1]?.event), /Investigated the error and restarted the service\./u);
    assert.equal(turns[1]?.event.workerResultTranslation, undefined);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("skips worker result translation for failed workers, reminders, and already-Japanese results", async () => {
  const calls: string[] = [];
  const harness = createHarness({
    workerResultTranslator: {
      async translate(request) {
        calls.push(request.text);
        return {
          text: "should not be used",
          model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
        };
      },
    },
  });
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "m-1", "hello"),
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      { workerId: "worker-1", status: "failed", text: "", error: "command exited 1" },
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      {
        workerId: "reminder:rem-1:2026-01-01T00:00:00.000Z",
        status: "completed",
        text: "Reminder: check the build",
      },
    );
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: "test-channel" },
      "public",
      {
        workerId: "worker-2",
        status: "completed",
        text: "`config.json` を確認したけど問題なかった。",
      },
    );

    assert.deepEqual(calls, []);
    const turns = harness.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 4);
    assert.match(eventText(turns[1]?.event), /command exited 1/u);
    assert.match(eventText(turns[2]?.event), /Reminder: check the build/u);
    assert.match(eventText(turns[3]?.event), /問題なかった。/u);
    assert.equal(turns[1]?.event.workerResultTranslation, undefined);
    assert.equal(turns[2]?.event.workerResultTranslation, undefined);
    assert.equal(turns[3]?.event.workerResultTranslation, undefined);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("runs a worker result turn with the result's saved owner feature flag", async () => {
  for (const ownerFeaturesAllowed of [false, true, undefined] as const) {
    const harness = createHarness({
      accessPolicy: createDiscordAccessPolicy(
        { default: "owner", directMessages: "deny" },
        "owner-123",
      ),
      ownerUserId: "owner-123",
    });
    try {
      await harness.agentCoordinator.deliverWorkerResult(
        { kind: "discord", channelId: "test-channel" },
        "owner:owner-123",
        {
          workerId: "worker-1",
          resultId: "result-1",
          status: "completed",
          text: "found it",
          ...(ownerFeaturesAllowed !== undefined ? { ownerFeaturesAllowed } : {}),
        },
      );
      assert.deepEqual(harness.ownerFeaturesAllowed, [ownerFeaturesAllowed === true]);
      const item = harness.inbox.get(
        { kind: "discord", channelId: "test-channel" },
        "worker:worker-1:result-1",
      );
      assert.equal(item?.ownerFeaturesAllowed, ownerFeaturesAllowed === true);
    } finally {
      await harness.agentCoordinator.dispose();
    }
  }
});

test("runs an initiative result turn with the goal's saved owner feature flag", async () => {
  for (const ownerFeaturesAllowed of [false, true]) {
    const initiativeResult = {
      ...createInitiativeResult(),
      goal: {
        ...makeInitiativeGoal(),
        accessScope: "owner:owner-123" as const,
        ...(ownerFeaturesAllowed ? { ownerFeaturesAllowed: true } : {}),
      },
    };
    const harness = createHarness({
      accessPolicy: createDiscordAccessPolicy(
        { default: "owner", directMessages: "deny" },
        "owner-123",
      ),
      ownerUserId: "owner-123",
      initiative: {
        async handleWorkerResult() {
          return initiativeResult;
        },
        async markResultDelivered() {},
      },
    });
    try {
      await harness.agentCoordinator.deliverWorkerResult(
        { kind: "discord", channelId: "test-channel" },
        "owner:owner-123",
        { workerId: "worker-1", status: "completed", text: "ignored" },
      );
      assert.deepEqual(harness.ownerFeaturesAllowed, [ownerFeaturesAllowed]);
      const item = harness.inbox.get(
        { kind: "discord", channelId: "test-channel" },
        "initiative:goal-1:signal-1",
      );
      assert.equal(item?.ownerFeaturesAllowed, ownerFeaturesAllowed);
    } finally {
      await harness.agentCoordinator.dispose();
    }
  }
});

test("keeps a worker result queued during shutdown and processes it after restart", async () => {
  const inbox = new MemoryInbox();
  const conversationKey = { kind: "discord", channelId: "test-channel" } as const;
  const paused = createHarness({
    inbox,
    operatingState: new DiscordOperatingState("paused"),
  });
  try {
    await paused.agentCoordinator.deliverWorkerResult(conversationKey, "public", {
      workerId: "worker-1",
      resultId: "result-1",
      status: "completed",
      text: "found it",
    });
    assert.equal(paused.prompts.size, 0);
    assert.equal(paused.inbox.get(conversationKey, "worker:worker-1:result-1")?.status, "pending");
  } finally {
    await paused.agentCoordinator.dispose();
  }

  const restarted = createHarness({ inbox });
  try {
    await restarted.agentCoordinator.initialize();
    const turns = restarted.prompts.get("test-channel") ?? [];
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.event.type, "worker.result");
    assert.equal(restarted.inbox.get(conversationKey, "worker:worker-1:result-1")?.status, "done");
  } finally {
    await restarted.agentCoordinator.dispose();
  }
});

test("throws when a worker result turn fails so the producer can retry it", async () => {
  const inbox = new MemoryInbox();
  const conversationKey = { kind: "discord", channelId: "test-channel" } as const;
  const result = {
    workerId: "worker-1",
    resultId: "result-1",
    status: "completed" as const,
    text: "found it",
  };
  const failing = createHarness({ inbox, runtime: { error: new Error("boom") } });
  try {
    await assert.rejects(
      () => failing.agentCoordinator.deliverWorkerResult(conversationKey, "public", result),
      /boom/u,
    );
    const item = failing.inbox.get(conversationKey, "worker:worker-1:result-1");
    assert.equal(item?.status, "failed");
    assert.equal(item?.attempts, 1);
  } finally {
    await failing.agentCoordinator.dispose();
  }

  const retrying = createHarness({ inbox });
  try {
    await retrying.agentCoordinator.deliverWorkerResult(conversationKey, "public", result);
    assert.equal(retrying.prompts.get("test-channel")?.length, 1);
    const item = retrying.inbox.get(conversationKey, "worker:worker-1:result-1");
    assert.equal(item?.status, "done");
    assert.equal(item?.attempts, 2);
  } finally {
    await retrying.agentCoordinator.dispose();
  }
});

test("throws when a worker result turn is interrupted so the producer can retry it", async () => {
  const inbox = new MemoryInbox();
  const conversationKey = { kind: "discord", channelId: "test-channel" } as const;
  const result = {
    workerId: "worker-1",
    resultId: "result-1",
    status: "completed" as const,
    text: "found it",
  };
  const uncertain = createHarness({ inbox, runtime: { turnProgress: "uncertain" } });
  try {
    await assert.rejects(
      () => uncertain.agentCoordinator.deliverWorkerResult(conversationKey, "public", result),
      /Interrupted while processing an agent event/u,
    );
    assert.equal(
      uncertain.inbox.get(conversationKey, "worker:worker-1:result-1")?.status,
      "interrupted",
    );
  } finally {
    await uncertain.agentCoordinator.dispose();
  }

  const retrying = createHarness({ inbox });
  try {
    await retrying.agentCoordinator.deliverWorkerResult(conversationKey, "public", result);
    assert.equal(retrying.prompts.get("test-channel")?.length, 1);
    assert.equal(retrying.inbox.get(conversationKey, "worker:worker-1:result-1")?.status, "done");
  } finally {
    await retrying.agentCoordinator.dispose();
  }
});

test("does not treat an attempt-limited inbox item as delivered", async () => {
  const inbox = new MemoryInbox();
  const conversationKey = { kind: "discord", channelId: "test-channel" } as const;
  const eventId = "worker:worker-1:result-1";
  const event: AgentEvent = {
    id: eventId,
    occurredAt: "2026-10-14T09:30:42.123Z",
    type: "worker.result",
    source: "worker",
    content: [{ type: "text", text: "found it" }],
  };
  await inbox.enqueue({
    kind: "agent.event",
    id: eventId,
    conversationKey,
    accessScope: "public",
    enqueuedAt: "2026-10-14T09:30:42.123Z",
    event,
  });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.ok(await inbox.claimNext(conversationKey));
    await inbox.recoverClaims();
  }
  const harness = createHarness({ inbox });
  try {
    await assert.rejects(
      () =>
        harness.agentCoordinator.deliverWorkerResult(conversationKey, "public", {
          workerId: "worker-1",
          resultId: "result-1",
          status: "completed",
          text: "found it",
        }),
      /Exceeded 3 attempts/u,
    );
    assert.equal(inbox.get(conversationKey, eventId)?.status, "interrupted");
    assert.equal(harness.prompts.size, 0);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});
