import assert from "node:assert/strict";
import test from "node:test";

import { createStubExtensionToolContext } from "../../testing/test-stubs";
import type { FollowUp } from "@modules/proactivity/domain/follow-up";
import type { ProactiveSignal } from "@modules/proactivity/domain/proactive-signal";
import { isRecord } from "@shared/kernel/type-guards";

import type { ProactiveToolOperations } from "@modules/proactivity/ports/proactive-operations";
import { createProactiveTools } from "./proactive";

const followUp: FollowUp = {
  version: 1,
  id: "follow-up-1",
  channelId: "channel-a",
  accessScope: "owner:123",
  subject: "天気を確認する",
  watcher: { kind: "watch", id: "watch-1" },
  cadenceLabel: "5分ごと",
  status: "active",
  createdAt: "2026-11-20T00:00:00.000Z",
  updatedAt: "2026-11-20T00:00:00.000Z",
};

const signal: ProactiveSignal = {
  version: 1,
  id: "signal-1",
  channelId: "channel-a",
  accessScope: "owner:123",
  audience: "owner",
  source: { kind: "watch", ref: "watch-1" },
  topic: "在庫監視",
  title: "在庫減少",
  summary: "在庫が3個になりました",
  urgency: "today",
  dedupeKey: "dedupe-1",
  observedAt: "2026-11-20T00:00:00.000Z",
  status: "queued",
};

function createCoordinator(
  overrides: Partial<ProactiveToolOperations> = {},
): ProactiveToolOperations {
  return {
    async createFollowUp() {
      return followUp;
    },
    async listFollowUps() {
      return [];
    },
    async closeFollowUp() {
      return true;
    },
    async listQueuedSignals() {
      return [];
    },
    async dismissSignal() {
      return true;
    },
    ...overrides,
  };
}

function textOf(result: { content: readonly unknown[] }): string {
  const block = result.content[0];
  return isRecord(block) && block.type === "text" && typeof block.text === "string"
    ? block.text
    : "";
}

test("creates follow-ups and reports the watcher cadence", async () => {
  const inputs: unknown[] = [];
  const coordinator = createCoordinator({
    async createFollowUp(input) {
      inputs.push(input);
      return followUp;
    },
  });
  const tools = createProactiveTools(coordinator, "channel-a", "owner:123");
  const ctx = await createStubExtensionToolContext();

  const result = await tools[0].execute(
    "tool-call",
    { subject: "天気を確認する", watcher_kind: "watch", watcher_id: "watch-1" },
    undefined,
    undefined,
    ctx,
  );

  assert.deepEqual(inputs, [
    {
      channelId: "channel-a",
      accessScope: "owner:123",
      ownerFeaturesAllowed: false,
      subject: "天気を確認する",
      watcher: { kind: "watch", id: "watch-1" },
    },
  ]);
  assert.match(textOf(result), /follow-up-1/u);
  assert.match(textOf(result), /5分ごと/u);

  const failing = createProactiveTools(
    createCoordinator({
      async createFollowUp() {
        throw new Error("The requested watch target was not found in this conversation.");
      },
    }),
    "channel-a",
    "owner:123",
  );
  await assert.rejects(
    failing[0].execute(
      "tool-call",
      { subject: "天気を確認する", watcher_kind: "reminder", watcher_id: "missing" },
      undefined,
      undefined,
      ctx,
    ),
    /was not found/u,
  );
});

test("lists follow-ups one line each or reports an empty ledger", async () => {
  const ctx = await createStubExtensionToolContext();
  const emptyTools = createProactiveTools(createCoordinator(), "channel-a", "owner:123");
  const emptyResult = await emptyTools[1].execute("tool-call", {}, undefined, undefined, ctx);
  assert.equal(textOf(emptyResult), "No follow-ups in this conversation.");

  const tools = createProactiveTools(
    createCoordinator({
      async listFollowUps() {
        return [followUp, { ...followUp, id: "follow-up-2", subject: "リリースを確認する" }];
      },
    }),
    "channel-a",
    "owner:123",
  );
  const result = await tools[1].execute("tool-call", {}, undefined, undefined, ctx);
  assert.deepEqual(textOf(result).split("\n"), [
    "天気を確認する (5分ごと / active)",
    "リリースを確認する (5分ごと / active)",
  ]);
});

test("lists queued signals and dismisses them by id", async () => {
  const dismissed: unknown[] = [];
  const tools = createProactiveTools(
    createCoordinator({
      async listQueuedSignals() {
        return [signal, { ...signal, id: "signal-2", summary: "二つ目" }];
      },
      async dismissSignal(channelId, accessScope, id) {
        dismissed.push({ channelId, accessScope, id });
        return id === "signal-1";
      },
    }),
    "channel-a",
    "owner:123",
  );
  const ctx = await createStubExtensionToolContext();

  const list = await tools[3].execute("tool-call", {}, undefined, undefined, ctx);
  assert.deepEqual(textOf(list).split("\n"), [
    "ID: signal-1 / title: 在庫減少 / topic: 在庫監視 / summary: 在庫が3個になりました / urgency: today",
    "ID: signal-2 / title: 在庫減少 / topic: 在庫監視 / summary: 二つ目 / urgency: today",
  ]);
  assert.deepEqual(list.details.signals, [
    {
      id: "signal-1",
      title: "在庫減少",
      topic: "在庫監視",
      summary: "在庫が3個になりました",
      urgency: "today",
    },
    {
      id: "signal-2",
      title: "在庫減少",
      topic: "在庫監視",
      summary: "二つ目",
      urgency: "today",
    },
  ]);

  const empty = createProactiveTools(createCoordinator(), "channel-a", "owner:123");
  const emptyResult = await empty[3].execute("tool-call", {}, undefined, undefined, ctx);
  assert.equal(textOf(emptyResult), "No queued signals in this conversation.");

  const removed = await tools[4].execute(
    "tool-call",
    { id: "signal-1" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(textOf(removed), "Dismissed signal signal-1.");
  const missing = await tools[4].execute("tool-call", { id: "missing" }, undefined, undefined, ctx);
  assert.match(textOf(missing), /Signal not found/u);
  assert.deepEqual(dismissed, [
    { channelId: "channel-a", accessScope: "owner:123", id: "signal-1" },
    { channelId: "channel-a", accessScope: "owner:123", id: "missing" },
  ]);
});

test("closes a follow-up and distinguishes a missing one", async () => {
  const closed: unknown[] = [];
  const tools = createProactiveTools(
    createCoordinator({
      async closeFollowUp(channelId, accessScope, id, status) {
        closed.push({ channelId, accessScope, id, status });
        return id === "follow-up-1";
      },
    }),
    "channel-a",
    "owner:123",
  );
  const ctx = await createStubExtensionToolContext();

  const done = await tools[2].execute(
    "tool-call",
    { id: "follow-up-1", status: "done" },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(done), /done/u);
  assert.deepEqual(closed, [
    { channelId: "channel-a", accessScope: "owner:123", id: "follow-up-1", status: "done" },
  ]);

  const missing = await tools[2].execute(
    "tool-call",
    { id: "missing", status: "dismissed" },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(missing), /Follow-up not found/u);
});
