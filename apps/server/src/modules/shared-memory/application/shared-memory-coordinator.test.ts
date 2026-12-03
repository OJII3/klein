import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import pino from "pino";

import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import { TaskCoordinator } from "@app/task-coordinator";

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

test("keeps full memory in shadow mode and when no query is supplied", async () => {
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

test("keeps every fact when the relevance filter fails", async () => {
  await using temp = await createTempDir("klein-memory-");
  const emptyCoordinator = await createRelevanceCoordinator(temp.path, {
    filter: {
      async filter() {
        return [];
      },
    },
    maxCandidates: 8,
    mode: "on",
  });
  const throwingCoordinator = await createRelevanceCoordinator(temp.path, {
    filter: {
      async filter() {
        throw new Error("classifier unavailable");
      },
    },
    maxCandidates: 8,
    mode: "on",
  });

  try {
    for (const coordinator of [emptyCoordinator, throwingCoordinator]) {
      const context = await coordinator.getContext(
        { channelId: "channel-1", guildId: "guild-a" },
        { query: "猫の話" },
      );
      assert.match(context ?? "", /猫の話が好き/u);
      assert.match(context ?? "", /猫の話は面白い/u);
    }
  } finally {
    emptyCoordinator.dispose();
    throwingCoordinator.dispose();
  }
});

async function createRelevanceCoordinator(
  directory: string,
  relevance: NonNullable<SharedMemoryCoordinatorOptions["relevance"]>,
): Promise<SharedMemoryCoordinator> {
  const store = new MarkdownSharedMemoryStore(join(directory, "memory"));
  await store.write(
    "guild-a",
    { type: "guild" },
    { facts: ["猫の話が好き", "猫の話は面白い"], preferences: ["猫が好き"] },
  );
  return new SharedMemoryCoordinator({
    store,
    idleSeconds: 60,
    logger: pino({ level: "silent" }),
    maxBatchAgeSeconds: 60,
    maxBatchMessages: 10,
    processor: {
      async process() {},
    },
    relevance,
    taskCoordinator: new TaskCoordinator(),
  });
}

function createRelevanceFilter(
  calls: string[][],
  keep: (text: string) => boolean,
): MemoryRelevanceFilter {
  return {
    async filter({ candidates }) {
      calls.push(candidates.map((candidate) => candidate.text));
      return candidates.map((candidate) => ({
        id: candidate.id,
        keep: keep(candidate.text),
        probability: keep(candidate.text) ? 0.9 : 0.1,
      }));
    },
  };
}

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
