import assert from "node:assert/strict";
import test from "node:test";
import pino from "pino";

import { TaskCoordinator } from "@shared/contracts/task-coordinator";
import {
  CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS,
  DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS,
  INITIATIVE_PLAN_CHECK_INTERVAL_MS,
  PROACTIVE_CHECK_IN_INTERVAL_MS,
  SCHEDULED_TASK_CHECK_INTERVAL_MS,
  WORKER_IDLE_CHECK_INTERVAL_MS,
  createApplicationPeriodicScheduler,
} from "./bootstrap-jobs";
import type { PeriodicTimers } from "./periodic-scheduler";

interface FakeInterval {
  readonly callback: () => void;
  readonly intervalMs: number;
}

function createFakeTimers(): {
  readonly timers: PeriodicTimers;
  readonly intervals: FakeInterval[];
} {
  const intervals: FakeInterval[] = [];
  return {
    intervals,
    timers: {
      setInterval(callback, intervalMs) {
        const interval = { callback, intervalMs };
        intervals.push(interval);
        return intervals.length - 1;
      },
      clearInterval() {},
    },
  };
}

test("schedules every application periodic job exactly once on its intended cadence", async () => {
  const fake = createFakeTimers();
  const taskCoordinator = new TaskCoordinator();
  const calls = {
    rotateIdleChannels: 0,
    closeIdleWorkers: 0,
    deliverDueTasks: 0,
    deliverDueDigests: 0,
    deliverDueGoals: 0,
    deliverSlackDigest: 0,
    planDueChannels: 0,
    tickCheckIns: 0,
    updateUsage: 0,
  };
  const scheduler = createApplicationPeriodicScheduler(
    {
      logger: pino({ level: "silent" }),
      taskCoordinator,
      agentCoordinator: {
        async rotateIdleChannels() {
          calls.rotateIdleChannels += 1;
        },
        async deliverDueTasks() {
          calls.deliverDueTasks += 1;
        },
        async deliverDueDigests() {
          calls.deliverDueDigests += 1;
        },
      },
      workerAgentCoordinator: {
        async closeIdleWorkers() {
          calls.closeIdleWorkers += 1;
          return 0;
        },
      },
      initiativeCoordinator: {
        async planDueChannels() {
          calls.planDueChannels += 1;
        },
        async deliverDueGoals() {
          calls.deliverDueGoals += 1;
        },
      },
      proactiveCheckInCoordinator: {
        async tick() {
          calls.tickCheckIns += 1;
        },
      },
      slackDigestDelivery: {
        async deliver() {
          calls.deliverSlackDigest += 1;
        },
      },
      async updateDiscordUsageStatus() {
        calls.updateUsage += 1;
      },
    },
    { timers: fake.timers },
  );

  scheduler.start();
  await taskCoordinator.waitForCompletion();
  await Promise.resolve();

  assert.deepEqual(
    fake.intervals.map((interval) => interval.intervalMs),
    [
      CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS,
      WORKER_IDLE_CHECK_INTERVAL_MS,
      SCHEDULED_TASK_CHECK_INTERVAL_MS,
      INITIATIVE_PLAN_CHECK_INTERVAL_MS,
      PROACTIVE_CHECK_IN_INTERVAL_MS,
      DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS,
    ],
  );
  assert.equal(calls.rotateIdleChannels, 1);
  assert.equal(calls.closeIdleWorkers, 1);
  assert.equal(calls.deliverDueTasks, 1);
  assert.equal(calls.deliverDueDigests, 1);
  assert.equal(calls.deliverDueGoals, 1);
  assert.equal(calls.deliverSlackDigest, 1);
  assert.equal(calls.planDueChannels, 1);
  assert.equal(calls.tickCheckIns, 1);
  assert.equal(calls.updateUsage, 0);

  const scheduledTaskInterval = fake.intervals.find(
    (interval) => interval.intervalMs === SCHEDULED_TASK_CHECK_INTERVAL_MS,
  );
  assert.ok(scheduledTaskInterval);
  scheduledTaskInterval.callback();
  await taskCoordinator.waitForCompletion();
  await Promise.resolve();

  assert.equal(calls.deliverDueTasks, 2);
  assert.equal(calls.deliverDueDigests, 2);
  assert.equal(calls.deliverDueGoals, 2);
  assert.equal(calls.deliverSlackDigest, 2);
  assert.equal(calls.planDueChannels, 1);
  assert.equal(calls.tickCheckIns, 1);

  for (const interval of fake.intervals) {
    if (interval.intervalMs === 60 * 1_000) interval.callback();
  }
  await taskCoordinator.waitForCompletion();
  await Promise.resolve();

  assert.equal(calls.rotateIdleChannels, 2);
  assert.equal(calls.closeIdleWorkers, 2);
  assert.equal(calls.planDueChannels, 2);
  assert.equal(calls.tickCheckIns, 2);

  const usageInterval = fake.intervals.find(
    (interval) => interval.intervalMs === DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS,
  );
  assert.ok(usageInterval);
  usageInterval.callback();
  await Promise.resolve();
  assert.equal(calls.updateUsage, 1);

  scheduler.stop();
});
