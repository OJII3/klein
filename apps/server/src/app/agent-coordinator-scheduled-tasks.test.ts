import assert from "node:assert/strict";
import test from "node:test";

import {
  createDiscordAccessPolicy,
  type DiscordAccess,
} from "@modules/discord/domain/discord-access-policy";
import type {
  ReminderTask,
  ScheduledTask,
  ScheduledTaskAccessScope,
  WatchTask,
} from "@modules/scheduling/domain/scheduled-task";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";

import {
  createHarness,
  createMessage,
  createProactiveStub,
  eventText,
} from "./agent-coordinator-test-helpers";
import {
  FileChannelSessionStateStore,
  getChannelRotationBucket,
} from "./channel-session-state-store";
import { createTempDir } from "../testing/temp-dir";

function createScheduledTaskStore(initial: ScheduledTask) {
  let stored: ScheduledTask | undefined = initial;
  async function listForScope(
    kind: "reminder",
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ReminderTask[]>;
  async function listForScope(
    kind: "watch",
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly WatchTask[]>;
  async function listForScope(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ScheduledTask[]>;
  async function listForScope(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ScheduledTask[]> {
    return stored &&
      stored.kind === kind &&
      stored.channelId === channelId &&
      stored.accessScope === accessScope
      ? [stored]
      : [];
  }
  const store: ScheduledTaskStore = {
    async create(task: ScheduledTask) {
      stored = task;
    },
    listForScope,
    async listDue(now: number) {
      return stored && Date.parse(stored.nextRunAt) <= now ? [stored] : [];
    },
    async delete(
      kind: ScheduledTask["kind"],
      channelId: string,
      accessScope: ScheduledTaskAccessScope,
      taskId: string,
    ) {
      if (
        stored?.id !== taskId ||
        stored.kind !== kind ||
        stored.channelId !== channelId ||
        stored.accessScope !== accessScope
      )
        return false;
      stored = undefined;
      return true;
    },
    async update(task: ScheduledTask) {
      stored = task;
    },
  };
  return { store, getStored: () => stored };
}

const dueReminder: ReminderTask = {
  kind: "reminder",
  id: "reminder-1",
  channelId: "test-channel",
  accessScope: "public",
  message: "定例会が始まります",
  createdAt: "2026-10-14T00:00:00.000Z",
  schedule: { type: "once", at: "2026-10-14T00:01:00.000Z" },
  nextRunAt: "2026-10-14T00:01:00.000Z",
};

const repeatingReminder: ReminderTask = {
  ...dueReminder,
  id: "reminder-2",
  schedule: { type: "every", minutes: 10 },
};

const dueWatch: WatchTask = {
  kind: "watch",
  id: "watch-1",
  channelId: "test-channel",
  accessScope: "owner:123",
  name: "在庫監視",
  script: "text(args[0]); silent();",
  args: [],
  message: "在庫の変化を確認してください。",
  enabled: true,
  consecutiveFailures: 0,
  createdAt: "2026-10-14T00:00:00.000Z",
  schedule: { type: "every", minutes: 5 },
  nextRunAt: "2026-10-14T00:05:00.000Z",
};

test("starts a reminder worker and keeps the conversation session for conversation", async () => {
  await using temp = await createTempDir("klein-reminder-session-");
  const directory = temp.path;
  const channelSessionStateStore = new FileChannelSessionStateStore(directory);
  const sessionKey = "discord-channel:test-channel:public:rotation:2026-10-14";
  await channelSessionStateStore.save({
    conversationKey: { kind: "discord", channelId: dueReminder.channelId },
    accessScope: "public",
    sessionKey,
    lastActivityAt: null,
    lastRotationDate: "2026-10-14",
    hasActivitySinceRotation: false,
  });
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
    channelSessionStateStore,
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
  });

  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    assert.deepEqual(harness.createdSessionKeys, []);
    assert.equal(harness.workerStarts.length, 1);
    assert.deepEqual(harness.workerStarts[0]?.conversationKey, {
      kind: "discord",
      channelId: "test-channel",
    });
    assert.equal(harness.workerStarts[0]?.accessScope, "public");
    assert.equal(harness.workerStarts[0]?.closeAfterResult, true);
    assert.match(harness.workerStarts[0]?.prompt ?? "", /定例会が始まります/u);
    const stored = reminders.getStored();
    assert.ok(stored?.kind === "reminder");
    assert.match(stored.runningWorkerId ?? "", /^reminder:reminder-1:/u);
    assert.equal(stored.runningWorkerId, harness.workerStarts[0]?.id);
    assert.equal(stored.attempts, 1);

    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "reply", "ありがとう"),
    );
    assert.deepEqual(harness.createdSessionKeys, [sessionKey]);
    assert.equal(
      harness.prompts.get(sessionKey.slice("discord-channel:".length))?.[0]?.event.type,
      "discord.message",
    );
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("tells a one-time reminder worker that the reminder ends with this notification", async () => {
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    const prompt = harness.workerStarts[0]?.prompt ?? "";
    assert.match(prompt, /The following reminder is one-time and will be deleted\./u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("does not describe a repeating reminder as one-time to its worker", async () => {
  const reminders = createScheduledTaskStore(repeatingReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    assert.doesNotMatch(harness.workerStarts[0]?.prompt ?? "", /one-time/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("starts a reminder worker without rotating the conversation session", async () => {
  await using temp = await createTempDir("klein-reminder-rotation-");
  const directory = temp.path;
  const channelSessionStateStore = new FileChannelSessionStateStore(directory);
  const oldKey = "discord-channel:test-channel:public:rotation:2000-01-01";
  await channelSessionStateStore.save({
    conversationKey: { kind: "discord", channelId: dueReminder.channelId },
    accessScope: "public",
    sessionKey: oldKey,
    lastActivityAt: Date.now() - 2 * 60 * 60 * 1000,
    lastRotationDate: "2000-01-01",
    hasActivitySinceRotation: true,
  });
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
    channelSessionStateStore,
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    assert.deepEqual(harness.createdSessionKeys, []);
    assert.equal(harness.workerStarts.length, 1);
    const stored = reminders.getStored();
    assert.ok(stored?.kind === "reminder");
    assert.equal(stored.runningWorkerId, harness.workerStarts[0]?.id);
    assert.equal(stored.attempts, 1);
    const state = await channelSessionStateStore.getOrCreate(
      { kind: "discord", channelId: dueReminder.channelId },
      getChannelRotationBucket(Date.now()),
    );
    assert.equal(state.sessionKey, oldKey);
    assert.equal(state.handoffContext, undefined);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("starts a reminder worker without prompting an active channel agent", async () => {
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
  });
  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("test-channel", "first", "こんにちは"),
    );
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    assert.deepEqual(harness.createdSessionKeys, ["discord-channel:test-channel"]);
    assert.deepEqual(
      harness.prompts.get("test-channel")?.map((turn) => turn.event.type),
      ["discord.message"],
    );
    assert.equal(harness.workerStarts.length, 1);
    const stored = reminders.getStored();
    assert.ok(stored?.kind === "reminder");
    assert.equal(stored.runningWorkerId, harness.workerStarts[0]?.id);
    assert.equal(stored.attempts, 1);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

for (const { scope, access, owner, delivered } of [
  { scope: "public", access: "allow", owner: "123", delivered: true },
  { scope: "public", access: "deny", owner: "123", delivered: false },
  { scope: "public", access: "owner", owner: "123", delivered: false },
  { scope: "owner:123", access: "owner", owner: "123", delivered: true },
  { scope: "owner:123", access: "allow", owner: "123", delivered: false },
  { scope: "owner:123", access: "deny", owner: "123", delivered: false },
  { scope: "owner:123", access: "owner", owner: "456", delivered: false },
  { scope: "owner:123", access: "owner", owner: undefined, delivered: false },
] satisfies Array<{
  scope: ReminderTask["accessScope"];
  access: DiscordAccess;
  owner: string | undefined;
  delivered: boolean;
}>) {
  test(`rechecks reminder scope ${scope} against ${access} with owner ${owner}`, async () => {
    const reminder = { ...dueReminder, accessScope: scope };
    const reminders = createScheduledTaskStore(reminder);
    const harness = createHarness({
      scheduledTaskStore: reminders.store,
      ownerUserId: owner,
      accessPolicy: createDiscordAccessPolicy({ default: access, directMessages: "deny" }, owner),
    });
    try {
      await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
      assert.equal(harness.createdSessionKeys.length, 0);
      assert.equal(harness.workerStarts.length, delivered ? 1 : 0);
      const stored = reminders.getStored();
      assert.ok(stored?.kind === "reminder");
      assert.equal(stored.runningWorkerId !== undefined, delivered);
      if (delivered) {
        assert.equal(stored.runningWorkerId, harness.workerStarts[0]?.id);
        assert.equal(stored.attempts, 1);
        assert.deepEqual(harness.workerStarts[0]?.conversationKey, {
          kind: "discord",
          channelId: "test-channel",
        });
        assert.equal(harness.workerStarts[0]?.accessScope, scope);
        assert.equal(harness.workerStarts[0]?.ownerFeaturesAllowed, scope.startsWith("owner:"));
      }
    } finally {
      await harness.agentCoordinator.dispose();
    }
  });
}

test("delivers a linked user's reminder while the channel link remains", async () => {
  const reminder: ReminderTask = { ...dueReminder, accessScope: "user:456" };
  const reminders = createScheduledTaskStore(reminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
    ownerUserId: "123",
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "deny" },
      "123",
      undefined,
      (target) => (target.channelId === "test-channel" ? "456" : undefined),
    ),
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    assert.equal(harness.workerStarts.length, 1);
    assert.equal(harness.workerStarts[0]?.accessScope, "user:456");
    assert.equal(harness.workerStarts[0]?.ownerFeaturesAllowed, false);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("advances a recurring reminder when its worker result is delivered", async () => {
  const reminder: ReminderTask = {
    ...dueReminder,
    schedule: { type: "daily", time: "09:00" },
  };
  const reminders = createScheduledTaskStore(reminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    const running = reminders.getStored();
    assert.ok(running?.kind === "reminder");
    assert.equal(running.channelId, reminder.channelId);
    assert.equal(running.accessScope, reminder.accessScope);
    assert.equal(running.nextRunAt, reminder.nextRunAt);
    assert.equal(running.runningWorkerId, harness.workerStarts[0]?.id);
    assert.equal(running.attempts, 1);
    assert.equal(harness.workerStarts.length, 1);

    const before = Date.now();
    const workerId = harness.workerStarts[0]?.id;
    assert.ok(workerId);
    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: reminder.channelId },
      reminder.accessScope,
      { workerId, status: "completed", text: "定例会が始まります" },
    );

    const stored = reminders.getStored();
    assert.ok(stored?.kind === "reminder");
    assert.ok(Date.parse(stored.nextRunAt) > before);
    assert.equal(stored.channelId, reminder.channelId);
    assert.equal(stored.accessScope, reminder.accessScope);
    assert.equal(stored.runningWorkerId, undefined);
    assert.equal(stored.attempts, undefined);
    assert.equal(stored.lastError, undefined);
    assert.equal("sessionKey" in stored, false);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("completes a one-time reminder when its worker result is delivered", async () => {
  const completedWatchers: { kind: string; id: string }[] = [];
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
    proactive: createProactiveStub({
      async markWatcherCompleted(kind, id) {
        completedWatchers.push({ kind, id });
      },
    }),
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    const workerId = harness.workerStarts[0]?.id;
    assert.ok(workerId);
    assert.match(workerId, /^reminder:reminder-1:/u);
    assert.ok(reminders.getStored());

    await harness.agentCoordinator.deliverWorkerResult(
      { kind: "discord", channelId: dueReminder.channelId },
      dueReminder.accessScope,
      { workerId, status: "completed", text: "定例会が始まります" },
    );

    assert.equal(reminders.getStored(), undefined);
    assert.deepEqual(
      completedWatchers.filter((watcher) => watcher.kind === "reminder"),
      [{ kind: "reminder", id: "reminder-1" }],
    );
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("releases a reminder when its worker closes without a result", async () => {
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:02:00.000Z"));
    const workerId = harness.workerStarts[0]?.id;
    assert.ok(workerId);

    await harness.agentCoordinator.releaseWorkerSchedules({
      id: workerId,
      conversationKey: { kind: "discord", channelId: dueReminder.channelId },
      accessScope: dueReminder.accessScope,
    });

    const stored = reminders.getStored();
    assert.ok(stored?.kind === "reminder");
    assert.equal(stored.runningWorkerId, undefined);
    assert.equal(stored.attempts, 1);
    assert.match(stored.lastError ?? "", /closed/u);
    assert.equal(stored.nextRunAt, dueReminder.nextRunAt);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("delivers a watch when the script calls wake()", async () => {
  let decision: "wake" | "silent" = "silent";
  const runner: WatchCheckRunner = {
    async run() {
      return { output: "two", decision, exitCode: 0, durationMs: 1, state: { runs: 1 } };
    },
  };
  const watches = createScheduledTaskStore({ ...dueWatch });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.now());
    const silent = watches.getStored();
    assert.ok(silent?.kind === "watch");
    assert.deepEqual(silent.state, { runs: 1 });
    assert.equal(harness.prompts.size, 0);

    decision = "wake";
    await harness.agentCoordinator.deliverDueTasks(Date.parse(silent.nextRunAt));
    await harness.taskCoordinator.waitForCompletion();
    const first = watches.getStored();
    assert.ok(first?.kind === "watch");
    assert.ok(first.lastTriggeredAt);
    assert.deepEqual(first.state, { runs: 1 });
    const events = harness.prompts.get("test-channel:owner:123");
    assert.equal(events?.length, 1);
    assert.equal(events?.[0]?.event.type, "watch.triggered");
    assert.equal(events?.[0]?.event.source, "watch");
    assert.match(eventText(events?.[0]?.event), /two/u);
    const inboxItem = harness.inbox.list().find((item) => item.kind === "agent.event");
    assert.equal(inboxItem?.status, "done");
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("resumes the worker that registered a watch instead of the conversation", async () => {
  const runner: WatchCheckRunner = {
    async run() {
      return { output: "changed", decision: "wake", exitCode: 0, durationMs: 1, state: {} };
    },
  };
  const watches = createScheduledTaskStore({ ...dueWatch, ownerWorkerId: "worker-1" });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
    workerSendResult: true,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:05:00.000Z"));
    assert.deepEqual(
      harness.workerSends.map((send) => ({ scope: send.scope, workerId: send.workerId })),
      [
        {
          scope: {
            conversationKey: { kind: "discord", channelId: "test-channel" },
            accessScope: "owner:123",
          },
          workerId: "worker-1",
        },
      ],
    );
    assert.match(harness.workerSends[0]?.message ?? "", /changed/u);
    assert.equal(harness.prompts.size, 0);
    const stored = watches.getStored();
    assert.ok(stored?.kind === "watch");
    assert.ok(stored.lastTriggeredAt);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("delivers a worker watch to the conversation when the worker is gone", async () => {
  const runner: WatchCheckRunner = {
    async run() {
      return { output: "changed", decision: "wake", exitCode: 0, durationMs: 1, state: {} };
    },
  };
  const watches = createScheduledTaskStore({ ...dueWatch, ownerWorkerId: "worker-1" });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:05:00.000Z"));
    await harness.taskCoordinator.waitForCompletion();
    assert.deepEqual(
      harness.workerSends.map((send) => send.workerId),
      ["worker-1"],
    );
    const events = harness.prompts.get("test-channel:owner:123");
    assert.equal(events?.[0]?.event.type, "watch.triggered");
    assert.match(eventText(events?.[0]?.event), /changed/u);
    const stored = watches.getStored();
    assert.ok(stored?.kind === "watch");
    assert.equal(stored.ownerWorkerId, undefined);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("persists watch state even when the check does not notify", async () => {
  const runner: WatchCheckRunner = {
    async run() {
      return { output: "", decision: "silent", exitCode: 0, durationMs: 1, state: { runs: 3 } };
    },
  };
  const watches = createScheduledTaskStore({ ...dueWatch });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:05:00.000Z"));
    const stored = watches.getStored();
    assert.ok(stored?.kind === "watch");
    assert.deepEqual(stored.state, { runs: 3 });
    assert.equal(harness.prompts.size, 0);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("delivers a public watch without an access policy", async () => {
  const runner: WatchCheckRunner = {
    async run() {
      return { output: "hello", decision: "wake", exitCode: 0, durationMs: 1, state: {} };
    },
  };
  const watches = createScheduledTaskStore({
    ...dueWatch,
    accessScope: "public",
  });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.now());
    await harness.taskCoordinator.waitForCompletion();
    const events = harness.prompts.get("test-channel");
    assert.equal(events?.[0]?.event.type, "watch.triggered");
    assert.match(eventText(events?.[0]?.event), /hello/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("reschedules a disallowed watch instead of rechecking it every tick", async () => {
  const watches = createScheduledTaskStore({ ...dueWatch, accessScope: "public" });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "deny", directMessages: "deny" }),
  });
  try {
    const dueAt = Date.parse("2026-10-14T00:05:00.000Z");
    await harness.agentCoordinator.deliverDueTasks(dueAt);
    const stored = watches.getStored();
    assert.ok(stored?.kind === "watch");
    assert.equal(stored.nextRunAt, "2026-10-14T00:10:00.000Z");
    assert.equal(harness.channelLocationCalls.length, 1);
    assert.equal(harness.prompts.size, 0);

    await harness.agentCoordinator.deliverDueTasks(dueAt + 10_000);
    assert.equal(harness.channelLocationCalls.length, 1);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("skips a disallowed one-time reminder without rechecking it every tick", async () => {
  const reminders = createScheduledTaskStore(dueReminder);
  const harness = createHarness({
    scheduledTaskStore: reminders.store,
    accessPolicy: createDiscordAccessPolicy({ default: "deny", directMessages: "deny" }),
  });
  try {
    const dueAt = Date.parse("2026-10-14T00:02:00.000Z");
    await harness.agentCoordinator.deliverDueTasks(dueAt);
    assert.equal(harness.channelLocationCalls.length, 1);
    assert.ok(reminders.getStored());

    await harness.agentCoordinator.deliverDueTasks(dueAt + 10_000);
    assert.equal(harness.channelLocationCalls.length, 1);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("does not deliver or recreate a watch deleted while its check runs", async () => {
  const watches = createScheduledTaskStore({ ...dueWatch });
  const runner: WatchCheckRunner = {
    async run() {
      await watches.store.delete("watch", "test-channel", "owner:123", "watch-1");
      return { output: "changed", decision: "wake", exitCode: 0, durationMs: 1, state: {} };
    },
  };
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:05:00.000Z"));
    assert.equal(watches.getStored(), undefined);
    assert.equal(harness.prompts.size, 0);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("uses the check time for the next interval run", async () => {
  const runner: WatchCheckRunner = {
    async run() {
      return { output: "changed", decision: "wake", exitCode: 0, durationMs: 1, state: {} };
    },
  };
  const watches = createScheduledTaskStore({ ...dueWatch });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.parse("2026-10-14T00:05:00.000Z"));
    const stored = watches.getStored();
    assert.ok(stored?.kind === "watch");
    assert.equal(stored.nextRunAt, "2026-10-14T00:10:00.000Z");
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("delivers watch check failures to the agent as events", async () => {
  const runner: WatchCheckRunner = {
    async run() {
      throw new Error("check failed");
    },
  };
  const watches = createScheduledTaskStore({ ...dueWatch });
  const harness = createHarness({
    scheduledTaskStore: watches.store,
    accessPolicy: createDiscordAccessPolicy({ default: "owner", directMessages: "deny" }, "123"),
    ownerUserId: "123",
    watchCheckRunner: runner,
  });
  try {
    await harness.agentCoordinator.deliverDueTasks(Date.now());
    await harness.taskCoordinator.waitForCompletion();
    const stored = watches.getStored();
    assert.ok(stored?.kind === "watch");
    assert.equal(stored.lastStatus, "error");
    assert.match(stored.lastError ?? "", /check failed/u);
    assert.equal(stored.consecutiveFailures, 1);
    const turns = [...harness.prompts.values()].flat();
    assert.equal(turns.length, 1);
    assert.equal(turns[0]?.event.type, "watch.failed");
    assert.match(eventText(turns[0]?.event), /check failed/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});
