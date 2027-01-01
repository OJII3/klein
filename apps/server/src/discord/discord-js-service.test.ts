import assert from "node:assert/strict";
import test from "node:test";

import { ActivityType, Events } from "discord.js";

import {
  FakeDiscordClient,
  createBotUser,
  createMessage,
  createImageAttachment,
  createHistoryMessageFetch,
} from "./discord-js-service-test-helpers";
import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordMessage } from "@shared/model/discord/message";
import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import { DiscordJsService, type DiscordServiceMessage } from "./discord-js-service";

test("forwards guild messages without a bot mention", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  const received: DiscordMessage[] = [];

  try {
    await service.start(async (message) => {
      received.push(message);
    });
    fakeClient.emit(Events.MessageCreate, createMessage());
    await service.flush();

    assert.equal(received.length, 1);
    assert.equal(received[0]?.content, "メンションなしのメッセージ");
  } finally {
    await service.stop();
  }
});

test("ignores only messages sent by this bot", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  const received: DiscordMessage[] = [];

  try {
    await service.start(async (message) => {
      received.push(message);
    });
    fakeClient.emit(
      Events.MessageCreate,
      createMessage({ author: { bot: true, id: "bot-123" }, content: "自分の送信メッセージ" }),
    );
    fakeClient.emit(
      Events.MessageCreate,
      createMessage({ author: { bot: true, id: "other-bot-456" }, content: "別 bot のメッセージ" }),
    );
    await service.flush();

    assert.equal(received.length, 1);
    assert.equal(received[0]?.author.id, "other-bot-456");
    assert.equal(received[0]?.content, "別 bot のメッセージ");
  } finally {
    await service.stop();
  }
});

test("forwards image attachments, including image-only messages", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  const received: DiscordMessage[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
      { headers: { "content-type": "image/png" } },
    );

  try {
    await service.start(async (message) => {
      received.push(message);
    });
    fakeClient.emit(
      Events.MessageCreate,
      createMessage({
        attachments: new Map([["attachment-123", createImageAttachment()]]),
        content: "",
      }),
    );
    await service.flush();

    assert.equal(received.length, 1);
    assert.equal(received[0]?.content, "");
    assert.deepEqual(
      received[0]?.images.map(({ filename, id, mimeType }) => ({ filename, id, mimeType })),
      [{ filename: "sample.png", id: "attachment-123", mimeType: "image/png" }],
    );
    assert.ok(received[0]?.images[0]?.data);
  } finally {
    globalThis.fetch = originalFetch;
    await service.stop();
  }
});

test("sets the bot usage as a custom status", async () => {
  const fakeClient = new FakeDiscordClient();
  const activities: unknown[] = [];
  fakeClient.user = createBotUser({
    setActivity: (activity) => activities.push(activity),
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  try {
    service.setActivity("65.5%/month (reset in 17 days)");
    assert.deepEqual(activities, [
      {
        name: "Custom Status",
        type: ActivityType.Custom,
        state: "65.5%/month (reset in 17 days)",
      },
    ]);
  } finally {
    await service.stop();
  }
});

test("pauses message handling while the bot is idle", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const operatingState = new DiscordOperatingState();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    operatingState: operatingState,
    createClient: () => fakeClient,
  });

  const received: DiscordMessage[] = [];

  try {
    await service.start(async (message) => {
      received.push(message);
    });
    service.setOperatingMode("paused");
    fakeClient.emit(Events.MessageCreate, createMessage());
    await service.flush();

    assert.equal(operatingState.mode, "paused");
    assert.equal(received.length, 0);
  } finally {
    await service.stop();
  }
});

test("changes the Discord presence when the operating mode changes", async () => {
  const fakeClient = new FakeDiscordClient();
  const statuses: string[] = [];
  fakeClient.user = createBotUser({
    setStatus: (status) => statuses.push(status),
  });
  const operatingState = new DiscordOperatingState();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    operatingState: operatingState,
    createClient: () => fakeClient,
  });

  try {
    service.setOperatingMode("paused");
    service.setOperatingMode("active");

    assert.deepEqual(statuses, ["idle", "online"]);
    assert.equal(operatingState.mode, "active");
  } finally {
    await service.stop();
  }
});

test("message reads enforce inherited access and trusted requester identity", async () => {
  const fakeClient = new FakeDiscordClient();
  let reads = 0;
  fakeClient.channels.fetch = async (id) => ({
    id,
    guildId: "guild-123",
    isTextBased: () => true,
    isThread: () => id === "public" || id === "private-thread",
    parentId: "private",
    messages: {
      fetch: async () => {
        reads += 1;
        return createMessage();
      },
    },
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      {
        default: "deny",
        directMessages: "deny",
      },
      "user-123",
      {
        getGuildRule: (guildId) =>
          guildId === "guild-123"
            ? {
                channels: {
                  private: { access: "allow", threads: { public: { access: "allow" } } },
                },
              }
            : undefined,
      },
      (target) => (target.threadId === "private-thread" ? "user-123" : undefined),
    ),
    createClient: () => fakeClient,
  });
  const locator = { channelId: "private-thread", messageId: "message-123" };
  try {
    for (const requester of [
      undefined,
      { userId: "other-user" },
      { userId: "user-123", userIsBot: true },
    ]) {
      await assert.rejects(service.readMessage(locator, requester), /access denied/);
    }
    await assert.rejects(
      service.readMessage({ ...locator, channelId: "denied" }, { userId: "user-123" }),
      /access denied/,
    );
    assert.equal(reads, 0);
    assert.equal((await service.readMessage(locator, { userId: "user-123" })).id, "message-123");
    await service.readMessage({ ...locator, channelId: "public" });
    assert.equal(reads, 2);
  } finally {
    await service.stop();
  }
});

test("reads channel history with pagination options", async () => {
  const fakeClient = new FakeDiscordClient();
  const pageRequests: unknown[] = [];
  fakeClient.channels.fetch = async (id) => ({
    id,
    guildId: "guild-123",
    isTextBased: () => true,
    isThread: () => false,
    messages: {
      fetch: createHistoryMessageFetch((options) => {
        pageRequests.push(options);
        return new Map<string, DiscordServiceMessage>([
          [
            "message-2",
            {
              ...createMessage({
                attachments: new Map([["attachment-1", createImageAttachment()]]),
                author: { bot: true, id: "bot-123" },
                content: "新しい本文",
              }),
              id: "message-2",
            },
          ],
          ["message-1", { ...createMessage({ content: "古い本文" }), id: "message-1" }],
        ]);
      }),
    },
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  try {
    const messages = await service.readMessages({
      before: "message-3",
      channelId: "channel-123",
      limit: 2,
    });

    assert.deepEqual(pageRequests, [{ before: "message-3", limit: 2 }]);
    assert.deepEqual(
      messages.map((message) => ({
        attachments: message.attachments,
        authorBot: message.author.bot,
        content: message.content,
        id: message.id,
      })),
      [
        {
          attachments: [
            {
              filename: "sample.png",
              url: "https://cdn.discordapp.com/attachments/sample.png",
            },
          ],
          authorBot: true,
          content: "新しい本文",
          id: "message-2",
        },
        { attachments: [], authorBot: false, content: "古い本文", id: "message-1" },
      ],
    );
  } finally {
    await service.stop();
  }
});

test("channel history reads enforce inherited access", async () => {
  const fakeClient = new FakeDiscordClient();
  let reads = 0;
  fakeClient.channels.fetch = async (id) => ({
    id,
    guildId: "guild-123",
    isTextBased: () => true,
    isThread: () => id === "private-thread",
    parentId: "private",
    messages: {
      fetch: createHistoryMessageFetch(() => {
        reads += 1;
        return new Map<string, DiscordServiceMessage>();
      }),
    },
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "deny" },
      "user-123",
      {
        getGuildRule: (guildId) =>
          guildId === "guild-123"
            ? {
                channels: {
                  private: { access: "allow", threads: { public: { access: "allow" } } },
                },
              }
            : undefined,
      },
      (target) => (target.threadId === "private-thread" ? "user-123" : undefined),
    ),
    createClient: () => fakeClient,
  });

  try {
    await assert.rejects(
      service.readMessages({ channelId: "private-thread", limit: 10 }),
      /access denied/,
    );
    assert.equal(reads, 0);
    await service.readMessages({ channelId: "private-thread", limit: 10 }, { userId: "user-123" });
    assert.equal(reads, 1);
  } finally {
    await service.stop();
  }
});

test("resolves current channel locations, including thread parents and direct messages", async () => {
  const fakeClient = new FakeDiscordClient();
  const fetched: string[] = [];
  fakeClient.channels.fetch = async (id) => {
    fetched.push(id);
    if (id === "missing") return null;
    if (id === "voice") return { isTextBased: () => false };
    return {
      id,
      ...(id !== "dm" ? { guildId: "guild-123" } : {}),
      name: `${id}-name`,
      parentId: id === "thread" ? "parent-channel" : null,
      isTextBased: () => true,
      isThread: () => id === "thread",
    };
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });
  try {
    assert.deepEqual(await service.getChannelLocation("channel"), {
      guildId: "guild-123",
      channelId: "channel",
      threadId: undefined,
      channelName: "channel-name",
    });
    assert.deepEqual(await service.getChannelLocation("thread"), {
      guildId: "guild-123",
      channelId: "parent-channel",
      threadId: "thread",
      channelName: "thread-name",
    });
    assert.deepEqual(await service.getChannelLocation("dm"), {
      guildId: undefined,
      channelId: "dm",
      threadId: undefined,
      channelName: "dm-name",
    });
    await assert.rejects(service.getChannelLocation("missing"), /cannot contain messages/);
    await assert.rejects(service.getChannelLocation("voice"), /cannot contain messages/);
    assert.deepEqual(fetched, ["channel", "thread", "dm", "missing", "voice"]);
  } finally {
    await service.stop();
  }
});

test("opens and caches direct message channels per user", async () => {
  const fakeClient = new FakeDiscordClient();
  const opened: string[] = [];
  fakeClient.users.createDM = async (userId) => {
    opened.push(userId);
    return { id: `dm-${userId}`, send: async () => undefined };
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });
  try {
    assert.equal(await service.getOrCreateDirectMessageChannel("user-1"), "dm-user-1");
    assert.equal(await service.getOrCreateDirectMessageChannel("user-1"), "dm-user-1");
    assert.equal(await service.getOrCreateDirectMessageChannel("user-2"), "dm-user-2");
    assert.deepEqual(opened, ["user-1", "user-2"]);
  } finally {
    await service.stop();
  }
});

test("returns undefined when a direct message channel cannot be opened", async () => {
  const fakeClient = new FakeDiscordClient();
  let attempts = 0;
  fakeClient.users.createDM = async () => {
    attempts += 1;
    throw new Error("Cannot open DM");
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });
  try {
    assert.equal(await service.getOrCreateDirectMessageChannel("user-1"), undefined);
    assert.equal(await service.getOrCreateDirectMessageChannel("user-1"), undefined);
    assert.equal(attempts, 2);
  } finally {
    await service.stop();
  }
});

test("lists cached guild names", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.guilds.cache.set("guild-123", { name: "テストサーバー" });
  fakeClient.guilds.cache.set("guild-456", {});
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });
  try {
    assert.deepEqual([...service.listGuildNames()], [["guild-123", "テストサーバー"]]);
  } finally {
    await service.stop();
  }
});
