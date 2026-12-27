import assert from "node:assert/strict";
import test from "node:test";

import { Events, MessageFlags, type InteractionReplyOptions } from "discord.js";

import {
  FakeDiscordClient,
  createProfileUser,
  createLinkRequestStore,
  createBotUser,
  createMessage,
  extractFirstTextContent,
  readReplyFlags,
  createChatInputInteraction,
} from "./discord-js-service-test-helpers";
import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordMessage } from "@shared/kernel/discord-message";
import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { PendingDiscordAccessRequest } from "@modules/channel-access/ports/discord-access-request-store";
import { DiscordJsService } from "./discord-js-service";

test("handles status slash subcommands for members with Manage Server", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const operatingState = new DiscordOperatingState();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    operatingState: operatingState,
    createClient: () => fakeClient,
  });
  const replies: Array<{ content: string | undefined; flags: number | undefined }> = [];
  let subcommand = "idle";
  const interaction = createChatInputInteraction({
    commandName: "status",
    getSubcommand: () => subcommand,
    reply: async (response) => {
      replies.push({
        content: extractFirstTextContent(response),
        flags: readReplyFlags(response),
      });
    },
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.equal(operatingState.mode, "paused");

    subcommand = "online";
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.equal(operatingState.mode, "active");
    assert.deepEqual(replies, [
      { content: "Botを一時停止しました。", flags: 32768 },
      { content: "Botを再開しました。", flags: 32768 },
    ]);
  } finally {
    await service.stop();
  }
});

test("lists explicitly allowed channels and threads via /access list even in a denied channel", async () => {
  const fakeClient = new FakeDiscordClient();
  const accessRuleStore = {
    async load() {},
    async setAccess() {},
    async clearAccess() {},
    getGuildRule(guildId: string) {
      return guildId === "guild-123"
        ? {
            access: "deny" as const,
            channels: {
              "channel-allow": {
                access: "allow" as const,
                threads: {
                  "thread-allow": {},
                  "thread-deny": { access: "deny" as const },
                },
              },
              "channel-owner": { access: "allow" as const },
              "channel-deny": { access: "deny" as const },
            },
          }
        : undefined;
    },
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "allow" },
      "owner-user",
      accessRuleStore,
      (target) =>
        target.guildId === "guild-123" && target.channelId === "channel-owner"
          ? "owner-user"
          : undefined,
    ),
    accessRuleStore: accessRuleStore,
    createClient: () => fakeClient,
  });
  let content: string | undefined;
  let flags: number | undefined;
  const interaction = createChatInputInteraction({
    commandName: "access",
    getSubcommand: () => "list",
    channelId: "channel-deny",
    reply: async (response) => {
      content = extractFirstTextContent(response);
      flags = readReplyFlags(response);
    },
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.equal(
      content,
      [
        "### 許可されたチャンネルとスレッド",
        "ギルド全体: denied",
        "・<#channel-allow> (allowed)",
        "　└ <#thread-allow> (allowed)",
        "・<#channel-owner> (owner)",
      ].join("\n"),
    );
    assert.equal(flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);
  } finally {
    await service.stop();
  }
});

test("registers a channel through /access link even when the channel is denied", async () => {
  const fakeClient = new FakeDiscordClient();
  const ownerMessages: InteractionReplyOptions[] = [];
  fakeClient.users.fetch = async () => ({
    ...createProfileUser(),
    send: async (payload) => {
      ownerMessages.push(payload);
      return { id: "owner-message-1" };
    },
  });
  const channelMessages: unknown[] = [];
  fakeClient.channels.fetch = async (id) => ({
    id,
    isTextBased: () => true,
    isThread: () => false,
    send: async (payload: unknown) => {
      channelMessages.push(payload);
      return { id: "pending-message-1" };
    },
  });

  const accessUpdates: Array<{ target: unknown; access: string }> = [];
  const links = new Map<string, { userId: string }>();
  const accessRuleStore = {
    async load() {},
    async setAccess(target: unknown, access: string) {
      accessUpdates.push({ target, access });
    },
    async clearAccess() {},
    getGuildRule: () => undefined,
  };
  const requests = new Map<string, PendingDiscordAccessRequest>();
  const accessRequestStore = {
    async load() {},
    list: () => [...requests.values()],
    async save(request: PendingDiscordAccessRequest) {
      requests.set(request.requestId, request);
    },
    async remove(requestId: string) {
      requests.delete(requestId);
    },
  };
  const channelLinkStore = {
    async load() {},
    getLink: (target: { channelId: string; threadId?: string }) =>
      links.get(`${target.channelId}:${target.threadId ?? ""}`)
        ? {
            guildId: "guild-123",
            channelId: target.channelId,
            ...(target.threadId ? { threadId: target.threadId } : {}),
            userId: links.get(`${target.channelId}:${target.threadId ?? ""}`)?.userId ?? "",
            linkedAt: "2026-01-01T00:00:00.000Z",
          }
        : undefined,
    async saveLink(link: { channelId: string; threadId?: string; userId: string }) {
      links.set(`${link.channelId}:${link.threadId ?? ""}`, { userId: link.userId });
    },
    async removeLink(target: { channelId: string; threadId?: string }) {
      links.delete(`${target.channelId}:${target.threadId ?? ""}`);
    },
    listLinks: () => {
      const result: Array<{
        guildId: string;
        channelId: string;
        threadId?: string;
        userId: string;
        linkedAt: string;
      }> = [];
      for (const [key, value] of links) {
        const [channelId = "", threadId = ""] = key.split(":");
        result.push({
          guildId: "guild-123",
          channelId,
          ...(threadId ? { threadId } : {}),
          userId: value.userId,
          linkedAt: "2026-01-01T00:00:00.000Z",
        });
      }
      return result;
    },
    listAllLinks: () => [],
  };
  const linkRequestStore = createLinkRequestStore();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "deny", directMessages: "allow" }),
    accessRuleStore: accessRuleStore,
    ownerUserId: "owner-123",
    accessRequestStore: accessRequestStore,
    createClient: () => fakeClient,
    channelLinkStore,
    channelLinkRequestStore: linkRequestStore,
  });

  let deferred: { ephemeral: boolean } | undefined;
  let deleted = false;
  const interaction = createChatInputInteraction({
    commandName: "access",
    getSubcommand: () => "link",
    channelId: "channel-denied",
    deferReply: async (options) => {
      deferred = options;
    },
    deleteReply: async () => {
      deleted = true;
    },
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.deepEqual(deferred, { ephemeral: true });
    assert.equal(deleted, true);
    assert.equal(ownerMessages.length, 1);
    assert.match(extractFirstTextContent(ownerMessages[0]) ?? "", /チャンネルの登録リクエスト/u);
    assert.equal(channelMessages.length, 1);
    assert.equal(accessUpdates.length, 0);
    assert.equal(linkRequestStore.requests.size, 1);
  } finally {
    await service.stop();
  }
});

test("removes a channel link and resets access through /access unlink for the bot owner", async () => {
  const fakeClient = new FakeDiscordClient();
  const accessUpdates: Array<{ target: unknown; access: string }> = [];
  const accessRuleStore = {
    async load() {},
    async setAccess(target: unknown, access: string) {
      accessUpdates.push({ target, access });
    },
    async clearAccess(target: unknown) {
      accessUpdates.push({ target, access: "clear" });
    },
    getGuildRule: () => undefined,
  };
  const requests = new Map<string, PendingDiscordAccessRequest>();
  const accessRequestStore = {
    async load() {},
    list: () => [...requests.values()],
    async save(request: PendingDiscordAccessRequest) {
      requests.set(request.requestId, request);
    },
    async remove(requestId: string) {
      requests.delete(requestId);
    },
  };
  let link: { userId: string; linkedAt: string } | undefined = {
    userId: "member-123",
    linkedAt: "2026-01-01T00:00:00.000Z",
  };
  const channelLinkStore = {
    async load() {},
    getLink: (target: { channelId: string; threadId?: string }) =>
      link
        ? {
            guildId: "guild-123",
            channelId: target.channelId,
            ...(target.threadId ? { threadId: target.threadId } : {}),
            ...link,
          }
        : undefined,
    async saveLink() {},
    async removeLink() {
      link = undefined;
    },
    listLinks: () =>
      link
        ? [
            {
              guildId: "guild-123",
              channelId: "channel-denied",
              userId: link.userId,
              linkedAt: link.linkedAt,
            },
          ]
        : [],
    listAllLinks: () => [],
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "deny", directMessages: "allow" }),
    accessRuleStore: accessRuleStore,
    ownerUserId: "user-123",
    accessRequestStore: accessRequestStore,
    createClient: () => fakeClient,
    channelLinkStore,
    channelLinkRequestStore: createLinkRequestStore(),
  });

  let replyContent: string | undefined;
  const interaction = createChatInputInteraction({
    commandName: "access",
    getSubcommand: () => "unlink",
    channelId: "channel-denied",
    reply: async (response) => {
      replyContent = extractFirstTextContent(response);
    },
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.match(replyContent ?? "", /リンクを解除し、アクセスルールをリセットしました/u);
    assert.equal(link, undefined);
    assert.deepEqual(accessUpdates, [
      { target: { guildId: "guild-123", channelId: "channel-denied" }, access: "clear" },
    ]);
  } finally {
    await service.stop();
  }
});

test("links the bot itself through /access link for the bot owner", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const accessUpdates: Array<{ target: unknown; access: string }> = [];
  const accessRuleStore = {
    async load() {},
    async setAccess(target: unknown, access: string) {
      accessUpdates.push({ target, access });
    },
    async clearAccess() {},
    getGuildRule: () => undefined,
  };
  let link: { userId: string; linkedAt: string } | undefined;
  const channelLinkStore = {
    async load() {},
    getLink: (target: { channelId: string; threadId?: string }) =>
      link
        ? {
            guildId: "guild-123",
            channelId: target.channelId,
            ...(target.threadId ? { threadId: target.threadId } : {}),
            ...link,
          }
        : undefined,
    async saveLink(saved: { userId: string; linkedAt: string }) {
      link = { userId: saved.userId, linkedAt: saved.linkedAt };
    },
    async removeLink() {
      link = undefined;
    },
    listLinks: () => [],
    listAllLinks: () => [],
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "allow" },
      "user-123",
      undefined,
      undefined,
      () => "bot-123",
    ),
    accessRuleStore: accessRuleStore,
    ownerUserId: "user-123",
    createClient: () => fakeClient,
    channelLinkStore,
    channelLinkRequestStore: createLinkRequestStore(),
  });

  let replyContent: string | undefined;
  const interaction = createChatInputInteraction({
    commandName: "access",
    getSubcommand: () => "link",
    channelId: "channel-denied",
    getUser: (name) => (name === "user" ? { id: "bot-123", bot: true } : null),
    reply: async (response) => {
      replyContent = extractFirstTextContent(response);
    },
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.equal(link?.userId, "bot-123");
    assert.deepEqual(accessUpdates, [
      { target: { guildId: "guild-123", channelId: "channel-denied" }, access: "allow" },
    ]);
    assert.match(replyContent ?? "", /<@bot-123> のチャンネルとして登録しました/u);
  } finally {
    await service.stop();
  }
});

test("handles /access status, allow, deny, and reset for owner and non-owner", async () => {
  const fakeClient = new FakeDiscordClient();
  const ownerMessages: InteractionReplyOptions[] = [];
  fakeClient.users.fetch = async () => ({
    ...createProfileUser(),
    send: async (payload) => {
      ownerMessages.push(payload);
      return { id: "owner-message-1" };
    },
  });
  const channelMessages: unknown[] = [];
  fakeClient.channels.fetch = async (id) => ({
    id,
    isTextBased: () => true,
    isThread: () => false,
    send: async (payload: unknown) => {
      channelMessages.push(payload);
      return { id: "pending-message-1" };
    },
  });

  const accessUpdates: Array<{ target: unknown; access: string }> = [];
  let channelRule: { access?: "allow" | "deny" } | undefined;
  const accessRuleStore = {
    async load() {},
    async setAccess(target: unknown, access: "allow" | "deny") {
      accessUpdates.push({ target, access });
      channelRule = { access };
    },
    async clearAccess(target: unknown) {
      accessUpdates.push({ target, access: "clear" });
      channelRule = undefined;
    },
    getGuildRule: (guildId: string) =>
      guildId === "guild-123" && channelRule
        ? { channels: { "channel-target": channelRule } }
        : undefined,
  };
  const requests = new Map<string, PendingDiscordAccessRequest>();
  const accessRequestStore = {
    async load() {},
    list: () => [...requests.values()],
    async save(request: PendingDiscordAccessRequest) {
      requests.set(request.requestId, request);
    },
    async remove(requestId: string) {
      requests.delete(requestId);
    },
  };
  let link: { userId: string; linkedAt: string } | undefined = {
    userId: "member-123",
    linkedAt: "2026-01-01T00:00:00.000Z",
  };
  const channelLinkStore = {
    async load() {},
    getLink: (target: { channelId: string; threadId?: string }) =>
      link
        ? {
            guildId: "guild-123",
            channelId: target.channelId,
            ...(target.threadId ? { threadId: target.threadId } : {}),
            ...link,
          }
        : undefined,
    async saveLink() {},
    async removeLink() {
      link = undefined;
    },
    listLinks: () => [],
    listAllLinks: () => [],
  };

  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      { default: "deny", directMessages: "allow" },
      "owner-123",
      accessRuleStore,
      (target) => channelLinkStore.getLink(target)?.userId,
    ),
    accessRuleStore: accessRuleStore,
    ownerUserId: "owner-123",
    accessRequestStore: accessRequestStore,
    createClient: () => fakeClient,
    channelLinkStore,
    channelLinkRequestStore: createLinkRequestStore(),
  });

  const replies: Array<{ content?: string; flags?: number }> = [];
  const reply = async (response: InteractionReplyOptions) => {
    replies.push({
      content: extractFirstTextContent(response),
      flags: readReplyFlags(response),
    });
  };

  try {
    await service.start(async () => undefined);

    fakeClient.emit(
      Events.InteractionCreate,
      createChatInputInteraction({
        commandName: "access",
        getSubcommand: () => "deny",
        channelId: "channel-target",
        userId: "member-123",
        reply,
      }),
    );
    await service.flush();
    assert.match(replies.at(-1)?.content ?? "", /オーナーだけ/u);
    assert.equal(replies.at(-1)?.flags, MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral);

    fakeClient.emit(
      Events.InteractionCreate,
      createChatInputInteraction({
        commandName: "access",
        getSubcommand: () => "deny",
        channelId: "channel-target",
        userId: "owner-123",
        reply,
      }),
    );
    await service.flush();
    assert.equal(link, undefined);
    assert.match(replies.at(-1)?.content ?? "", /拒否し、<@member-123> のリンクを解除しました/u);

    let deferred = false;
    let deleted = false;
    fakeClient.emit(
      Events.InteractionCreate,
      createChatInputInteraction({
        commandName: "access",
        getSubcommand: () => "allow",
        channelId: "channel-target",
        userId: "member-123",
        deferReply: async () => {
          deferred = true;
        },
        deleteReply: async () => {
          deleted = true;
        },
        reply,
      }),
    );
    await service.flush();
    assert.equal(deferred, true);
    assert.equal(deleted, true);
    assert.equal(ownerMessages.length, 1);
    assert.equal(channelMessages.length, 1);
    assert.equal(requests.size, 1);

    fakeClient.emit(
      Events.InteractionCreate,
      createChatInputInteraction({
        commandName: "access",
        getSubcommand: () => "allow",
        channelId: "channel-target",
        userId: "owner-123",
        reply,
      }),
    );
    await service.flush();
    assert.equal(requests.size, 0);
    assert.match(replies.at(-1)?.content ?? "", /アクセスを許可しました/u);

    fakeClient.emit(
      Events.InteractionCreate,
      createChatInputInteraction({
        commandName: "access",
        getSubcommand: () => "status",
        channelId: "channel-target",
        userId: "member-123",
        reply,
      }),
    );
    await service.flush();
    assert.match(replies.at(-1)?.content ?? "", /実効アクセス: allowed/u);
    assert.match(replies.at(-1)?.content ?? "", /設定元: このチャンネルの個別ルール/u);

    fakeClient.emit(
      Events.InteractionCreate,
      createChatInputInteraction({
        commandName: "access",
        getSubcommand: () => "reset",
        channelId: "channel-target",
        userId: "owner-123",
        reply,
      }),
    );
    await service.flush();
    assert.match(replies.at(-1)?.content ?? "", /個別アクセスルールをリセットしました/u);
    assert.deepEqual(
      accessUpdates.map((u) => u.access),
      ["clear", "deny", "allow", "clear"],
    );
  } finally {
    await service.stop();
  }
});

test("owner channels forward the owner and bystanders but never bots", async () => {
  const fakeClient = new FakeDiscordClient();
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy(
      { default: "owner", directMessages: "owner" },
      "user-123",
    ),
    createClient: () => fakeClient,
  });
  const received: DiscordMessage[] = [];
  try {
    await service.start(async (message) => {
      received.push(message);
    });
    fakeClient.emit(Events.MessageCreate, createMessage({ author: { id: "other-user" } }));
    fakeClient.emit(Events.MessageCreate, createMessage({ author: { id: "user-123", bot: true } }));
    fakeClient.emit(Events.MessageCreate, createMessage());
    await service.flush();

    assert.equal(received.length, 2);
    assert.equal(received[0]?.author.id, "other-user");
    assert.equal(received[1]?.author.id, "user-123");
    assert.equal(received[1]?.author.bot, false);
  } finally {
    await service.stop();
  }
});
