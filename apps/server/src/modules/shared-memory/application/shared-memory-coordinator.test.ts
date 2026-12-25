import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import pino, { type Logger } from "pino";

import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import { isRecord, parseJson } from "@shared/kernel/type-guards";
import { TaskCoordinator } from "@shared/contracts/task-coordinator";

import type { SharedMemoryMessage, SharedMemoryScopeState } from "../domain/shared-memory";
import { MarkdownSharedMemoryStore } from "../infrastructure/markdown-shared-memory-store";
import type { MemoryRelevanceFilter } from "../ports/memory-relevance-filter";
import type { SharedMemoryProcessor } from "../ports/shared-memory-processor";
import {
  SharedMemoryCoordinator,
  type SharedMemoryCoordinatorOptions,
} from "./shared-memory-coordinator";
import { createTempDir } from "../../../testing/temp-dir";

test("batches recent guild messages and keeps shared memory files separate", async () => {
  await using temp = await createTempDir("klein-memory-");
  const directory = temp.path;
  const processed: string[][] = [];
  const store = new MarkdownSharedMemoryStore(directory);
  const processor: SharedMemoryProcessor = {
    async process(
      guildId: string,
      _scopes: readonly SharedMemoryScopeState[],
      messages: readonly SharedMemoryMessage[],
    ): Promise<void> {
      processed.push(messages.map((message) => message.id));
      const channelId = messages[0]?.channelId ?? "unknown";
      await store.write(
        guildId,
        { channelId, type: "channel" },
        {
          facts: [`処理済み: ${messages.map((message) => message.id).join(", ")}`],
          preferences: [],
        },
      );
    },
  };
  const taskCoordinator = new TaskCoordinator();
  const coordinator = new SharedMemoryCoordinator({
    store,
    idleSeconds: 0.01,
    logger: pino({ level: "silent" }),
    maxBatchAgeSeconds: 1,
    maxBatchMessages: 10,
    processor,
    taskCoordinator,
  });

  try {
    coordinator.enqueue(createMessage("guild-a", "message-a1", "A-1"));
    coordinator.enqueue(createMessage("guild-a", "message-a2", "A-2"));
    coordinator.enqueue(createMessage("guild-b", "message-b1", "B-1"));
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 30);
    });
    await taskCoordinator.waitForCompletion();

    assert.deepEqual(
      processed.toSorted(byFirstId),
      [["message-a1", "message-a2"], ["message-b1"]].toSorted(byFirstId),
    );
    assert.match(
      (await coordinator.getContext({
        channelId: "guild-a-channel",
        guildId: "guild-a",
      })) ?? "",
      /message-a1/u,
    );
    assert.equal(
      await coordinator.getContext({ channelId: "other-channel", guildId: "guild-a" }),
      undefined,
    );
    assert.match(
      (await coordinator.getContext({
        channelId: "guild-b-channel",
        guildId: "guild-b",
      })) ?? "",
      /message-b1/u,
    );
    assert.equal(
      await coordinator.getContext({ channelId: "guild-c-channel", guildId: "guild-c" }),
      undefined,
    );
    assert.deepEqual(
      (await coordinator.listGuilds()).map(({ guildId, itemCount }) => ({ guildId, itemCount })),
      [
        { guildId: "guild-a", itemCount: 1 },
        { guildId: "guild-b", itemCount: 1 },
      ],
    );
  } finally {
    coordinator.dispose();
  }
});

test("flushes pending shared memory when asked", async () => {
  await using temp = await createTempDir("klein-memory-");
  const processed: string[][] = [];
  const processor: SharedMemoryProcessor = {
    async process(
      _guildId: string,
      _scopes: readonly SharedMemoryScopeState[],
      messages: readonly SharedMemoryMessage[],
    ): Promise<void> {
      processed.push(messages.map((message) => message.id));
    },
  };
  const taskCoordinator = new TaskCoordinator();
  const coordinator = new SharedMemoryCoordinator({
    store: new MarkdownSharedMemoryStore(join(temp.path, "memory")),
    idleSeconds: 60,
    logger: pino({ level: "silent" }),
    maxBatchAgeSeconds: 60,
    maxBatchMessages: 10,
    processor,
    taskCoordinator,
  });

  try {
    coordinator.enqueue(createMessage("guild-a", "message-a1", "A-1"));
    await coordinator.flush();
    assert.deepEqual(processed, [["message-a1"]]);
  } finally {
    coordinator.dispose();
  }
});

test("passes guild, channel, and thread memory to the processor", async () => {
  await using temp = await createTempDir("klein-memory-");
  const store = new MarkdownSharedMemoryStore(temp.path);
  await store.write("guild-a", { type: "guild" }, { facts: ["ギルド"], preferences: [] });
  await store.write(
    "guild-a",
    { channelId: "channel-1", type: "channel" },
    {
      facts: ["チャンネル"],
      preferences: [],
    },
  );
  await store.write(
    "guild-a",
    { channelId: "channel-1", threadId: "thread-1", type: "thread" },
    {
      facts: ["スレッド"],
      preferences: [],
    },
  );

  let received: readonly SharedMemoryScopeState[] = [];
  const processor: SharedMemoryProcessor = {
    async process(_guildId, scopes): Promise<void> {
      received = scopes;
    },
  };
  const taskCoordinator = new TaskCoordinator();
  const coordinator = new SharedMemoryCoordinator({
    store,
    idleSeconds: 1,
    logger: pino({ level: "silent" }),
    maxBatchAgeSeconds: 1,
    maxBatchMessages: 10,
    processor,
    taskCoordinator,
  });

  try {
    coordinator.enqueue({
      ...createMessage("guild-a", "message-a1", "スレッド内"),
      channelId: "thread-1",
      parentChannelId: "channel-1",
      threadId: "thread-1",
    });
    await coordinator.flush();

    const context = await coordinator.getContext({
      channelId: "channel-1",
      guildId: "guild-a",
      threadId: "thread-1",
    });
    assert.match(context ?? "", /## Guild-wide\n\n### Facts\n\n- ギルド/u);
    assert.match(context ?? "", /## Channel \(channel-1\)\n\n### Facts\n\n- チャンネル/u);
    assert.match(
      context ?? "",
      /## Thread \(thread-1, channel channel-1\)\n\n### Facts\n\n- スレッド/u,
    );

    assert.deepEqual(
      received.map(({ memory, scope }) => ({ memory, scope })),
      [
        { memory: { facts: ["ギルド"], preferences: [] }, scope: { type: "guild" } },
        {
          memory: { facts: ["チャンネル"], preferences: [] },
          scope: { channelId: "channel-1", type: "channel" },
        },
        {
          memory: { facts: ["スレッド"], preferences: [] },
          scope: { channelId: "channel-1", threadId: "thread-1", type: "thread" },
        },
      ],
    );
  } finally {
    coordinator.dispose();
  }
});

test("removes only facts rejected by the relevance filter in on mode", async () => {
  await using temp = await createTempDir("klein-memory-");
  const calls: string[][] = [];
  const coordinator = await createRelevanceCoordinator(temp.path, {
    filter: createRelevanceFilter(calls, (text) => text !== "猫の話が好き"),
    maxCandidates: 8,
    mode: "on",
  });

  try {
    const context = await coordinator.getContext(
      { channelId: "channel-1", guildId: "guild-a" },
      { query: "猫の話" },
    );

    assert.doesNotMatch(context ?? "", /猫の話が好き/u);
    assert.match(context ?? "", /猫の話は面白い/u);
    assert.match(context ?? "", /### Preferences\n\n- 猫が好き/u);
    assert.deepEqual(calls, [["猫の話が好き", "猫の話は面白い"]]);
  } finally {
    coordinator.dispose();
  }
});

test("drops every fact for a zero-overlap query without calling the filter", async () => {
  await using temp = await createTempDir("klein-memory-");
  const logs: Array<Record<string, unknown>> = [];
  const calls: string[][] = [];
  const coordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: createRelevanceFilter(calls, () => true),
      maxCandidates: 8,
      mode: "on",
    },
    { logger: createCapturingLogger(logs) },
  );

  try {
    const context = await coordinator.getContext(
      { channelId: "channel-1", guildId: "guild-a" },
      { query: "宇宙旅行" },
    );

    assert.doesNotMatch(context ?? "", /猫の話が好き|猫の話は面白い/u);
    assert.match(context ?? "", /### Preferences\n\n- 猫が好き/u);
    assert.deepEqual(calls, []);
    const event = logs.find((entry) => entry.event === "shared_memory_relevance_decided");
    assert.ok(event);
    assert.equal(event.keptCount, 0);
    assert.equal(event.droppedCount, 2);
    assert.equal(event.noMatchCount, 2);
    assert.deepEqual(event.facts, []);
  } finally {
    coordinator.dispose();
  }
});

test("logs matching facts dropped by the candidate limit", async () => {
  await using temp = await createTempDir("klein-memory-");
  const logs: Array<Record<string, unknown>> = [];
  const calls: string[][] = [];
  const coordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: createRelevanceFilter(calls, () => true),
      maxCandidates: 1,
      mode: "on",
    },
    { logger: createCapturingLogger(logs) },
  );

  try {
    await coordinator.getContext(
      { channelId: "channel-1", guildId: "guild-a" },
      { query: "猫の話" },
    );

    assert.deepEqual(calls, [["猫の話が好き"]]);
    const event = logs.find((entry) => entry.event === "shared_memory_relevance_decided");
    assert.ok(event);
    assert.ok(Array.isArray(event.facts));
    assert.deepEqual(
      event.facts.map((fact) => {
        if (!isRecord(fact)) assert.fail("Expected a logged fact");
        return { outcome: fact.outcome, reason: fact.reason };
      }),
      [
        { outcome: "kept", reason: "classifier" },
        { outcome: "dropped", reason: "limit" },
      ],
    );
  } finally {
    coordinator.dispose();
  }
});

test("keeps every item in shadow mode and when no query is supplied", async () => {
  await using temp = await createTempDir("klein-memory-");
  const calls: string[][] = [];
  const coordinator = await createRelevanceCoordinator(temp.path, {
    filter: createRelevanceFilter(calls, (text) => text !== "猫の話が好き"),
    maxCandidates: 8,
    mode: "shadow",
  });

  try {
    const shadowContext = await coordinator.getContext(
      { channelId: "channel-1", guildId: "guild-a" },
      { query: "猫の話" },
    );
    const unfilteredContext = await coordinator.getContext({
      channelId: "channel-1",
      guildId: "guild-a",
    });

    assert.match(shadowContext ?? "", /猫の話が好き/u);
    assert.match(shadowContext ?? "", /猫の話は面白い/u);
    assert.match(unfilteredContext ?? "", /猫の話が好き/u);
    assert.match(unfilteredContext ?? "", /猫の話は面白い/u);
    assert.deepEqual(calls, [["猫の話が好き", "猫の話は面白い"]]);
  } finally {
    coordinator.dispose();
  }
});

test("uses recent conversation for candidates and passes conversation and images to the filter", async () => {
  await using temp = await createTempDir("klein-memory-");
  const calls: Parameters<MemoryRelevanceFilter["filter"]>[0][] = [];
  const coordinator = await createRelevanceCoordinator(temp.path, {
    filter: {
      async filter(input) {
        calls.push(input);
        return {
          verdicts: input.candidates.map((candidate) => ({
            id: candidate.id,
            keep: true,
            probability: 0.9,
          })),
        };
      },
    },
    maxCandidates: 8,
    mode: "on",
  });
  const recentConversation = [{ role: "user", text: "猫の話をしよう" }] as const;
  const images = [{ data: "c2VjcmV0", mimeType: "image/png" }] as const;

  try {
    const context = await coordinator.getContext(
      { channelId: "channel-1", guildId: "guild-a" },
      { query: "そうだね", recentConversation, images },
    );

    assert.match(context ?? "", /猫の話は面白い/u);
    assert.match(context ?? "", /猫の話が好き/u);
    assert.equal(calls[0]?.query, "そうだね");
    assert.deepEqual(calls[0]?.recentConversation, recentConversation);
    assert.deepEqual(calls[0]?.images, images);
    assert.deepEqual(
      calls[0]?.candidates.map((candidate) => candidate.text),
      ["猫の話が好き", "猫の話は面白い"],
    );
  } finally {
    coordinator.dispose();
  }
});

test("limits relevance-failure fallback to the top ten ranked facts", async () => {
  await using temp = await createTempDir("klein-memory-");
  const logs: Array<Record<string, unknown>> = [];
  const facts = Array.from(
    { length: 15 },
    (_, index) => `猫の話 ${String(index).padStart(2, "0")}`,
  );
  const coordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: {
        async filter() {
          throw new Error("classifier unavailable");
        },
      },
      maxCandidates: 8,
      mode: "on",
    },
    { facts, logger: createCapturingLogger(logs) },
  );

  try {
    const context = await coordinator.getContext(
      { channelId: "channel-1", guildId: "guild-a" },
      { query: "猫の話" },
    );

    assert.match(context ?? "", /猫の話 00/u);
    assert.match(context ?? "", /猫の話 09/u);
    assert.doesNotMatch(context ?? "", /猫の話 10|猫の話 14/u);
    assert.match(context ?? "", /猫が好き/u);
    const event = logs.find((entry) => entry.event === "shared_memory_relevance_decided");
    assert.equal(event?.failed, true);
    assert.equal(event?.keptCount, 10);
    assert.equal(event?.droppedCount, 5);
  } finally {
    coordinator.dispose();
  }
});

test("keeps every fact, including non-matching ones, when the relevance filter fails", async () => {
  await using temp = await createTempDir("klein-memory-");
  const logs: Array<Record<string, unknown>> = [];
  const facts = ["猫の話が好き", "猫の話は面白い", "宇宙旅行"];
  const emptyCoordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: {
        async filter() {
          return { verdicts: [] };
        },
      },
      maxCandidates: 1,
      mode: "on",
    },
    { facts, logger: createCapturingLogger(logs) },
  );
  const throwingCoordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: {
        async filter() {
          throw new Error("classifier unavailable");
        },
      },
      maxCandidates: 1,
      mode: "on",
    },
    { facts, logger: createCapturingLogger(logs) },
  );

  try {
    for (const coordinator of [emptyCoordinator, throwingCoordinator]) {
      const context = await coordinator.getContext(
        { channelId: "channel-1", guildId: "guild-a" },
        { query: "猫の話" },
      );
      assert.match(context ?? "", /猫の話が好き/u);
      assert.match(context ?? "", /猫の話は面白い/u);
      assert.match(context ?? "", /宇宙旅行/u);
    }

    const events = logs.filter((entry) => entry.event === "shared_memory_relevance_decided");
    assert.equal(events.length, 2);
    for (const event of events) {
      assert.equal(event.failed, true);
      assert.equal(event.keptCount, 3);
      assert.equal(event.droppedCount, 0);
      assert.equal(event.noMatchCount, 0);
      assert.deepEqual(event.facts, []);
      assert.equal(typeof event.error, "string");
    }
  } finally {
    emptyCoordinator.dispose();
    throwingCoordinator.dispose();
  }
});

test("budgets shared memory injection on shadow and relevance-failure paths", async () => {
  await using temp = await createTempDir("klein-memory-");
  const facts = Array.from(
    { length: 100 },
    (_, index) => `memory fact ${String(index + 1).padStart(3, "0")}: ${"x".repeat(80)}`,
  );
  const shadowCoordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: createRelevanceFilter([], () => true),
      maxCandidates: 8,
      mode: "shadow",
    },
    { facts },
  );
  const failingCoordinator = await createRelevanceCoordinator(
    temp.path,
    {
      filter: {
        async filter() {
          throw new Error("classifier unavailable");
        },
      },
      maxCandidates: 8,
      mode: "on",
    },
    { facts },
  );

  try {
    for (const coordinator of [shadowCoordinator, failingCoordinator]) {
      const shadowContext = await coordinator.getContext(
        { channelId: "channel-1", guildId: "guild-a" },
        { query: "memory" },
      );
      const unfilteredContext = await coordinator.getContext({
        channelId: "channel-1",
        guildId: "guild-a",
      });

      assert.ok((shadowContext ?? "").length <= 1_200);
      assert.ok((unfilteredContext ?? "").length <= 1_200);
    }
  } finally {
    shadowCoordinator.dispose();
    failingCoordinator.dispose();
  }
});

async function createRelevanceCoordinator(
  directory: string,
  relevance: NonNullable<SharedMemoryCoordinatorOptions["relevance"]>,
  options: { readonly facts?: readonly string[]; readonly logger?: Logger } = {},
): Promise<SharedMemoryCoordinator> {
  const store = new MarkdownSharedMemoryStore(join(directory, "memory"));
  await store.write(
    "guild-a",
    { type: "guild" },
    {
      facts: options.facts ?? ["猫の話が好き", "猫の話は面白い"],
      preferences: ["猫が好き"],
    },
  );
  return new SharedMemoryCoordinator({
    store,
    idleSeconds: 60,
    logger: options.logger ?? pino({ level: "silent" }),
    maxBatchAgeSeconds: 60,
    maxBatchMessages: 10,
    processor: {
      async process() {},
    },
    relevance,
    taskCoordinator: new TaskCoordinator(),
  });
}

function createCapturingLogger(logs: Array<Record<string, unknown>>): Logger {
  return pino(
    { level: "info" },
    {
      write(line) {
        const parsed = parseJson(line);
        if (isRecord(parsed)) logs.push(parsed);
      },
    },
  );
}

function createRelevanceFilter(
  calls: string[][],
  keep: (text: string) => boolean,
): MemoryRelevanceFilter {
  return {
    async filter({ candidates }) {
      calls.push(candidates.map((candidate) => candidate.text));
      return {
        verdicts: candidates.map((candidate) => ({
          id: candidate.id,
          keep: keep(candidate.text),
          probability: keep(candidate.text) ? 0.9 : 0.1,
        })),
      };
    },
  };
}

test("ignores enqueue and returns no context after dispose", async () => {
  await using temp = await createTempDir("klein-memory-");
  const store = new MarkdownSharedMemoryStore(temp.path);
  await store.write("guild-a", { type: "guild" }, { facts: ["既存"], preferences: [] });
  const processed: string[] = [];
  const taskCoordinator = new TaskCoordinator();
  const coordinator = new SharedMemoryCoordinator({
    store,
    idleSeconds: 0.01,
    logger: pino({ level: "silent" }),
    maxBatchAgeSeconds: 1,
    maxBatchMessages: 10,
    processor: {
      async process(_guildId, _scopes, messages) {
        processed.push(...messages.map((message) => message.id));
      },
    },
    taskCoordinator,
  });

  coordinator.dispose();
  coordinator.enqueue(createMessage("guild-a", "message-a1", "停止後"));

  assert.equal(
    await coordinator.getContext({ channelId: "guild-a-channel", guildId: "guild-a" }),
    undefined,
  );
  assert.deepEqual(await coordinator.listGuilds(), []);
  await coordinator.flush();
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 30);
  });
  await taskCoordinator.waitForCompletion();
  assert.deepEqual(processed, []);
  await assert.rejects(
    coordinator.writeFile("guild-a", { type: "guild" }, "# memory"),
    /disposed/u,
  );
  await assert.rejects(coordinator.deleteFile("guild-a", { type: "guild" }), /disposed/u);
});

function createMessage(guildId: string, id: string, content: string): DiscordMessage {
  return {
    author: {
      bot: false,
      displayName: "ユーザー",
      id: "user-1",
      username: "user",
    },
    channelId: `${guildId}-channel`,
    content,
    guildId,
    id,
    occurredAt: "2026-10-14T09:30:42.123Z",
    images: [],
  };
}

function byFirstId(left: readonly string[], right: readonly string[]): number {
  return (left[0] ?? "").localeCompare(right[0] ?? "");
}
