import assert from "node:assert/strict";
import test from "node:test";

import { createDiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import type { ProactiveSignal } from "@modules/proactivity/domain/proactive-signal";
import type { InitiativeGoalResult } from "@modules/initiative/ports/initiative-operations";
import type { InitiativeGoal } from "@modules/initiative/domain/initiative-goal";

import {
  createHarness,
  createMessage,
  createProactiveStub,
  eventText,
} from "./agent-coordinator-test-helpers";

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

test("uses the same worker result event id for redelivery of the same result", async () => {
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
    assert.equal(turns.length, 4);
    assert.equal(turns[1]?.event.id, turns[2]?.event.id);
    assert.notEqual(turns[1]?.event.id, turns[3]?.event.id);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("distinguishes worker results with identical text by result id", async () => {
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
    assert.equal(turns.length, 4);
    assert.equal(turns[1]?.event.id, turns[2]?.event.id);
    assert.notEqual(turns[1]?.event.id, turns[3]?.event.id);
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
