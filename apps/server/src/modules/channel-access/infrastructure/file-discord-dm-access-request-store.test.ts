import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import { createTempDir } from "../../../testing/temp-dir";
import { FileDiscordDmAccessRequestStore } from "./file-discord-dm-access-request-store";

const request = {
  requestId: "request-1",
  channelId: "dm-channel",
  pendingChannelId: "dm-channel",
  requesterUserId: "user-123",
  displayName: "ゲスト",
  pendingMessageId: "500",
  ownerMessageId: "600",
  expiresAt: "2026-12-04T12:00:00.000Z",
} as const;

test("persists and removes pending DM access requests", async () => {
  await using temp = await createTempDir("klein-discord-dm-access-requests-");
  const filePath = join(temp.path, "requests.json");
  const store = new FileDiscordDmAccessRequestStore(filePath);
  await store.load();

  await store.save(request);

  const reloaded = new FileDiscordDmAccessRequestStore(filePath);
  await reloaded.load();
  assert.deepEqual(reloaded.list(), [request]);

  await reloaded.remove(request.requestId);
  const afterRemoval = new FileDiscordDmAccessRequestStore(filePath);
  await afterRemoval.load();
  assert.deepEqual(afterRemoval.list(), []);
});

test("quarantines invalid pending DM access requests", async () => {
  await using temp = await createTempDir("klein-discord-dm-access-requests-");
  const filePath = join(temp.path, "requests.json");
  const store = new FileDiscordDmAccessRequestStore(filePath);

  await writeFile(filePath, JSON.stringify({ requests: [{ requestId: "request-1" }] }));
  await store.load();

  assert.deepEqual(store.list(), []);
  assert.deepEqual(await readdir(temp.path), ["corrupt"]);
});
