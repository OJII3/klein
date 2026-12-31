import assert from "node:assert/strict";
import test from "node:test";

import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";

import {
  createHarness,
  createMessage,
  createProactiveStub,
  eventText,
} from "@testing/agent-coordinator-test-helpers";
import { MAX_CONSECUTIVE_BOT_REPLIES } from "./conversation-pacing";

test("runs an approved direct message in the user's private scope", async () => {
  const proactiveCalls: Array<{ channelId: string; accessScope: string }> = [];
  const observed: string[] = [];
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "approval" },
      "owner-123",
      undefined,
      undefined,
      undefined,
      (userId) => (userId === "user-456" ? "allow" : undefined),
    ),
    ownerUserId: "owner-123",
    userMemoryCoordinator: {
      async observe(message) {
        observed.push(message.id);
      },
    },
    proactive: createProactiveStub({
      async getContext(input) {
        proactiveCalls.push(input);
        return {};
      },
    }),
  });

  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("dm-channel", "message-a", "こんにちは", {
        author: {
          bot: false,
          id: "user-456",
          username: "guest",
          displayName: "ゲスト",
        },
      }),
    );

    assert.deepEqual(harness.createdSessionKeys, ["discord-channel:dm-channel:user:user-456"]);
    assert.deepEqual(harness.ownerFeaturesAllowed, [false]);
    assert.deepEqual(observed, ["message-a"]);
    assert.deepEqual(proactiveCalls, [{ channelId: "dm-channel", accessScope: "user:user-456" }]);
    const turn = harness.prompts.get("dm-channel:user:user-456")?.[0];
    assert.ok(turn);
    assert.match(JSON.stringify(turn.context.blocks), /Access: direct message/u);
    assert.doesNotMatch(JSON.stringify(turn.context.blocks), /public channel/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("asks the owner before dropping an unapproved direct message", async () => {
  const requests: unknown[] = [];
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "approval" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
    dmAccessMode: "approval",
    requestDmAccess: async (request) => {
      requests.push(request);
    },
  });

  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("dm-channel", "message-a", "はじめまして", {
        author: {
          bot: false,
          id: "user-456",
          username: "guest",
          displayName: "ゲスト",
        },
      }),
    );

    assert.equal(harness.createdSessionKeys.length, 0);
    assert.equal(harness.prompts.size, 0);
    assert.deepEqual(requests, [
      {
        channelId: "dm-channel",
        pendingChannelId: "dm-channel",
        requesterUserId: "user-456",
        displayName: "ゲスト",
      },
    ]);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("does not request DM access for bots or owners", async () => {
  const requests: unknown[] = [];
  const requestDmAccess = async (request: unknown): Promise<void> => {
    requests.push(request);
  };
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "approval" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
    dmAccessMode: "approval",
    requestDmAccess,
  });

  try {
    for (const author of [
      { bot: true, id: "bot-456", username: "bot", displayName: "Bot" },
      { bot: false, id: "owner-123", username: "owner", displayName: "オーナー" },
    ]) {
      await harness.agentCoordinator.handleDiscordMessage(
        createMessage("dm-channel", `message-${author.id}`, "こんにちは", { author }),
      );
    }
    assert.deepEqual(requests, []);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("admits a bystander into the owner session without owner-only context", async () => {
  const observed: string[] = [];
  const proactiveChannels: string[] = [];
  let memoryReads = 0;
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "owner", directMessages: "deny" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
    userMemoryCoordinator: {
      async observe(message) {
        observed.push(message.id);
      },
    },
    userMemoryStore: {
      async read() {
        memoryReads += 1;
        return undefined;
      },
    },
    proactive: createProactiveStub({
      async getContext(input) {
        proactiveChannels.push(input.channelId);
        return {};
      },
    }),
  });

  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("channel-a", "message-a", "オーナー以外の雑談", {
        guildId: "guild-123",
        author: {
          bot: false,
          id: "user-456",
          username: "guest",
          displayName: "ゲスト",
        },
      }),
    );

    assert.deepEqual(observed, []);
    assert.deepEqual(proactiveChannels, []);
    assert.equal(memoryReads, 0);
    assert.deepEqual(harness.createdSessionKeys, ["discord-channel:channel-a:owner:owner-123"]);
    assert.deepEqual(harness.ownerFeaturesAllowed, [false]);
    const turn = harness.prompts.get("channel-a:owner:owner-123")?.[0];
    assert.ok(turn);
    assert.match(eventText(turn.event), /someone other than your owner/u);
    assert.match(eventText(turn.event), /オーナー以外の雑談/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("keeps owner-channel messages from the owner on the existing path", async () => {
  const observed: string[] = [];
  const proactiveChannels: string[] = [];
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "owner", directMessages: "deny" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
    userMemoryCoordinator: {
      async observe(message) {
        observed.push(message.id);
      },
    },
    proactive: createProactiveStub({
      async getContext(input) {
        proactiveChannels.push(input.channelId);
        return {};
      },
    }),
  });

  try {
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("channel-a", "message-a", "オーナーの発言", {
        guildId: "guild-123",
        author: {
          bot: false,
          id: "owner-123",
          username: "owner",
          displayName: "オーナー",
        },
      }),
    );

    assert.deepEqual(observed, ["message-a"]);
    assert.deepEqual(proactiveChannels, ["channel-a"]);
    assert.deepEqual(harness.createdSessionKeys, ["discord-channel:channel-a:owner:owner-123"]);
    const turn = harness.prompts.get("channel-a:owner:owner-123")?.[0];
    assert.ok(turn);
    assert.doesNotMatch(eventText(turn.event), /someone other than your owner/u);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("keeps bots and denied messages out of owner-channel message processing", async () => {
  const ownerChannel = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "owner", directMessages: "deny" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
  });
  const deniedChannel = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "deny" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
  });

  try {
    await ownerChannel.agentCoordinator.handleDiscordMessage(
      createMessage("channel-a", "message-bot", "bot", {
        guildId: "guild-123",
        author: {
          bot: true,
          id: "owner-123",
          username: "owner-bot",
          displayName: "オーナーBot",
        },
      }),
    );
    await deniedChannel.agentCoordinator.handleDiscordMessage(
      createMessage("channel-a", "message-denied", "拒否", { guildId: "guild-123" }),
    );

    assert.equal(ownerChannel.prompts.size, 0);
    assert.equal(ownerChannel.createdSessionKeys.length, 0);
    assert.equal(deniedChannel.prompts.size, 0);
    assert.equal(deniedChannel.createdSessionKeys.length, 0);
  } finally {
    await ownerChannel.agentCoordinator.dispose();
    await deniedChannel.agentCoordinator.dispose();
  }
});

test("adds pacing guidance across multi-turn unaddressed human replies without dropping them", async () => {
  const sharedMemoryEnqueued: string[] = [];
  const harness = createHarness({
    characterName: "クライン",
    sharedMemoryCoordinator: {
      async getContext() {
        return undefined;
      },
      enqueue(message) {
        sharedMemoryEnqueued.push(message.id);
      },
    },
    replyWithMessage: true,
  });

  try {
    const unaddressedCount = 5;
    const expectedIds: string[] = [];
    for (let i = 1; i <= unaddressedCount; i += 1) {
      const id = `m-${i}`;
      expectedIds.push(id);
      await harness.agentCoordinator.handleDiscordMessage(
        createMessage("channel-a", id, `雑談${i}`, { guildId: "guild-123" }),
      );
    }
    expectedIds.push("m-mention");
    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("channel-a", "m-mention", "クラインこれどう思う", {
        guildId: "guild-123",
        mentionsSelf: true,
      }),
    );

    const turns = harness.prompts.get("channel-a") ?? [];
    assert.equal(turns.length, unaddressedCount + 1);
    assert.equal(
      turns[0]?.context.blocks?.some((block) => block.name === "conversation-pacing"),
      false,
    );
    for (let i = 1; i < unaddressedCount; i += 1) {
      assert.equal(
        turns[i]?.context.blocks?.some((block) => block.name === "conversation-pacing"),
        true,
      );
    }
    const mentionTurn = turns.at(-1);
    assert.equal(mentionTurn?.event.id, "m-mention");
    assert.equal(
      mentionTurn?.context.blocks?.some((block) => block.name === "conversation-pacing"),
      false,
    );
    assert.equal(
      mentionTurn?.context.blocks?.some((block) => block.name === "location"),
      true,
    );
    assert.deepEqual(sharedMemoryEnqueued, expectedIds);
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("applies the same pacing guidance to unaddressed owner messages without suppressing them", async () => {
  const harness = createHarness({
    accessPolicy: createDiscordAccessPolicy(
      { default: "owner", directMessages: "deny" },
      "owner-123",
    ),
    ownerUserId: "owner-123",
    characterName: "クライン",
    replyWithMessage: true,
  });

  try {
    const messageCount = 5;
    for (let i = 1; i <= messageCount; i += 1) {
      await harness.agentCoordinator.handleDiscordMessage(
        createMessage("channel-a", `owner-${i}`, `オーナーの発言${i}`, {
          guildId: "guild-123",
          author: {
            bot: false,
            id: "owner-123",
            username: "owner",
            displayName: "オーナー",
          },
        }),
      );
    }

    const turns = harness.prompts.get("channel-a:owner:owner-123") ?? [];
    assert.equal(turns.length, messageCount);
    assert.equal(
      turns[0]?.context.blocks?.some((block) => block.name === "conversation-pacing"),
      false,
    );
    for (let i = 1; i < messageCount; i += 1) {
      assert.equal(
        turns[i]?.context.blocks?.some((block) => block.name === "conversation-pacing"),
        true,
      );
    }
  } finally {
    await harness.agentCoordinator.dispose();
  }
});

test("suppresses consecutive bot replies past the bot-loop cap while still delivering human messages", async () => {
  const harness = createHarness({
    characterName: "クライン",
    replyWithMessage: true,
  });

  try {
    for (let i = 1; i <= MAX_CONSECUTIVE_BOT_REPLIES + 1; i += 1) {
      await harness.agentCoordinator.handleDiscordMessage(
        createMessage("channel-a", `bot-${i}`, `bot message ${i}`, {
          guildId: "guild-123",
          author: {
            bot: true,
            id: "bot-999",
            username: "other-bot",
            displayName: "OtherBot",
          },
        }),
      );
    }

    await harness.agentCoordinator.handleDiscordMessage(
      createMessage("channel-a", "human-1", "人間からの発言", { guildId: "guild-123" }),
    );

    const turns = harness.prompts.get("channel-a") ?? [];
    assert.equal(turns.length, MAX_CONSECUTIVE_BOT_REPLIES + 1);
    assert.equal(turns.at(-1)?.event.id, "human-1");
    assert.equal(
      turns.at(-1)?.context.blocks?.some((block) => block.name === "conversation-pacing"),
      true,
    );
  } finally {
    await harness.agentCoordinator.dispose();
  }
});
