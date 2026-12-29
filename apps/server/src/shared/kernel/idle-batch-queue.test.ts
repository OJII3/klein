import assert from "node:assert/strict";
import test from "node:test";

import {
  IdleBatchQueue,
  type IdleBatchFailure,
  type IdleBatchQueueOptions,
} from "./idle-batch-queue";
import { TaskCoordinator } from "./task-coordinator";

interface Item {
  readonly key: string;
  readonly id: string;
}

function createQueue(
  run: IdleBatchQueueOptions<string, Item>["run"],
  overrides: Partial<Omit<IdleBatchQueueOptions<string, Item>, "run">> = {},
): { queue: IdleBatchQueue<string, Item>; taskCoordinator: TaskCoordinator } {
  const taskCoordinator = new TaskCoordinator();
  const queue = new IdleBatchQueue<string, Item>({
    idleSeconds: 0.01,
    keyOf: (item) => item.key,
    maxBatchAgeSeconds: 1,
    maxBatchMessages: 10,
    onError: () => undefined,
    run,
    taskCoordinator,
    ...overrides,
  });
  return { queue, taskCoordinator };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for condition");
    await delay(5);
  }
}

test("batches items per key and flushes them after idle", async () => {
  const processed: { key: string; ids: string[] }[] = [];
  const { queue, taskCoordinator } = createQueue(async (key, items) => {
    processed.push({ key, ids: items.map((item) => item.id) });
  });

  try {
    queue.enqueue({ key: "a", id: "a1" });
    queue.enqueue({ key: "a", id: "a2" });
    queue.enqueue({ key: "b", id: "b1" });

    await delay(30);
    await taskCoordinator.waitForCompletion();

    assert.deepEqual(
      processed.toSorted((left, right) => left.key.localeCompare(right.key)),
      [
        { key: "a", ids: ["a1", "a2"] },
        { key: "b", ids: ["b1"] },
      ],
    );
  } finally {
    queue.dispose();
  }
});

test("flushes immediately when the batch reaches the maximum size", async () => {
  const processed: string[][] = [];
  const { queue, taskCoordinator } = createQueue(
    async (_key, items) => {
      processed.push(items.map((item) => item.id));
    },
    { maxBatchMessages: 2 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    queue.enqueue({ key: "a", id: "a2" });

    await taskCoordinator.waitForCompletion();
    assert.deepEqual(processed, [["a1", "a2"]]);
  } finally {
    queue.dispose();
  }
});

test("flushes a batch when its oldest item reaches the maximum age", async () => {
  const processed: string[][] = [];
  const { queue, taskCoordinator } = createQueue(
    async (_key, items) => {
      processed.push(items.map((item) => item.id));
    },
    { idleSeconds: 10, maxBatchAgeSeconds: 0.02 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await delay(10);
    queue.enqueue({ key: "a", id: "a2" });

    await delay(40);
    await taskCoordinator.waitForCompletion();
    assert.deepEqual(processed, [["a1", "a2"]]);
  } finally {
    queue.dispose();
  }
});

test("puts a failed batch back and retries it", async () => {
  let attempts = 0;
  const processed: string[][] = [];
  const failures: IdleBatchFailure<string, Item>[] = [];
  const { queue, taskCoordinator } = createQueue(
    async (_key, items) => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary failure");
      processed.push(items.map((item) => item.id));
    },
    { idleSeconds: 0.3, maxBatchAgeSeconds: 1, onError: (failure) => failures.push(failure) },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });

    await waitFor(() => attempts === 1);
    assert.equal(failures.length, 1);
    const failure = failures[0];
    assert.ok(failure);
    assert.equal(failure.key, "a");
    assert.deepEqual(
      failure.batch.map((item) => item.id),
      ["a1"],
    );
    assert.ok(failure.error instanceof Error);
    assert.equal(failure.error.message, "temporary failure");
    assert.ok(failure.durationMs >= 0 && failure.durationMs < 1_000);

    await delay(50);
    assert.equal(attempts, 1);

    await waitFor(() => attempts === 2);
    await taskCoordinator.waitForCompletion();
    assert.equal(attempts, 2);
    assert.deepEqual(processed, [["a1"]]);
  } finally {
    queue.dispose();
  }
});

test("retries a failed batch when its maximum age expires", async () => {
  let attempts = 0;
  const { queue, taskCoordinator } = createQueue(
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary failure");
    },
    { idleSeconds: 10, maxBatchAgeSeconds: 0.05 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await waitFor(() => attempts === 2);
    await taskCoordinator.waitForCompletion();
    assert.equal(attempts, 2);
  } finally {
    queue.dispose();
  }
});

test("extends the idle timer when another item arrives", async () => {
  const processed: string[][] = [];
  const { queue, taskCoordinator } = createQueue(
    async (_key, items) => {
      processed.push(items.map((item) => item.id));
    },
    { idleSeconds: 0.5, maxBatchAgeSeconds: 1 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await delay(150);
    queue.enqueue({ key: "a", id: "a2" });
    await delay(420);
    assert.deepEqual(processed, []);
    await waitFor(() => processed.length === 1);
    await taskCoordinator.waitForCompletion();
    assert.deepEqual(processed, [["a1", "a2"]]);
  } finally {
    queue.dispose();
  }
});

test("does not process the same key concurrently", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const processed: string[][] = [];
  let running = 0;
  let maxRunning = 0;
  const { queue, taskCoordinator } = createQueue(async (_key, items) => {
    running += 1;
    maxRunning = Math.max(maxRunning, running);
    if (items[0]?.id === "a1") await gate;
    processed.push(items.map((item) => item.id));
    running -= 1;
  });

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await delay(20);
    queue.enqueue({ key: "a", id: "a2" });
    await delay(20);

    assert.deepEqual(processed, []);
    release();
    await delay(20);
    await taskCoordinator.waitForCompletion();

    assert.equal(maxRunning, 1);
    assert.deepEqual(processed, [["a1"], ["a2"]]);
  } finally {
    queue.dispose();
  }
});

test("flushes pending items when asked", async () => {
  const processed: string[][] = [];
  const { queue } = createQueue(
    async (_key, items) => {
      processed.push(items.map((item) => item.id));
    },
    { idleSeconds: 60, maxBatchAgeSeconds: 60 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await queue.flush();
    assert.deepEqual(processed, [["a1"]]);
  } finally {
    queue.dispose();
  }
});

test("flushes items enqueued while a flush is starting", async () => {
  const processed: string[][] = [];
  const { queue } = createQueue(
    async (_key, items) => {
      processed.push(items.map((item) => item.id));
    },
    { idleSeconds: 60, maxBatchAgeSeconds: 60 },
  );

  try {
    const flushing = queue.flush();
    queue.enqueue({ key: "a", id: "a1" });
    await flushing;
    assert.deepEqual(processed, [["a1"]]);
  } finally {
    queue.dispose();
  }
});

test("processes items enqueued during processing without waiting for idle", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const processed: string[][] = [];
  let started = false;
  const { queue, taskCoordinator } = createQueue(
    async (_key, items) => {
      started = true;
      if (items[0]?.id === "a1") await gate;
      processed.push(items.map((item) => item.id));
    },
    { idleSeconds: 60, maxBatchAgeSeconds: 60, maxBatchMessages: 1 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await waitFor(() => started);
    queue.enqueue({ key: "a", id: "a2" });
    release();
    await waitFor(() => processed.length === 2);
    await taskCoordinator.waitForCompletion();
    assert.deepEqual(processed, [["a1"], ["a2"]]);
  } finally {
    queue.dispose();
  }
});

test("retries failed batches after a completed flush", async () => {
  let attempts = 0;
  const { queue, taskCoordinator } = createQueue(
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("temporary failure");
    },
    { idleSeconds: 0.02, maxBatchAgeSeconds: 1 },
  );

  try {
    await queue.flush();
    queue.enqueue({ key: "a", id: "a1" });
    await waitFor(() => attempts === 2);
    await taskCoordinator.waitForCompletion();
    assert.equal(attempts, 2);
  } finally {
    queue.dispose();
  }
});

test("does not retry a failed batch during flush", async () => {
  let attempts = 0;
  const { queue } = createQueue(
    async () => {
      attempts += 1;
      throw new Error("temporary failure");
    },
    { idleSeconds: 60, maxBatchAgeSeconds: 60 },
  );

  try {
    queue.enqueue({ key: "a", id: "a1" });
    await queue.flush();
    assert.equal(attempts, 1);
  } finally {
    queue.dispose();
  }
});

test("drops pending items when disposed", async () => {
  const processed: string[][] = [];
  const { queue, taskCoordinator } = createQueue(async (_key, items) => {
    processed.push(items.map((item) => item.id));
  });

  queue.enqueue({ key: "a", id: "a1" });
  queue.dispose();

  await delay(30);
  await taskCoordinator.waitForCompletion();
  assert.deepEqual(processed, []);
});

test("ignores items enqueued after dispose", async () => {
  const processed: string[][] = [];
  const { queue, taskCoordinator } = createQueue(async (_key, items) => {
    processed.push(items.map((item) => item.id));
  });

  queue.dispose();
  queue.enqueue({ key: "a", id: "a1" });

  await delay(30);
  await taskCoordinator.waitForCompletion();
  assert.deepEqual(processed, []);
});

test("ignores items whose key is undefined", async () => {
  const processed: string[][] = [];
  const taskCoordinator = new TaskCoordinator();
  const queue = new IdleBatchQueue<string, { key?: string; id: string }>({
    idleSeconds: 0.01,
    keyOf: (item) => item.key,
    maxBatchAgeSeconds: 1,
    maxBatchMessages: 10,
    onError: () => undefined,
    run: async (_key, items) => {
      processed.push(items.map((item) => item.id));
    },
    taskCoordinator,
  });

  try {
    queue.enqueue({ id: "a1" });
    await delay(30);
    await taskCoordinator.waitForCompletion();
    assert.deepEqual(processed, []);
  } finally {
    queue.dispose();
  }
});
