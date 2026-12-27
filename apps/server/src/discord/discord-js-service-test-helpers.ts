import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { type InteractionReplyOptions, type ModalBuilder } from "discord.js";

import { isRecord } from "@shared/kernel/type-guards";

import type { SecretRequestLifecycle } from "@modules/secrets/ports/secret-request-service";
import type { SecretRequest, SecretRequestDraft } from "@modules/secrets/domain/secret-request";
import type { PendingDiscordChannelLinkRequest } from "@modules/channel-access/domain/discord-channel-link-request";
import type {
  DiscordChatInputInteraction,
  DiscordModalSubmitInteraction,
} from "./discord-js-interaction-handler";
import type { DiscordAdapterAttachment } from "./discord-js-message-adapter";
import {
  type DiscordServiceChannel,
  type DiscordServiceClient,
  type DiscordServiceMessage,
  type DiscordServiceMessagePageOptions,
  type DiscordServiceSendableUser,
} from "./discord-js-service";
import type { DiscordServiceProfileGuild } from "./discord-js-user-profile";

export interface FakeDiscordChannel extends DiscordServiceChannel {
  send?(payload: unknown): Promise<unknown>;
}

export function attachmentName(payload: unknown): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.files)) return undefined;
  const file: unknown = payload.files[0];
  return isRecord(file) ? file.name : undefined;
}

export function createProfileUser(
  overrides: Partial<DiscordServiceSendableUser> = {},
): DiscordServiceSendableUser {
  return {
    id: "user-123",
    username: "satsuki",
    globalName: null,
    displayName: "さつき",
    bot: false,
    createdAt: new Date("2020-01-01T00:00:00.000Z"),
    avatarURL: () => null,
    bannerURL: () => null,
    flags: { toArray: () => [] },
    send: async () => ({ id: "dm-message-1" }),
    ...overrides,
  };
}

export function createSecretRequest(): SecretRequest {
  return {
    requestId: "request-1",
    userId: "user-123",
    channelId: "channel-123",
    accessScope: "user:user-123",
    workerId: "worker-1",
    service: "github",
    label: "GitHub",
    reason: "Issueを確認するため",
    fields: [{ key: "token", label: "トークン", env: "GH_TOKEN" }],
    allowedCommands: ["gh auth status"],
    createdAt: "2026-11-24T00:00:00.000Z",
    expiresAt: "2026-11-24T00:15:00.000Z",
  };
}

export function createSecretRequestDraft(): SecretRequestDraft {
  const {
    requestId: _requestId,
    createdAt: _createdAt,
    expiresAt: _expiresAt,
    ...draft
  } = createSecretRequest();
  return draft;
}

export function createSecretRequestLifecycle(
  overrides: Partial<SecretRequestLifecycle> = {},
): SecretRequestLifecycle {
  return {
    async createPending() {
      throw new Error("Unexpected secret request");
    },
    async lookupPending() {
      return { kind: "missing" };
    },
    async attachMessage() {},
    async abandon() {},
    async complete() {
      return { kind: "missing" };
    },
    async cancel() {
      return { kind: "missing" };
    },
    ...overrides,
  };
}

export class FakeDiscordClient extends EventEmitter implements DiscordServiceClient {
  user: {
    id: string;
    setActivity: (name: string) => void;
    setStatus: (status: "online" | "idle") => void;
  } | null = null;

  channels: { fetch: (id: string) => Promise<FakeDiscordChannel | null> } = {
    fetch: async () => null,
  };

  users: {
    fetch: (
      id: string,
      options?: { readonly force?: boolean },
    ) => Promise<DiscordServiceSendableUser>;
    createDM: (id: string) => Promise<{ readonly id: string; send: () => Promise<unknown> }>;
  } = {
    fetch: async () => createProfileUser(),
    createDM: async (id) => ({ id, send: async () => undefined }),
  };

  guilds: {
    cache: Map<string, { readonly name?: string }>;
    fetch: (id: string) => Promise<DiscordServiceProfileGuild>;
  } = {
    cache: new Map(),
    fetch: async (id) => ({
      id,
      name: id,
      members: {
        async fetch() {
          throw new Error("Unexpected guild member fetch");
        },
      },
    }),
  };

  login = async (): Promise<string> => "token";
  destroy = async (): Promise<void> => undefined;
}

export function createLinkRequestStore() {
  const requests = new Map<string, PendingDiscordChannelLinkRequest>();
  return {
    requests,
    async load() {},
    list: () => [...requests.values()],
    async save(request: PendingDiscordChannelLinkRequest) {
      requests.set(request.requestId, request);
    },
    async remove(requestId: string) {
      requests.delete(requestId);
    },
  };
}

export function createBotUser(
  overrides: {
    setActivity?: (name: string) => void;
    setStatus?: (status: "online" | "idle") => void;
  } = {},
) {
  return {
    id: "bot-123",
    setActivity: overrides.setActivity ?? (() => undefined),
    setStatus: overrides.setStatus ?? (() => undefined),
  };
}

export function createMessage(
  options: {
    author?: { bot?: boolean; id?: string };
    content?: string;
    attachments?: Map<string, DiscordAdapterAttachment>;
    mentionedUserIds?: string[];
  } = {},
): DiscordServiceMessage {
  const message: DiscordServiceMessage = {
    author: {
      bot: options.author?.bot ?? false,
      displayName: "さつき",
      id: options.author?.id ?? "user-123",
      username: "satsuki",
    },
    channel: Object.assign(
      {
        id: "channel-123",
        isThread: () => false,
      },
      {
        send: async () => undefined,
      },
    ),
    channelId: "channel-123",
    content: options.content ?? "メンションなしのメッセージ",
    guildId: "guild-123",
    createdAt: new Date("2026-10-14T09:30:42.123Z"),
    id: "message-123",
    attachments: options.attachments ?? new Map<string, DiscordAdapterAttachment>(),
    mentions: {
      roles: new Map(),
      users: new Map(
        (options.mentionedUserIds ?? []).map((id) => [
          id,
          { bot: false, displayName: id, id, username: id },
        ]),
      ),
    },
    fetchReference: async () => message,
  };
  return message;
}

export function createImageAttachment(): DiscordAdapterAttachment {
  return {
    contentType: "image/png",
    id: "attachment-123",
    name: "sample.png",
    size: 68,
    url: "https://cdn.discordapp.com/attachments/sample.png",
  };
}

export interface HistoryMessageFetch {
  (messageId: string): Promise<DiscordServiceMessage>;
  (options: DiscordServiceMessagePageOptions): Promise<ReadonlyMap<string, DiscordServiceMessage>>;
}

export function createHistoryMessageFetch(
  loadPage: (
    options: DiscordServiceMessagePageOptions,
  ) => ReadonlyMap<string, DiscordServiceMessage>,
): HistoryMessageFetch {
  function fetch(messageId: string): Promise<DiscordServiceMessage>;
  function fetch(
    options: DiscordServiceMessagePageOptions,
  ): Promise<ReadonlyMap<string, DiscordServiceMessage>>;
  async function fetch(
    target: string | DiscordServiceMessagePageOptions,
  ): Promise<DiscordServiceMessage | ReadonlyMap<string, DiscordServiceMessage>> {
    return typeof target === "string" ? createMessage() : loadPage(target);
  }
  return fetch;
}

export function extractFirstTextContent(response: InteractionReplyOptions): string | undefined {
  const firstComponent = response.components?.[0];
  if (
    !firstComponent ||
    typeof firstComponent !== "object" ||
    !("toJSON" in firstComponent) ||
    typeof firstComponent.toJSON !== "function"
  ) {
    return undefined;
  }
  const json: unknown = firstComponent.toJSON();
  if (!isRecord(json) || !Array.isArray(json.components)) return undefined;
  const inner: unknown = json.components[0];
  return isRecord(inner) && typeof inner.content === "string" ? inner.content : undefined;
}

export function readReplyFlags(response: InteractionReplyOptions): number | undefined {
  return typeof response.flags === "number" ? response.flags : undefined;
}

export function createChatInputInteraction(overrides: {
  id?: string;
  commandName: string;
  guildId?: string | null;
  channelId?: string;
  userId?: string;
  getSubcommand?: () => string;
  getUser?: (name: string) => { readonly id: string; readonly bot: boolean } | null;
  reply?: (response: InteractionReplyOptions) => Promise<unknown>;
  showModal?: (modal: ModalBuilder) => Promise<unknown>;
  deferReply?: (options: { ephemeral: boolean }) => Promise<unknown>;
  deleteReply?: () => Promise<void>;
}): DiscordChatInputInteraction {
  return {
    id: overrides.id ?? "interaction-123",
    commandName: overrides.commandName,
    inGuild: () => true,
    guildId: overrides.guildId ?? "guild-123",
    channelId: overrides.channelId ?? "channel-123",
    channel: { id: overrides.channelId ?? "channel-123", isThread: () => false },
    client: {
      channels: {
        fetch: async () => null,
      },
    },
    guild: null,
    user: { id: overrides.userId ?? "user-123", bot: false },
    isChatInputCommand: () => true,
    isModalSubmit: () => false,
    options: {
      getSubcommand: overrides.getSubcommand ?? (() => ""),
      ...(overrides.getUser ? { getUser: overrides.getUser } : {}),
    },
    memberPermissions: { has: () => true },
    reply: overrides.reply ?? (async () => undefined),
    deferReply: overrides.deferReply ?? (async () => undefined),
    editReply: async () => undefined,
    deleteReply: overrides.deleteReply ?? (async () => undefined),
    showModal: overrides.showModal ?? (async () => undefined),
  };
}

export function createModalSubmitInteraction(overrides: {
  id: string;
  customId: string;
  guildId?: string | null;
  channelId: string;
  getTextInputValue: (customId: string) => string;
  reply: (response: InteractionReplyOptions) => Promise<unknown>;
}): DiscordModalSubmitInteraction {
  return {
    id: overrides.id,
    customId: overrides.customId,
    guildId: overrides.guildId ?? "guild-123",
    inGuild: () => true,
    channelId: overrides.channelId,
    channel: { id: overrides.channelId, isThread: () => false },
    client: {
      channels: {
        fetch: async () => null,
      },
    },
    user: { id: "user-123", bot: false },
    isChatInputCommand: () => false,
    isModalSubmit: () => true,
    memberPermissions: { has: () => true },
    fields: {
      getTextInputValue: overrides.getTextInputValue,
    },
    reply: overrides.reply,
  };
}

export function readRuleModal(modal: ModalBuilder): {
  customId: string;
  inputCustomId?: string;
  inputValue?: string;
} {
  const json: unknown = modal.toJSON();
  assert.ok(isRecord(json) && typeof json.custom_id === "string" && Array.isArray(json.components));
  const firstRow: unknown = json.components[0];
  assert.ok(isRecord(firstRow) && Array.isArray(firstRow.components));
  const firstInput: unknown = firstRow.components[0];
  assert.ok(isRecord(firstInput));
  return {
    customId: json.custom_id,
    inputCustomId: typeof firstInput.custom_id === "string" ? firstInput.custom_id : undefined,
    inputValue: typeof firstInput.value === "string" ? firstInput.value : undefined,
  };
}
