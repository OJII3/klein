import assert from "node:assert/strict";
import test from "node:test";

import {
  InMemoryScheduledTaskStore,
  createStubExtensionToolContext,
} from "../../testing/test-stubs";
import type { WatchTask } from "@modules/scheduling/domain/scheduled-task";
import {
  WatchCheckError,
  type WatchCheckRunner,
} from "@modules/scheduling/ports/watch-check-runner";
import { isRecord } from "@shared/kernel/type-guards";
import { createWatchTools } from "./watch";

function createSingleWatchStore() {
  const store = new InMemoryScheduledTaskStore([], {
    onListForScope(kind, channelId, accessScope) {
      assert.equal(kind, "watch");
      assert.equal(channelId, "channel-a");
      assert.equal(accessScope, "public");
    },
  });
  const getStored = (): WatchTask | undefined => {
    const first = [...store.tasks.values()][0];
    return first?.kind === "watch" ? first : undefined;
  };
  return { store, getStored, deletedIds: store.deletedIds };
}

function createRunner() {
  const runs: { script: string; args: readonly string[] }[] = [];
  let failure: string | undefined;
  const runner: WatchCheckRunner = {
    async run(watch) {
      runs.push({ script: watch.script, args: watch.args });
      if (failure) throw new WatchCheckError(failure);
      return { output: "", decision: "silent", exitCode: 0, durationMs: 0, state: {} };
    },
  };
  return { runner, runs, fail: (message: string) => (failure = message) };
}

function textOf(result: { content: readonly unknown[] }): string {
  const block = result.content[0];
  return isRecord(block) && block.type === "text" && typeof block.text === "string"
    ? block.text
    : "";
}

function unpackWatchTools(tools: ReturnType<typeof createWatchTools>) {
  const [addTool, updateTool, listTool, getTool, deleteTool] = tools;
  return { addTool, updateTool, listTool, getTool, deleteTool };
}

async function addWatch(
  tools: ReturnType<typeof createWatchTools>,
  priority?: "normal" | "urgent",
) {
  const { addTool } = unpackWatchTools(tools);
  return addTool.execute(
    "tool-call",
    {
      name: "在庫監視",
      schedule: { type: "every", minutes: 15 },
      script: "text(args[0]); silent();",
      args: ["--json"],
      message: "在庫の変化を確認してください。",
      ...(priority !== undefined ? { priority } : {}),
    },
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
}

async function listWatches(tools: ReturnType<typeof createWatchTools>) {
  const { listTool } = unpackWatchTools(tools);
  const result = await listTool.execute(
    "tool-call",
    {},
    undefined,
    undefined,
    await createStubExtensionToolContext(),
  );
  return result.details.watches.map((watch) => watch.id);
}

test("provides watch add, update, get, list, and delete tools in the given scope", async () => {
  const { store, getStored, deletedIds } = createSingleWatchStore();
  const { runner, runs } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { listTool, getTool, deleteTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  const addResult = await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  assert.equal(created.kind, "watch");
  assert.equal(created.accessScope, "public");
  assert.deepEqual(created.args, ["--json"]);
  assert.equal(created.script, "text(args[0]); silent();");
  assert.equal(created.enabled, true);
  assert.deepEqual(runs, [{ script: "text(args[0]); silent();", args: ["--json"] }]);
  assert.match(textOf(addResult), /Watch created/u);

  const listResult = await listTool.execute("tool-call", {}, undefined, undefined, ctx);
  const listed = listResult.details.watches;
  assert.equal(Array.isArray(listed), true);
  assert.equal(listed[0]?.script, "text(args[0]); silent();");
  assert.equal(listed[0]?.enabled, true);
  assert.equal(listed[0]?.consecutiveFailures, 0);

  const getResult = await getTool.execute(
    "tool-call",
    { id: created.id },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(getResult), /在庫監視/u);
  assert.match(textOf(getResult), /text\(args\[0\]\); silent\(\);/u);
  assert.match(textOf(getResult), /--json/u);
  assert.match(textOf(getResult), /在庫の変化を確認してください。/u);
  assert.match(textOf(getResult), /state: none/u);

  const missingGetResult = await getTool.execute(
    "tool-call",
    { id: "missing" },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(missingGetResult), /Watch not found/u);

  await deleteTool.execute("tool-call", { id: created.id }, undefined, undefined, ctx);
  assert.deepEqual(deletedIds, [created.id]);
});

test("stores watch priority and reports it in details", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { listTool, getTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools, "urgent");
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  assert.equal(created.priority, "urgent");

  const listResult = await listTool.execute("tool-call", {}, undefined, undefined, ctx);
  assert.equal(listResult.details.watches[0]?.priority, "urgent");

  const getResult = await getTool.execute(
    "tool-call",
    { id: created.id },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getResult.details.priority, "urgent");
});

test("defaults watch priority to normal and changes it only when specified", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool, listTool, getTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  assert.equal(created.priority, undefined);

  const listResult = await listTool.execute("tool-call", {}, undefined, undefined, ctx);
  assert.equal(listResult.details.watches[0]?.priority, "normal");
  const getResult = await getTool.execute(
    "tool-call",
    { id: created.id },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getResult.details.priority, "normal");

  await updateTool.execute(
    "tool-call",
    { id: created.id, priority: "urgent" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getStored()?.priority, "urgent");

  await updateTool.execute(
    "tool-call",
    { id: created.id, message: "在庫を確認しました。" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getStored()?.priority, "urgent");
});

test("updates a watch and can disable and re-enable it", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner, runs } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  const id = created.id;

  const disabledResult = await updateTool.execute(
    "tool-call",
    { id, script: "text('updated'); silent();", enabled: false },
    undefined,
    undefined,
    ctx,
  );
  const disabled = getStored();
  assert.equal(disabled?.script, "text('updated'); silent();");
  assert.equal(disabled?.enabled, false);
  assert.equal(runs.length, 1);
  assert.match(textOf(disabledResult), /paused/u);

  const enabledResult = await updateTool.execute(
    "tool-call",
    { id, enabled: true },
    undefined,
    undefined,
    ctx,
  );
  const enabled = getStored();
  if (!enabled) {
    assert.fail("expected watch to remain stored");
  }
  assert.equal(enabled.enabled, true);
  assert.ok(Date.parse(enabled.nextRunAt) > Date.now());
  assert.deepEqual(runs.at(-1), { script: "text('updated'); silent();", args: ["--json"] });
  assert.match(textOf(enabledResult), /next:/u);

  const missingResult = await updateTool.execute(
    "tool-call",
    { id: "missing", enabled: false },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(missingResult.details.updated, false);
});

test("clears the failure state when the script changes", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  await store.update({
    ...created,
    consecutiveFailures: 3,
    lastStatus: "error",
    lastError: "boom",
  });

  await updateTool.execute(
    "tool-call",
    { id: created.id, script: "text('fixed'); silent();" },
    undefined,
    undefined,
    ctx,
  );

  const stored = getStored();
  assert.equal(stored?.script, "text('fixed'); silent();");
  assert.equal(stored?.consecutiveFailures, 0);
  assert.equal(stored?.lastStatus, undefined);
  assert.equal(stored?.lastError, undefined);
});

test("clears the failure state when a disabled watch is re-enabled", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  await updateTool.execute(
    "tool-call",
    { id: created.id, enabled: false },
    undefined,
    undefined,
    ctx,
  );
  const disabled = getStored();
  if (!disabled) {
    assert.fail("expected watch to remain stored");
  }
  await store.update({
    ...disabled,
    consecutiveFailures: 3,
    lastStatus: "error",
    lastError: "boom",
  });

  await updateTool.execute(
    "tool-call",
    { id: created.id, enabled: true },
    undefined,
    undefined,
    ctx,
  );

  const stored = getStored();
  assert.equal(stored?.enabled, true);
  assert.equal(stored?.consecutiveFailures, 0);
  assert.equal(stored?.lastStatus, undefined);
  assert.equal(stored?.lastError, undefined);
});

test("keeps the failure state when the script does not change", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  await store.update({
    ...created,
    consecutiveFailures: 3,
    lastStatus: "error",
    lastError: "boom",
  });

  await updateTool.execute(
    "tool-call",
    { id: created.id, message: "在庫を確認しました。" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getStored()?.consecutiveFailures, 3);
  assert.equal(getStored()?.lastStatus, "error");
  assert.equal(getStored()?.lastError, "boom");

  await updateTool.execute(
    "tool-call",
    { id: created.id, script: created.script },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(getStored()?.consecutiveFailures, 3);
  assert.equal(getStored()?.lastStatus, "error");
  assert.equal(getStored()?.lastError, "boom");
});

test("does not register a watch when the dry run fails", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner, fail } = createRunner();
  fail("watch script failed: boom");
  const tools = createWatchTools(store, "channel-a", "public", runner);

  await assert.rejects(addWatch(tools), /not registered.*boom/u);
  assert.equal(getStored(), undefined);
});

test("keeps a watch disabled when the dry run fails on re-enable", async () => {
  const { store, getStored } = createSingleWatchStore();
  const { runner, fail } = createRunner();
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await addWatch(tools);
  const created = getStored();
  if (!created) {
    assert.fail("expected watch to be created");
  }
  const id = created.id;
  await updateTool.execute("tool-call", { id, enabled: false }, undefined, undefined, ctx);

  fail("watch script failed: boom");
  await assert.rejects(
    updateTool.execute("tool-call", { id, enabled: true }, undefined, undefined, ctx),
    /not enabled.*boom/u,
  );
  const stored = getStored();
  assert.equal(stored?.enabled, false);
  assert.equal(stored?.lastStatus, undefined);
});

const baseWatch: WatchTask = {
  kind: "watch",
  id: "watch-conversation",
  channelId: "channel-a",
  accessScope: "public",
  name: "会話の監視",
  script: "silent();",
  args: [],
  message: "会話の監視です。",
  enabled: true,
  consecutiveFailures: 0,
  createdAt: "2026-10-14T00:00:00.000Z",
  schedule: { type: "every", minutes: 5 },
  nextRunAt: "2026-10-14T00:05:00.000Z",
};

test("scopes worker watches to the worker that registered them", async () => {
  const store = new InMemoryScheduledTaskStore([
    baseWatch,
    { ...baseWatch, id: "watch-worker-1", ownerWorkerId: "worker-1" },
    { ...baseWatch, id: "watch-worker-2", ownerWorkerId: "worker-2" },
  ]);
  const { runner } = createRunner();
  const workerTools = createWatchTools(store, "channel-a", "public", runner, "worker-1");
  const conversationTools = createWatchTools(store, "channel-a", "public", runner);
  const ctx = await createStubExtensionToolContext();

  assert.deepEqual(await listWatches(workerTools), ["watch-worker-1"]);
  assert.deepEqual(await listWatches(conversationTools), [
    "watch-conversation",
    "watch-worker-1",
    "watch-worker-2",
  ]);

  const worker = unpackWatchTools(workerTools);
  const conversation = unpackWatchTools(conversationTools);

  const getResult = await worker.getTool.execute(
    "tool-call",
    { id: "watch-worker-2" },
    undefined,
    undefined,
    ctx,
  );
  assert.match(textOf(getResult), /Watch not found/u);

  const updateResult = await worker.updateTool.execute(
    "tool-call",
    { id: "watch-worker-2", enabled: false },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(updateResult.details.updated, false);

  const deleteResult = await worker.deleteTool.execute(
    "tool-call",
    { id: "watch-worker-2" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(deleteResult.details.deleted, false);
  assert.equal(store.tasks.has("watch-worker-2"), true);

  await addWatch(workerTools);
  assert.equal(
    [...store.tasks.values()].findLast((task): task is WatchTask => task.kind === "watch")
      ?.ownerWorkerId,
    "worker-1",
  );

  const conversationGetResult = await conversation.getTool.execute(
    "tool-call",
    { id: "watch-worker-2" },
    undefined,
    undefined,
    ctx,
  );
  assert.equal(conversationGetResult.details.found, true);
});

test("stores the creator owner feature flag on a watch", async () => {
  for (const ownerFeaturesAllowed of [false, true]) {
    const store = new InMemoryScheduledTaskStore();
    const { runner } = createRunner();
    const tools = createWatchTools(
      store,
      "channel-a",
      "owner:123",
      runner,
      undefined,
      ownerFeaturesAllowed,
    );
    await addWatch(tools);
    const created = [...store.tasks.values()][0];
    assert.ok(created?.kind === "watch");
    assert.equal(created.ownerFeaturesAllowed, ownerFeaturesAllowed);
  }
});

test("dry-runs the watch record that is actually saved after a concurrent change", async () => {
  const initial: WatchTask = {
    kind: "watch",
    id: "watch-1",
    channelId: "channel-a",
    accessScope: "public",
    name: "監視",
    script: "silent();",
    args: [],
    message: "確認してください。",
    enabled: false,
    consecutiveFailures: 0,
    createdAt: "2026-10-14T00:00:00.000Z",
    schedule: { type: "every", minutes: 5 },
    nextRunAt: "2026-10-14T00:05:00.000Z",
  };
  const store = new InMemoryScheduledTaskStore([initial]);
  const seenScripts: string[] = [];
  const runner: WatchCheckRunner = {
    async run(watch) {
      seenScripts.push(watch.script);
      if (seenScripts.length === 1) {
        await store.update({ ...initial, script: "text('concurrent'); silent();" });
      }
      return { output: "", decision: "silent", exitCode: 0, durationMs: 0, state: {} };
    },
  };
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  await updateTool.execute(
    "tool-call",
    { id: "watch-1", enabled: true },
    undefined,
    undefined,
    ctx,
  );

  const stored = store.tasks.get("watch-1");
  assert.ok(stored?.kind === "watch");
  assert.equal(stored.enabled, true);
  assert.equal(stored.script, "text('concurrent'); silent();");
  assert.deepEqual(seenScripts, ["silent();", "text('concurrent'); silent();"]);
});

test("reports a concurrent change instead of not found when watch_update loses every attempt", async () => {
  const initial: WatchTask = {
    kind: "watch",
    id: "watch-1",
    channelId: "channel-a",
    accessScope: "public",
    name: "監視",
    script: "silent();",
    args: [],
    message: "確認してください。",
    enabled: false,
    consecutiveFailures: 0,
    createdAt: "2026-10-14T00:00:00.000Z",
    schedule: { type: "every", minutes: 5 },
    nextRunAt: "2026-10-14T00:05:00.000Z",
  };
  const store = new InMemoryScheduledTaskStore([initial]);
  let runs = 0;
  const runner: WatchCheckRunner = {
    async run() {
      runs += 1;
      const current = store.tasks.get("watch-1");
      assert.ok(current?.kind === "watch");
      await store.update({ ...current, script: `text('change-${runs}'); silent();` });
      return { output: "", decision: "silent", exitCode: 0, durationMs: 0, state: {} };
    },
  };
  const tools = createWatchTools(store, "channel-a", "public", runner);
  const { updateTool } = unpackWatchTools(tools);
  const ctx = await createStubExtensionToolContext();

  const result = await updateTool.execute(
    "tool-call",
    { id: "watch-1", enabled: true },
    undefined,
    undefined,
    ctx,
  );

  assert.equal(result.details.updated, false);
  assert.match(textOf(result), /changed while it was being updated/u);
  assert.match(textOf(result), /retry watch_update/u);
  assert.doesNotMatch(textOf(result), /not found/u);
  assert.equal(runs, 3);
});
