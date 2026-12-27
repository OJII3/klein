import assert from "node:assert/strict";
import test from "node:test";

import { TaskCoordinator } from "./task-coordinator";

test("waitForCompletion waits for tasks spawned while it is waiting", async () => {
  const coordinator = new TaskCoordinator();
  const events: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const first = coordinator.run(async () => {
    await gate;
    events.push("first");
    void coordinator.run(async () => {
      events.push("second");
    });
  });

  const waiting = coordinator.waitForCompletion();
  release();
  await waiting;
  await first;

  assert.deepEqual(events, ["first", "second"]);
});

test("waitForCompletion resolves immediately when no tasks are running", async () => {
  const coordinator = new TaskCoordinator();
  await coordinator.waitForCompletion();
});
