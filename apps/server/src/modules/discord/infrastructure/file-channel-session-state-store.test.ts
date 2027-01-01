import assert from "node:assert/strict";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";
import { serializeDiscordConversationKey } from "../domain/discord-conversation-key";
import {
  CHANNEL_ROTATION_IDLE_MS,
  createDiscordConversationSessionKey,
  getChannelRotationBucket,
  isChannelRotationDue,
} from "../domain/discord-channel-session-state";
import { FileChannelSessionStateStore } from "./file-channel-session-state-store";
import { createTempDir } from "../../../testing/temp-dir";

function jst(isoLocal: string): number {
  return Date.parse(`${isoLocal}+09:00`);
}

function createState(overrides: Partial<ChannelSessionState> = {}): ChannelSessionState {
  return {
    conversationKey: { kind: "discord", channelId: "channel-a" },
    sessionKey: createDiscordConversationSessionKey({ kind: "discord", channelId: "channel-a" }),
    lastActivityAt: jst("2026-11-02T12:00:00"),
    lastRotationDate: "2026-11-02T12",
    hasActivitySinceRotation: true,
    ...overrides,
  };
}

test("buckets timestamps into four hour windows in JST", () => {
  assert.equal(getChannelRotationBucket(jst("2026-11-02T00:00:00")), "2026-11-02T00");
  assert.equal(getChannelRotationBucket(jst("2026-11-02T03:59:59")), "2026-11-02T00");
  assert.equal(getChannelRotationBucket(jst("2026-11-02T04:00:00")), "2026-11-02T04");
  assert.equal(getChannelRotationBucket(jst("2026-11-02T12:34:56")), "2026-11-02T12");
  assert.equal(getChannelRotationBucket(jst("2026-11-02T23:59:59")), "2026-11-02T20");
  assert.equal(getChannelRotationBucket(jst("2026-11-03T00:00:00")), "2026-11-03T00");
});

test("rotation is due only after an idle hour in a later bucket", () => {
  const now = jst("2026-11-02T16:30:00");

  assert.equal(isChannelRotationDue(createState(), now), true);
  assert.equal(
    isChannelRotationDue(createState({ lastRotationDate: "2026-11-02T16" }), now),
    false,
  );
  assert.equal(
    isChannelRotationDue(createState({ lastActivityAt: now - CHANNEL_ROTATION_IDLE_MS + 1 }), now),
    false,
  );
  assert.equal(isChannelRotationDue(createState({ hasActivitySinceRotation: false }), now), false);
  assert.equal(isChannelRotationDue(createState({ lastActivityAt: null }), now), false);
});

test("persists and reloads channel session state from disk", async () => {
  await using temp = await createTempDir("klein-channel-session-state-");
  const directory = temp.path;
  const store = new FileChannelSessionStateStore(directory);
  const key = { kind: "discord" as const, channelId: "42" };
  const initial = await store.getOrCreate(key, "2026-10-25T12");
  assert.deepEqual(initial, {
    conversationKey: key,
    sessionKey: "discord-channel:42",
    lastActivityAt: null,
    lastRotationDate: "2026-10-25T12",
    hasActivitySinceRotation: true,
  });
  assert.deepEqual(await store.list(), []);

  const saved: ChannelSessionState = {
    ...initial,
    accessScope: "owner:123",
    channelName: "general",
    handoffContext: "A conversation to continue",
    lastActivityAt: 123,
    hasActivitySinceRotation: false,
  };
  await store.save(saved);

  const reopened = new FileChannelSessionStateStore(directory);
  assert.deepEqual(await reopened.getOrCreate(key, "2099-01-01T00"), saved);
  assert.deepEqual(await reopened.list(), [saved]);
  assert.deepEqual(await reopened.listChannelNames(), new Map([["42", "general"]]));
});

test("quarantines legacy and malformed state files and starts fresh", async () => {
  await using temp = await createTempDir("klein-channel-session-state-");
  const directory = temp.path;
  const key = { kind: "discord" as const, channelId: "42" };
  await writeFile(
    join(directory, `${encodeURIComponent(serializeDiscordConversationKey(key))}.json`),
    "{not json",
    "utf8",
  );
  await writeFile(
    join(directory, "legacy.json"),
    JSON.stringify({
      channelId: "42",
      sessionKey: "discord-channel:42",
      lastActivityAt: 1,
      lastRotationDate: "2026-10-11",
      hasActivitySinceRotation: false,
    }),
    "utf8",
  );

  const store = new FileChannelSessionStateStore(directory);
  assert.deepEqual(await store.getOrCreate(key, "2026-10-25T12"), {
    conversationKey: key,
    sessionKey: "discord-channel:42",
    lastActivityAt: null,
    lastRotationDate: "2026-10-25T12",
    hasActivitySinceRotation: true,
  });
  assert.deepEqual(await store.list(), []);
  assert.equal((await readdir(join(directory, "corrupt"))).length, 2);
});
