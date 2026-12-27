import assert from "node:assert/strict";
import test from "node:test";

import {
  Events,
  GatewayIntentBits,
  IntentsBitField,
  Partials,
  type ClientOptions,
} from "discord.js";

import { isRecord } from "@shared/kernel/type-guards";

import {
  FakeDiscordClient,
  attachmentName,
  createProfileUser,
  createSecretRequest,
  createSecretRequestDraft,
  createSecretRequestLifecycle,
  createBotUser,
} from "./discord-js-service-test-helpers";
import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import { DiscordJsService } from "./discord-js-service";

test("returns sent message IDs from sendMessage", async () => {
  const fakeClient = new FakeDiscordClient();
  let counter = 0;
  fakeClient.channels.fetch = async () => ({
    isTextBased: () => true,
    send: async () => ({ id: `sent-${++counter}` }),
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  try {
    const ids = await service.sendMessage("channel-123", `${"a".repeat(2_000)}b`);
    assert.deepEqual(ids, ["sent-1", "sent-2"]);
  } finally {
    await service.stop();
  }
});

test("sends an image attachment with an optional caption and returns its message ID", async () => {
  const fakeClient = new FakeDiscordClient();
  const payloads: unknown[] = [];
  let counter = 0;
  fakeClient.channels.fetch = async () => ({
    isTextBased: () => true,
    send: async (payload) => {
      payloads.push(payload);
      return { id: `image-${++counter}` };
    },
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  try {
    const withCaption = await service.sendImage(
      "channel-123",
      Uint8Array.from([1, 2, 3]),
      "photo.png",
      "caption text",
    );
    const withoutCaption = await service.sendImage(
      "channel-123",
      Uint8Array.from([4]),
      "icon.webp",
    );

    assert.deepEqual(withCaption, ["image-1"]);
    assert.deepEqual(withoutCaption, ["image-2"]);
    const [withCaptionPayload, withoutCaptionPayload] = payloads;
    assert.equal(
      isRecord(withCaptionPayload) ? withCaptionPayload.content : undefined,
      "caption text",
    );
    assert.equal(attachmentName(withCaptionPayload), "photo.png");
    assert.equal(
      isRecord(withoutCaptionPayload) ? withoutCaptionPayload.content : undefined,
      undefined,
    );
    assert.equal(attachmentName(withoutCaptionPayload), "icon.webp");
  } finally {
    await service.stop();
  }
});

test("forwards reactions on bot messages after resolving partials and filters unauthorized reactions", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      {
        default: "deny",
        directMessages: "allow",
      },
      "owner-1",
      {
        getGuildRule: (guildId) =>
          guildId === "guild-123"
            ? {
                access: "allow",
                channels: { "channel-denied": { access: "deny" } },
              }
            : undefined,
      },
    ),
    createClient: () => fakeClient,
  });

  const received: DiscordReactionEvent[] = [];

  try {
    await service.start(
      async () => undefined,
      async (reaction) => {
        received.push(reaction);
      },
    );

    fakeClient.emit(
      Events.MessageReactionAdd,
      {
        partial: true,
        async fetch() {
          return {
            partial: false,
            emoji: { name: "👎", identifier: "👎" },
            message: {
              partial: true,
              async fetch() {
                return {
                  partial: false,
                  id: "bot-msg-1",
                  channelId: "channel-allowed",
                  guildId: "guild-123",
                  content: "間違った返信",
                  author: { id: "bot-123" },
                  channel: { isThread: () => false, name: "general" },
                };
              },
            },
          };
        },
      },
      {
        partial: true,
        async fetch() {
          return { id: "user-1", bot: false };
        },
      },
    );

    fakeClient.emit(
      Events.MessageReactionAdd,
      {
        partial: false,
        emoji: { name: "👎", identifier: "👎" },
        message: {
          partial: false,
          id: "human-msg-1",
          channelId: "channel-allowed",
          guildId: "guild-123",
          content: null,
          author: { id: "user-2" },
          channel: { isThread: () => false },
        },
      },
      { partial: false, id: "user-1", bot: false },
    );

    fakeClient.emit(
      Events.MessageReactionAdd,
      {
        partial: false,
        emoji: { name: "👎", identifier: "👎" },
        message: {
          partial: false,
          id: "bot-msg-2",
          channelId: "channel-denied",
          guildId: "guild-123",
          content: null,
          author: { id: "bot-123" },
          channel: { isThread: () => false },
        },
      },
      { partial: false, id: "user-1", bot: false },
    );

    fakeClient.emit(
      Events.MessageReactionAdd,
      {
        partial: false,
        emoji: { name: "👎", identifier: "👎" },
        message: {
          partial: false,
          id: "bot-msg-3",
          channelId: "channel-allowed",
          guildId: "guild-123",
          content: null,
          author: { id: "bot-123" },
          channel: { isThread: () => false },
        },
      },
      { partial: false, id: "other-bot", bot: true },
    );

    await service.flush();

    assert.equal(received.length, 1);
    assert.deepEqual(
      {
        emoji: received[0]?.emoji,
        messageId: received[0]?.messageId,
        channelId: received[0]?.channelId,
        guildId: received[0]?.guildId,
        channelName: received[0]?.channelName,
        messageContent: received[0]?.messageContent,
        userId: received[0]?.userId,
      },
      {
        emoji: "👎",
        messageId: "bot-msg-1",
        channelId: "channel-allowed",
        guildId: "guild-123",
        channelName: "general",
        messageContent: "間違った返信",
        userId: "user-1",
      },
    );
  } finally {
    await service.stop();
  }
});

test("enables reaction intents, partials, and MessageReactionAdd listener only when opted in", async () => {
  const defaultClient = new FakeDiscordClient();
  const optInClient = new FakeDiscordClient();
  let defaultOptions: ClientOptions | undefined;
  let optInOptions: ClientOptions | undefined;

  const defaultService = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: (options) => {
      defaultOptions = options;
      return defaultClient;
    },
  });
  const optInService = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    enableReactions: true,
    createClient: (options) => {
      optInOptions = options;
      return optInClient;
    },
  });

  try {
    assert.ok(defaultOptions);
    assert.ok(optInOptions);
    const defaultIntents = new IntentsBitField(defaultOptions.intents);
    const optInIntents = new IntentsBitField(optInOptions.intents);

    assert.equal(defaultIntents.has(GatewayIntentBits.GuildMessageReactions), false);
    assert.equal(defaultIntents.has(GatewayIntentBits.DirectMessageReactions), false);
    assert.equal(defaultOptions.partials?.includes(Partials.Reaction), false);
    assert.equal(defaultOptions.partials?.includes(Partials.Message), false);
    assert.equal(defaultOptions.partials?.includes(Partials.User), false);

    assert.equal(optInIntents.has(GatewayIntentBits.GuildMessageReactions), true);
    assert.equal(optInIntents.has(GatewayIntentBits.DirectMessageReactions), true);
    assert.equal(optInOptions.partials?.includes(Partials.Reaction), true);
    assert.equal(optInOptions.partials?.includes(Partials.Message), true);
    assert.equal(optInOptions.partials?.includes(Partials.User), true);

    await defaultService.start(async () => undefined);
    assert.equal(defaultClient.listenerCount(Events.MessageReactionAdd), 0);

    await optInService.start(
      async () => undefined,
      async () => undefined,
    );
    assert.equal(optInClient.listenerCount(Events.MessageReactionAdd), 1);
  } finally {
    await defaultService.stop();
    await optInService.stop();
  }
});

test("reads a user profile with the current server's member fields", async () => {
  const userId = "123456789012345678";
  const guildId = "987654321098765432";
  const fakeClient = new FakeDiscordClient();
  let userFetchOptions: unknown;

  fakeClient.users.fetch = async (id: string, options?: { readonly force?: boolean }) => {
    userFetchOptions = options;
    return createProfileUser({
      id,
      username: "alice",
      globalName: "Alice Global",
      displayName: "Alice",
      createdAt: new Date("2020-01-01T00:00:00.000Z"),
      avatarURL: () => "https://cdn.discordapp.com/avatars/123/avatar.png",
      bannerURL: () => "https://cdn.discordapp.com/banners/123/banner.png",
      hexAccentColor: "#abcdef",
      flags: { toArray: () => ["Staff"] },
    });
  };
  fakeClient.guilds.fetch = async (id) => ({
    id,
    name: "テストサーバー",
    members: {
      async fetch(memberId) {
        assert.equal(memberId, userId);
        return {
          nickname: "A",
          displayName: "A",
          joinedAt: new Date("2021-02-03T04:05:06.000Z"),
          premiumSince: new Date("2022-03-04T05:06:07.000Z"),
          roles: {
            cache: new Map([
              [guildId, { id: guildId, name: "@everyone", position: 0 }],
              ["role-admin", { id: "role-admin", name: "Admin", position: 10 }],
            ]),
          },
        };
      },
    },
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  const profile = await service.readUserProfile(userId, guildId);

  assert.deepEqual(userFetchOptions, { force: true });
  assert.deepEqual(profile, {
    id: userId,
    username: "alice",
    displayName: "A",
    globalName: "Alice Global",
    bot: false,
    accountCreatedAt: "2020-01-01T00:00:00.000Z",
    avatarUrl: "https://cdn.discordapp.com/avatars/123/avatar.png",
    bannerUrl: "https://cdn.discordapp.com/banners/123/banner.png",
    accentColor: "#abcdef",
    flags: ["Staff"],
    guild: {
      id: guildId,
      name: "テストサーバー",
      nickname: "A",
      joinedAt: "2021-02-03T04:05:06.000Z",
      boostingSince: "2022-03-04T05:06:07.000Z",
      roles: [{ id: "role-admin", name: "Admin" }],
    },
  });
});

test("requestSecret はリンク済みユーザーにDMを送り、そのメッセージを記録する", async () => {
  const fakeClient = new FakeDiscordClient();
  const sent: unknown[] = [];
  fakeClient.users.fetch = async (id) => ({
    ...createProfileUser({ id }),
    send: async (payload: unknown) => {
      sent.push(payload);
      return { id: "dm-message-1", channelId: "dm-channel-1" };
    },
  });
  const attached: { requestId: string; dmChannelId: string; dmMessageId: string }[] = [];
  const secrets = createSecretRequestLifecycle({
    async createPending() {
      return { kind: "requested", request: createSecretRequest() };
    },
    async attachMessage(requestId, dmChannelId, dmMessageId) {
      attached.push({ requestId, dmChannelId, dmMessageId });
    },
  });
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
    secrets,
  });

  const outcome = await service.requestSecret(createSecretRequestDraft());

  assert.equal(outcome.kind, "requested");
  assert.equal(sent.length, 1);
  assert.deepEqual(attached, [
    { requestId: "request-1", dmChannelId: "dm-channel-1", dmMessageId: "dm-message-1" },
  ]);
});

test("requestSecret はシークレット機能が無い場合に unavailable を返す", async () => {
  const fakeClient = new FakeDiscordClient();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    createClient: () => fakeClient,
  });

  assert.deepEqual(await service.requestSecret(createSecretRequestDraft()), {
    kind: "unavailable",
  });
});
