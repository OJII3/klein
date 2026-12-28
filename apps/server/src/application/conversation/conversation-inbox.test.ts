import assert from "node:assert/strict";
import { access, mkdir, readFile, readdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import type { AgentEvent } from "@shared/model/agent/agent-event";
import type { DiscordMessage } from "@shared/model/discord/message";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import { serializeDiscordConversationKey } from "@modules/discord";
import { isRecord, parseJson } from "@shared/kernel/type-guards";
import { ConversationInbox, type InboxItemStatus, type NewInboxItem } from "./conversation-inbox";
import { createTempDir } from "../../testing/temp-dir";

const channelA: DiscordConversationKey = { kind: "discord", channelId: "channel-a" };
const channelB: DiscordConversationKey = { kind: "discord", channelId: "channel-b" };
const channelC: DiscordConversationKey = { kind: "discord", channelId: "channel-c" };

function createDiscordMessage(id: string, content = "hello"): DiscordMessage {
  return {
    occurredAt: "2026-11-25T00:00:00.000Z",
    channelId: "channel-a",
    guildId: "guild-1",
    author: { bot: false, id: "user-1", username: "alice", displayName: "Alice" },
    content,
    id,
    images: [],
  };
}

function createDiscordItem(
  id: string,
  enqueuedAt: string,
  conversationKey: DiscordConversationKey = channelA,
  content = "hello",
): NewInboxItem {
  return {
    kind: "discord.message",
    id,
    conversationKey,
    enqueuedAt,
    message: createDiscordMessage(id, content),
  };
}

function getConversationDirectory(
  stateDir: string,
  conversationKey: DiscordConversationKey,
): string {
  return join(
    stateDir,
    "inbox",
    encodeURIComponent(serializeDiscordConversationKey(conversationKey)),
  );
}

function getItemPath(
  stateDir: string,
  conversationKey: DiscordConversationKey,
  id: string,
  statusDirectory: "pending" | "claimed" | "completed" = "pending",
): string {
  return join(
    getConversationDirectory(stateDir, conversationKey),
    statusDirectory,
    `${encodeURIComponent(id)}.json`,
  );
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readStoredItem(path: string): Promise<Record<string, unknown>> {
  const value: unknown = parseJson(await readFile(path, "utf8"));
  if (!isRecord(value)) throw new Error("stored item is not an object");
  return value;
}

async function writeLegacyItem(
  directory: string,
  item: NewInboxItem,
  status: InboxItemStatus,
): Promise<string> {
  const path = join(directory, `${encodeURIComponent(item.id)}.json`);
  await writeFile(
    path,
    JSON.stringify({
      ...item,
      status,
      attempts: status === "pending" ? 0 : 1,
      ...(status === "claimed" ? { claimedAt: "2026-11-25T00:00:01.000Z" } : {}),
      ...(status === "pending" ? {} : { finishedAt: "2026-11-25T00:00:02.000Z" }),
    }),
    "utf8",
  );
  return path;
}

test("enqueue writes a pending item and ignores a duplicate id", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  assert.equal(
    await store.enqueue(
      createDiscordItem("message-1", "2026-11-25T00:00:00.000Z", channelA, "first"),
    ),
    true,
  );
  const path = getItemPath(temp.path, channelA, "message-1");
  const original = await readFile(path, "utf8");
  const stored = await readStoredItem(path);
  assert.equal(stored.status, "pending");
  assert.equal(stored.attempts, 0);

  assert.equal(
    await store.enqueue(
      createDiscordItem("message-1", "2026-11-25T00:05:00.000Z", channelA, "second"),
    ),
    false,
  );
  assert.equal(await readFile(path, "utf8"), original);
  assert.deepEqual(await readdir(join(getConversationDirectory(temp.path, channelA), "pending")), [
    "message-1.json",
  ]);

  const claimed = await store.claimNext(channelA);
  assert.equal(claimed?.kind, "discord.message");
  if (claimed?.kind !== "discord.message") throw new Error("expected a Discord message");
  assert.equal(claimed.message.content, "first");
});

test("claimNext takes the oldest pending item and breaks equal times by id", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  await store.enqueue(createDiscordItem("later", "2026-11-25T00:00:02.000Z"));
  await store.enqueue(createDiscordItem("b", "2026-11-25T00:00:01.000Z"));
  await store.enqueue(createDiscordItem("a", "2026-11-25T00:00:01.000Z"));

  assert.equal((await store.claimNext(channelA))?.id, "a");
  assert.equal((await store.claimNext(channelA))?.id, "b");
  assert.equal((await store.claimNext(channelA))?.id, "later");
  assert.equal(await store.claimNext(channelA), undefined);
});

test("claimNext increments attempts and finish persists the terminal status", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  await store.enqueue(createDiscordItem("message-1", "2026-11-25T00:00:00.000Z"));
  const claimed = await store.claimNext(channelA);
  assert.ok(claimed);
  assert.equal(claimed.status, "claimed");
  assert.equal(claimed.attempts, 1);
  assert.equal(typeof claimed.claimedAt, "string");

  await store.finish(claimed, "failed", "send failed");

  const stored = await readStoredItem(getItemPath(temp.path, channelA, "message-1", "completed"));
  assert.equal(stored.status, "failed");
  assert.equal(stored.attempts, 1);
  assert.equal(stored.error, "send failed");
  assert.equal(typeof stored.finishedAt, "string");
  assert.equal(await store.recoverClaims(), 0);
  assert.deepEqual(await store.listPendingConversations(), []);
});

test("recoverClaims returns claimed items to pending and keeps attempts", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  await store.enqueue(createDiscordItem("first", "2026-11-25T00:00:00.000Z"));
  await store.enqueue(createDiscordItem("second", "2026-11-25T00:00:01.000Z"));
  assert.ok(await store.claimNext(channelA));
  assert.ok(await store.claimNext(channelA));

  for (const id of ["first", "second"]) {
    const claimedStored = await readStoredItem(getItemPath(temp.path, channelA, id, "claimed"));
    assert.equal(claimedStored.status, "claimed");
    assert.equal(claimedStored.attempts, 1);
    assert.equal(typeof claimedStored.claimedAt, "string");
  }

  assert.equal(await store.recoverClaims(), 2);

  for (const id of ["first", "second"]) {
    const stored = await readStoredItem(getItemPath(temp.path, channelA, id, "pending"));
    assert.equal(stored.status, "pending");
    assert.equal(stored.attempts, 1);
    assert.equal(stored.claimedAt, undefined);
  }

  const reclaimed = await store.claimNext(channelA);
  assert.ok(reclaimed);
  assert.equal(reclaimed.id, "first");
  assert.equal(reclaimed.attempts, 2);
  assert.equal(await store.recoverClaims(), 1);
});

test("round-trips Discord messages and agent events", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  const message: DiscordMessage = {
    occurredAt: "2026-11-25T01:02:03.456Z",
    channelId: "channel-a",
    channelName: "general",
    guildId: "guild-1",
    parentChannelId: "parent-1",
    threadId: "thread-1",
    author: { bot: false, id: "user-1", username: "alice", displayName: "Alice" },
    content: "look at this",
    id: "message-rich",
    images: [
      {
        id: "image-1",
        filename: "cat.png",
        mimeType: "image/png",
        data: "aGVsbG8=",
      },
    ],
    replyTo: {
      id: "message-parent",
      author: { bot: false, id: "user-2", username: "bob", displayName: "Bob" },
      content: "original",
    },
  };
  const discordInput: NewInboxItem = {
    kind: "discord.message",
    id: "message-rich",
    conversationKey: channelA,
    accessScope: "owner:user-1",
    enqueuedAt: "2026-11-25T01:02:03.456Z",
    message,
  };
  const event: AgentEvent = {
    id: "event-1",
    occurredAt: "2026-11-25T01:03:00.000Z",
    type: "notification",
    source: "scheduler",
    content: [
      { type: "text", text: "reminder" },
      { type: "image", data: "aGVsbG8=", mimeType: "image/png" },
    ],
  };
  const eventInput: NewInboxItem = {
    kind: "agent.event",
    id: "event-1",
    conversationKey: channelA,
    enqueuedAt: "2026-11-25T01:03:00.000Z",
    event,
  };

  await store.enqueue(discordInput);
  await store.enqueue(eventInput);

  const claimedMessage = await store.claimNext(channelA);
  assert.ok(claimedMessage);
  const { claimedAt: messageClaimedAt, ...messageRest } = claimedMessage;
  assert.equal(typeof messageClaimedAt, "string");
  assert.deepEqual(messageRest, { ...discordInput, status: "claimed", attempts: 1 });

  const claimedEvent = await store.claimNext(channelA);
  assert.ok(claimedEvent);
  const { claimedAt: eventClaimedAt, ...eventRest } = claimedEvent;
  assert.equal(typeof eventClaimedAt, "string");
  assert.deepEqual(eventRest, { ...eventInput, status: "claimed", attempts: 1 });
});

test("round-trips an agent event completion payload and reads it back by id", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);
  const eventInput: NewInboxItem = {
    kind: "agent.event",
    id: "initiative:goal-1:signal-1",
    conversationKey: channelA,
    enqueuedAt: "2026-11-25T01:03:00.000Z",
    event: {
      id: "initiative:goal-1:signal-1",
      occurredAt: "2026-11-25T01:03:00.000Z",
      type: "initiative.result",
      source: "initiative",
      content: [{ type: "text", text: "result" }],
    },
    completion: {
      kind: "initiative-result",
      goalId: "goal-1",
      signal: {
        version: 1,
        id: "signal-1",
        channelId: "channel-a",
        accessScope: "public",
        audience: "public",
        source: { kind: "goal", ref: "goal-1" },
        topic: "topic",
        title: "title",
        summary: "summary",
        urgency: "today",
        dedupeKey: "dedupe",
        observedAt: "2026-11-25T00:00:00.000Z",
        status: "queued",
      },
    },
  };

  assert.equal(await store.enqueue(eventInput), true);
  const stored = await new ConversationInbox(temp.path).getItem(
    channelA,
    "initiative:goal-1:signal-1",
  );
  assert.ok(stored);
  assert.equal(stored.kind, "agent.event");
  assert.deepEqual(stored.completion, eventInput.completion);
  assert.equal(stored.status, "pending");
});

test("allows retrying a failed item id but still ignores a completed duplicate", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);
  const input = createDiscordItemHelper();

  assert.equal(await store.enqueue(input), true);
  const failed = await store.claimNext(channelA);
  assert.ok(failed);
  await store.finish(failed, "failed", "prompt failed");
  assert.equal(await store.enqueue(input), true);

  const retried = await store.claimNext(channelA);
  assert.ok(retried);
  assert.equal(retried.id, "retryable");
  assert.equal(retried.attempts, 2);
  await store.finish(retried, "done");
  assert.equal(await store.enqueue(input), false);
});

function createDiscordItemHelper(): NewInboxItem {
  return createDiscordItem("retryable", "2026-11-25T00:00:00.000Z");
}

test("moves malformed items to corrupt/ while loading valid siblings", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  await store.enqueue(createDiscordItem("valid", "2026-11-25T00:00:00.000Z"));
  const directory = getConversationDirectory(temp.path, channelA);
  await writeFile(join(directory, "broken.json"), "{not json", "utf8");
  await writeFile(
    join(directory, "partial.json"),
    JSON.stringify({ kind: "discord.message", id: "partial" }),
    "utf8",
  );
  const otherDirectory = getConversationDirectory(temp.path, channelB);
  await mkdir(otherDirectory, { recursive: true });
  await writeFile(join(otherDirectory, "broken.json"), "{not json", "utf8");

  assert.deepEqual(await store.listPendingConversations(), [channelA]);
  assert.equal((await store.claimNext(channelA))?.id, "valid");
  assert.equal(await store.claimNext(channelA), undefined);
  assert.equal(await store.claimNext(channelB), undefined);

  assert.deepEqual((await readdir(directory)).toSorted(), ["claimed", "corrupt", "pending"]);
  assert.equal((await readdir(join(directory, "corrupt"))).length, 2);
  assert.deepEqual(await readdir(join(directory, "claimed")), ["valid.json"]);
  assert.deepEqual(await readdir(join(directory, "pending")), []);
  assert.deepEqual(await readdir(otherDirectory), ["corrupt"]);
  assert.equal((await readdir(join(otherDirectory, "corrupt"))).length, 1);
});

test("lists conversations that still have pending items", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);

  await store.enqueue(createDiscordItem("a-1", "2026-11-25T00:00:00.000Z", channelA));
  await store.enqueue(createDiscordItem("b-1", "2026-11-25T00:00:01.000Z", channelB));
  await store.enqueue(createDiscordItem("c-1", "2026-11-25T00:00:02.000Z", channelC));

  const claimed = await store.claimNext(channelC);
  assert.ok(claimed);
  await store.finish(claimed, "done");

  assert.deepEqual(await store.listPendingConversations(), [channelA, channelB]);

  const first = await store.claimNext(channelA);
  assert.ok(first);
  await store.finish(first, "interrupted");
  assert.deepEqual(await store.listPendingConversations(), [channelB]);
});

test("treats a missing inbox directory as empty", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(join(temp.path, "missing"));

  assert.deepEqual(await store.listPendingConversations(), []);
  assert.equal(await store.claimNext(channelA), undefined);
  assert.equal(await store.recoverClaims(), 0);
});

test("prunes completed items to bound disk growth while keeping recent deduplication", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path, { maxCompletedItemsPerConversation: 2 });

  for (const [index, id] of ["old", "middle", "new"].entries()) {
    assert.equal(
      await store.enqueue(createDiscordItem(id, `2026-11-25T00:00:0${index}.000Z`)),
      true,
    );
    const claimed = await store.claimNext(channelA);
    assert.equal(claimed?.id, id);
    assert.ok(claimed);
    await store.finish(claimed, "done");
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }

  const completedDirectory = join(getConversationDirectory(temp.path, channelA), "completed");
  const completed = (await readdir(completedDirectory)).toSorted();
  assert.deepEqual(completed, ["middle.json", "new.json"]);
  assert.equal(await fileExists(getItemPath(temp.path, channelA, "old", "completed")), false);

  assert.equal(await store.enqueue(createDiscordItem("old", "2026-11-25T00:01:00.000Z")), true);
  assert.equal(await store.enqueue(createDiscordItem("new", "2026-11-25T00:01:01.000Z")), false);
});

test("recovers claimed work across restart and lists only conversations with pending items", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const first = new ConversationInbox(temp.path);

  await first.enqueue(createDiscordItem("a-done", "2026-11-25T00:00:00.000Z", channelA));
  await first.enqueue(createDiscordItem("a-claimed", "2026-11-25T00:00:01.000Z", channelA));
  await first.enqueue(createDiscordItem("a-pending", "2026-11-25T00:00:02.000Z", channelA));
  await first.enqueue(createDiscordItem("b-pending", "2026-11-25T00:00:03.000Z", channelB));

  const done = await first.claimNext(channelA);
  assert.equal(done?.id, "a-done");
  assert.ok(done);
  await first.finish(done, "done");

  const claimed = await first.claimNext(channelA);
  assert.equal(claimed?.id, "a-claimed");
  assert.ok(claimed);

  const restarted = new ConversationInbox(temp.path);
  assert.deepEqual(await restarted.listPendingConversations(), [channelA, channelB]);

  assert.equal(await restarted.recoverClaims(), 1);
  assert.deepEqual(await restarted.listPendingConversations(), [channelA, channelB]);

  const recovered = await restarted.claimNext(channelA);
  assert.equal(recovered?.id, "a-claimed");
  assert.equal(recovered?.attempts, 2);
  assert.ok(recovered);
  await restarted.finish(recovered, "done");

  assert.deepEqual(await restarted.listPendingConversations(), [channelA, channelB]);
  const next = await restarted.claimNext(channelA);
  assert.equal(next?.id, "a-pending");
  assert.ok(next);
  await restarted.finish(next, "done");
  assert.deepEqual(await restarted.listPendingConversations(), [channelB]);
});

test("migrates legacy items safely across concurrent inbox operations", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const directory = getConversationDirectory(temp.path, channelA);
  await mkdir(directory, { recursive: true });
  const legacyIds = ["legacy-1", "legacy-2", "legacy-3"];
  for (const [index, id] of legacyIds.entries()) {
    await writeLegacyItem(
      directory,
      createDiscordItem(id, `2026-11-25T00:00:0${index}.000Z`),
      "pending",
    );
  }

  const first = new ConversationInbox(temp.path);
  const second = new ConversationInbox(temp.path);
  const claimFirstPromise = first.claimNext(channelA);
  const claimSecondPromise = second.claimNext(channelA);
  const enqueuePromise = first.enqueue(createDiscordItem("new", "2026-11-25T00:00:09.000Z"));
  await Promise.all([
    ...Array.from({ length: 8 }, (_, index) =>
      (index % 2 === 0 ? first : second).listPendingConversations(),
    ),
    claimFirstPromise,
    claimSecondPromise,
    enqueuePromise,
  ]);

  const claimed = (await Promise.all([claimFirstPromise, claimSecondPromise])).filter(
    (item) => item !== undefined,
  );
  assert.equal(claimed.length, 2);
  assert.notEqual(claimed[0]?.id, claimed[1]?.id);
  assert.equal(await enqueuePromise, true);

  const rootFiles = (await readdir(directory)).filter((name) => name.endsWith(".json"));
  assert.deepEqual(rootFiles, []);
  assert.equal((await readdir(join(directory, "claimed"))).length, 2);
  assert.equal((await readdir(join(directory, "pending"))).length, 2);
});

test("prunes a legacy completed backlog after migration without a new finish", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const directory = getConversationDirectory(temp.path, channelA);
  await mkdir(directory, { recursive: true });
  for (const [index, id] of ["old", "middle", "new"].entries()) {
    const path = await writeLegacyItem(
      directory,
      createDiscordItem(id, `2026-11-25T00:00:0${index}.000Z`),
      "done",
    );
    const timestamp = new Date(Date.UTC(2026, 0, index + 1));
    await utimes(path, timestamp, timestamp);
  }

  const store = new ConversationInbox(temp.path, { maxCompletedItemsPerConversation: 2 });
  assert.deepEqual(await store.listPendingConversations(), []);

  const completedDirectory = join(directory, "completed");
  assert.deepEqual((await readdir(completedDirectory)).toSorted(), ["middle.json", "new.json"]);
  assert.equal(await fileExists(getItemPath(temp.path, channelA, "old", "completed")), false);
  assert.deepEqual(
    (await readdir(directory)).filter((name) => name.endsWith(".json")),
    [],
  );
});

test("carries attempts when retrying a failed item and stops at the attempt limit", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);
  const input = createDiscordItem("retry-limit", "2026-11-25T00:00:00.000Z");

  assert.equal(await store.enqueue(input), true);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const claimed = await store.claimNext(channelA);
    assert.ok(claimed);
    assert.equal(claimed.id, "retry-limit");
    assert.equal(claimed.attempts, attempt);
    await store.finish(claimed, "failed", "boom");
    assert.equal(await store.enqueue(input), attempt < 3);
  }

  const stored = await readStoredItem(getItemPath(temp.path, channelA, "retry-limit", "completed"));
  assert.equal(stored.status, "failed");
  assert.equal(stored.attempts, 3);
  assert.equal(await store.claimNext(channelA), undefined);
});

test("retries an interrupted item while carrying its attempts", async () => {
  await using temp = await createTempDir("klein-conversation-inbox-");
  const store = new ConversationInbox(temp.path);
  const input = createDiscordItem("interrupted-retry", "2026-11-25T00:00:00.000Z");

  assert.equal(await store.enqueue(input), true);
  const first = await store.claimNext(channelA);
  assert.ok(first);
  await store.finish(first, "interrupted");

  assert.equal(await store.enqueue(input), true);
  const second = await store.claimNext(channelA);
  assert.ok(second);
  assert.equal(second.attempts, 2);
  await store.finish(second, "done");
  assert.equal(await store.enqueue(input), false);
});
