import assert from "node:assert/strict";
import test from "node:test";

import { Events } from "discord.js";

import {
  FakeDiscordClient,
  createProfileUser,
  createLinkRequestStore,
  createBotUser,
  createMessage,
  extractFirstTextContent,
  createChatInputInteraction,
  createModalSubmitInteraction,
  readRuleModal,
} from "./discord-js-service-test-helpers";
import { createDiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordMessage } from "@shared/kernel/discord-message";
import type { PendingDiscordAccessRequest } from "@modules/channel-access/ports/discord-access-request-store";
import type { PendingDiscordChannelLinkRequest } from "@modules/channel-access/domain/discord-channel-link-request";
import { DiscordJsService } from "./discord-js-service";

test("opens the rule modal with the channel's own rule and a fresh custom id", async () => {
  const fakeClient = new FakeDiscordClient();
  const rules = new Map([
    ["channel-a", "チャンネルAのルール"],
    ["channel-b", "チャンネルBのルール"],
  ]);
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    channelRuleStore: {
      async get(_guildId, channelId) {
        return rules.get(channelId);
      },
      async set() {},
    },
    createClient: () => fakeClient,
  });
  const modals: Array<{ customId: string; inputCustomId?: string; inputValue?: string }> = [];
  const interactionFor = (channelId: string, interactionId: string) =>
    createChatInputInteraction({
      id: interactionId,
      commandName: "rule",
      channelId,
      showModal: async (modal) => {
        modals.push(readRuleModal(modal));
      },
    });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interactionFor("channel-a", "interaction-a"));
    fakeClient.emit(Events.InteractionCreate, interactionFor("channel-b", "interaction-b"));
    await service.flush();

    assert.deepEqual(
      modals.map((modal) => modal.inputValue),
      ["チャンネルAのルール", "チャンネルBのルール"],
    );
    assert.notEqual(modals[0]?.customId, modals[1]?.customId);
    assert.notEqual(modals[0]?.inputCustomId, modals[1]?.inputCustomId);
  } finally {
    await service.stop();
  }
});

test("saves a submitted rule under the interaction's channel", async () => {
  const fakeClient = new FakeDiscordClient();
  const saved: Array<{ guildId: string; channelId: string; rule: string }> = [];
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "allow", directMessages: "allow" }),
    channelRuleStore: {
      async get() {
        return undefined;
      },
      async set(guildId, channelId, rule) {
        saved.push({ guildId, channelId, rule });
      },
    },
    createClient: () => fakeClient,
  });
  const replies: Array<string | undefined> = [];
  const interaction = createModalSubmitInteraction({
    id: "interaction-c",
    customId: "channel-rule-edit:1234567890",
    channelId: "channel-b",
    getTextInputValue: (customId) => {
      assert.equal(customId, "channel-rule:1234567890");
      return "  新しいルール  ";
    },
    reply: async (response) => {
      replies.push(extractFirstTextContent(response));
    },
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.InteractionCreate, interaction);
    await service.flush();

    assert.deepEqual(saved, [
      { guildId: "guild-123", channelId: "channel-b", rule: "  新しいルール  " },
    ]);
    assert.deepEqual(replies, ["このチャンネル／スレッドのルールを保存しました。"]);
  } finally {
    await service.stop();
  }
});

test("asks the owner when mentioned in a channel that is not allowed and shows a pending notice", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const pendingMessages: unknown[] = [];
  const ownerMessages: unknown[] = [];
  fakeClient.channels.fetch = async () => ({
    isTextBased: () => false,
    send: async (payload: unknown) => {
      pendingMessages.push(payload);
      return { id: "pending-message" };
    },
    messages: {
      fetch: async () => Object.assign(createMessage(), { edit: async () => undefined }),
    },
  });
  fakeClient.users.fetch = async () => ({
    ...createProfileUser(),
    send: async (payload: unknown) => {
      ownerMessages.push(payload);
      return { id: "owner-message" };
    },
  });
  fakeClient.guilds.cache.set("guild-123", { name: "テストサーバー" });

  const accessRuleStore = {
    async load() {},
    async setAccess() {},
    async clearAccess() {},
    getGuildRule: () => undefined,
  };
  const accessRequestStore = {
    async load() {},
    list: () => [],
    async save() {},
    async remove() {},
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "deny", directMessages: "allow" }),
    accessRuleStore: accessRuleStore,
    ownerUserId: "owner-123",
    accessRequestStore: accessRequestStore,
    createClient: () => fakeClient,
  });

  const received: DiscordMessage[] = [];

  try {
    await service.start(async (message) => {
      received.push(message);
    });
    fakeClient.emit(
      Events.MessageCreate,
      createMessage({ content: "<@bot-123> こんにちは", mentionedUserIds: ["bot-123"] }),
    );
    await service.flush();

    assert.equal(received.length, 0);
    assert.equal(pendingMessages.length, 1);
    assert.equal(ownerMessages.length, 1);
  } finally {
    await service.stop();
  }
});

test("reconciles stored approval requests at startup", async () => {
  const fakeClient = new FakeDiscordClient();
  const ownerMessages: unknown[] = [];
  fakeClient.users.fetch = async () => ({
    ...createProfileUser(),
    send: async (payload) => {
      ownerMessages.push(payload);
      return { id: `owner-message-${ownerMessages.length}` };
    },
  });
  fakeClient.channels.fetch = async (id) => ({
    id,
    isTextBased: () => true,
    isThread: () => false,
    send: async () => ({ id: "pending-message-1" }),
    messages: {
      fetch: async () => Object.assign(createMessage(), { edit: async () => undefined }),
    },
  });

  const accessRuleStore = {
    async load() {},
    async setAccess() {},
    async clearAccess() {},
    getGuildRule: () => undefined,
  };
  const accessRequest: PendingDiscordAccessRequest = {
    requestId: "access-request",
    guildId: "100",
    channelId: "200",
    pendingChannelId: "200",
    requesterUserId: "300",
    pendingMessageId: "400",
    expiresAt: "2999-01-01T00:00:00.000Z",
  };
  const requests = new Map<string, PendingDiscordAccessRequest>([
    [accessRequest.requestId, accessRequest],
  ]);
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
  const linkRequestStore = createLinkRequestStore();
  const linkRequest: PendingDiscordChannelLinkRequest = {
    requestId: "link-request",
    guildId: "100",
    channelId: "200",
    pendingChannelId: "200",
    requesterUserId: "300",
    pendingMessageId: "400",
    expiresAt: "2999-01-01T00:00:00.000Z",
  };
  linkRequestStore.requests.set(linkRequest.requestId, linkRequest);
  const channelLinkStore = {
    async load() {},
    getLink: () => undefined,
    async saveLink() {},
    async removeLink() {},
    listLinks: () => [],
    listAllLinks: () => [],
  };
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

  await service.reconcileApprovals();

  assert.equal(ownerMessages.length, 2);
  assert.equal(requests.get(accessRequest.requestId)?.ownerMessageId, "owner-message-1");
  assert.equal(
    linkRequestStore.requests.get(linkRequest.requestId)?.ownerMessageId,
    "owner-message-2",
  );
});

test("does not ask the owner when a denied channel message does not mention the bot", async () => {
  const fakeClient = new FakeDiscordClient();
  fakeClient.user = createBotUser();
  const pendingMessages: unknown[] = [];
  fakeClient.channels.fetch = async () => ({
    isTextBased: () => false,
    send: async (payload: unknown) => {
      pendingMessages.push(payload);
      return { id: "pending-message" };
    },
  });

  const accessRuleStore = {
    async load() {},
    async setAccess() {},
    async clearAccess() {},
    getGuildRule: () => undefined,
  };
  const accessRequestStore = {
    async load() {},
    list: () => [],
    async save() {},
    async remove() {},
  };
  const service = new DiscordJsService({
    token: "token",
    accessPolicy: createDiscordAccessPolicy({ default: "deny", directMessages: "allow" }),
    accessRuleStore: accessRuleStore,
    ownerUserId: "owner-123",
    accessRequestStore: accessRequestStore,
    createClient: () => fakeClient,
  });

  try {
    await service.start(async () => undefined);
    fakeClient.emit(Events.MessageCreate, createMessage({ content: "こんにちは" }));
    await service.flush();

    assert.equal(pendingMessages.length, 0);
  } finally {
    await service.stop();
  }
});
