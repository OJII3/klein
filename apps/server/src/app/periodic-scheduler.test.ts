import assert from "node:assert/strict";
import test from "node:test";

import { PeriodicScheduler, type PeriodicTimers } from "./periodic-scheduler";

interface FakeInterval {
  readonly callback: () => void;
  readonly intervalMs: number;
  cleared: boolean;
}

function createFakeTimers(): {
  readonly timers: PeriodicTimers;
  readonly intervals: FakeInterval[];
  tick(index: number): void;
} {
  const intervals: FakeInterval[] = [];
  return {
    intervals,
    timers: {
      setInterval(callback, intervalMs) {
        const interval: FakeInterval = { callback, intervalMs, cleared: false };
        intervals.push(interval);
        return intervals.length - 1;
      },
      clearInterval(handle) {
        const interval = typeof handle === "number" ? intervals[handle] : undefined;
        if (interval) interval.cleared = true;
      },
    },
    tick(index) {
      const interval = intervals[index];
      if (interval && !interval.cleared) interval.callback();
    },
  };
}

test("rejects registering the same periodic job twice", () => {
  const fake = createFakeTimers();
  const scheduler = new PeriodicScheduler({
    onError() {},
    timers: fake.timers,
  });

  scheduler.register({ name: "sync", intervalMs: 1_000, run() {} });
  assert.throws(
    () => scheduler.register({ name: "sync", intervalMs: 1_000, run() {} }),
    /already registered/u,
  );
});

test("runs on-start jobs once and each periodic job once per interval tick", () => {
  const fake = createFakeTimers();
  const scheduler = new PeriodicScheduler({
    onError() {},
    timers: fake.timers,
  });
  let onStartRuns = 0;
  let periodicRuns = 0;

  scheduler.register({
    name: "with-start",
    intervalMs: 1_000,
    runOnStart: true,
    run() {
      onStartRuns += 1;
    },
  });
  scheduler.register({
    name: "periodic",
    intervalMs: 2_000,
    run() {
      periodicRuns += 1;
    },
  });
  scheduler.start();

  assert.equal(onStartRuns, 1);
  assert.equal(periodicRuns, 0);
  assert.deepEqual(
    fake.intervals.map((interval) => interval.intervalMs),
    [1_000, 2_000],
  );

  fake.tick(0);
  fake.tick(0);
  fake.tick(1);
  assert.equal(onStartRuns, 3);
  assert.equal(periodicRuns, 1);
});

test("stops scheduled jobs and rejects duplicate starts", () => {
  const fake = createFakeTimers();
  const scheduler = new PeriodicScheduler({
    onError() {},
    timers: fake.timers,
  });
  let runs = 0;

  scheduler.register({
    name: "job",
    intervalMs: 1_000,
    run() {
      runs += 1;
    },
  });
  scheduler.start();
  assert.throws(() => scheduler.start(), /already started/u);

  scheduler.stop();
  assert.equal(fake.intervals[0]?.cleared, true);
  fake.tick(0);
  assert.equal(runs, 0);
});

test("reports sync and async job failures through onError", async () => {
  const fake = createFakeTimers();
  const errors: { name: string; error: unknown }[] = [];
  const scheduler = new PeriodicScheduler({
    onError(name, error) {
      errors.push({ name, error });
    },
    timers: fake.timers,
  });
  const syncError = new Error("sync failure");
  const asyncError = new Error("async failure");

  scheduler.register({
    name: "sync-job",
    intervalMs: 1_000,
    runOnStart: true,
    run() {
      throw syncError;
    },
  });
  scheduler.register({
    name: "async-job",
    intervalMs: 1_000,
    runOnStart: true,
    run() {
      return Promise.reject(asyncError);
    },
  });
  scheduler.start();
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(errors, [
    { name: "sync-job", error: syncError },
    { name: "async-job", error: asyncError },
  ]);
});
