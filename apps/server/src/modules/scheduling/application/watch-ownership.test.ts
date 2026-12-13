import assert from "node:assert/strict";
import test from "node:test";

import type {
  ReminderTask,
  ScheduledTask,
  ScheduledTaskAccessScope,
  WatchTask,
} from "../domain/scheduled-task";
import type { ScheduledTaskStore } from "../ports/scheduled-task-store";
import { hasOwnedWatch, releaseWatchesOwnedByWorker } from "./watch-ownership";

function watch(id: string, ownerWorkerId?: string): WatchTask {
  return {
    kind: "watch",
    id,
    channelId: "channel-1",
    accessScope: "user:user-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    schedule: { type: "every", minutes: 5 },
    nextRunAt: "2026-01-01T01:00:00.000Z",
    name: id,
    script: "check.sh",
    args: [],
    message: "notify",
    enabled: true,
    consecutiveFailures: 0,
    ...(ownerWorkerId ? { ownerWorkerId } : {}),
  };
}

class FakeScheduledTaskStore implements ScheduledTaskStore {
  readonly updated: WatchTask[] = [];
  private watches: WatchTask[];

  constructor(initial: readonly WatchTask[]) {
    this.watches = [...initial];
  }

  create(): Promise<void> {
    return Promise.resolve();
  }

  listDue(): Promise<readonly ScheduledTask[]> {
    return Promise.resolve([]);
  }

  listForScope(
    kind: "reminder",
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ReminderTask[]>;
  listForScope(
    kind: "watch",
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly WatchTask[]>;
  listForScope(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ScheduledTask[]> {
    return Promise.resolve(
      this.watches.filter(
        (task) =>
          task.kind === kind && task.channelId === channelId && task.accessScope === accessScope,
      ),
    );
  }

  delete(): Promise<boolean> {
    return Promise.resolve(false);
  }

  update(task: ScheduledTask): Promise<void> {
    if (task.kind === "watch") {
      this.updated.push(task);
      const index = this.watches.findIndex((candidate) => candidate.id === task.id);
      if (index >= 0) this.watches[index] = task;
    }
    return Promise.resolve();
  }
}

const scope = { channelId: "channel-1", accessScope: "user:user-1" as const };

test("detects watches owned by the worker", async () => {
  const store = new FakeScheduledTaskStore([watch("watch-1"), watch("watch-2", "worker-1")]);
  assert.equal(await hasOwnedWatch(store, scope, "worker-1"), true);
  assert.equal(await hasOwnedWatch(store, scope, "worker-2"), false);
});

test("releases only the watches owned by the worker", async () => {
  const store = new FakeScheduledTaskStore([
    watch("watch-1", "worker-1"),
    watch("watch-2", "worker-2"),
    watch("watch-3", "worker-1"),
  ]);
  await releaseWatchesOwnedByWorker(store, scope, "worker-1");
  assert.deepEqual(
    store.updated.map((task) => task.id),
    ["watch-1", "watch-3"],
  );
  assert.ok(store.updated.every((task) => task.ownerWorkerId === undefined));
});
