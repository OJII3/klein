import { AttachmentBuilder } from "discord.js";
import type { Logger } from "pino";

import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordChoiceRequest } from "@modules/discord/domain/discord-choice";
import type {
  DiscordChannelHistoryMessage,
  DiscordChannelHistoryPageRequest,
  DiscordMessage,
  DiscordMessageLocator,
} from "@shared/kernel/discord-message";
import type {
  DiscordChannelApi,
  DiscordChannelLocation,
  DiscordMessageRequester,
} from "@modules/discord/ports/discord-channel-api";
import type { DiscordChoiceRequester } from "./access/discord-choice-requester";
import type {
  DiscordServiceChannel,
  DiscordServiceClient,
  DiscordServiceMessageChannel,
  DiscordServiceMessagePageChannel,
  DiscordServiceTextChannel,
  SendableChannel,
} from "./discord-js-client-types";
import type { DiscordJsMessageAdapter } from "./discord-js-message-adapter";

const DISCORD_MESSAGE_LIMIT = 2_000;

export interface DiscordJsChannelApiOptions {
  readonly client: Pick<DiscordServiceClient, "channels" | "users">;
  readonly accessPolicy: DiscordAccessPolicy;
  readonly messageAdapter: DiscordJsMessageAdapter;
  readonly choiceRequester: DiscordChoiceRequester;
  readonly logger?: Logger;
}

function isTextBasedChannel(
  channel: DiscordServiceChannel | null | undefined,
): channel is DiscordServiceTextChannel {
  return (
    channel !== null &&
    channel !== undefined &&
    channel.isTextBased() &&
    typeof channel.id === "string" &&
    typeof channel.isThread === "function"
  );
}

function isReadableChannel(
  channel: DiscordServiceChannel | null | undefined,
): channel is DiscordServiceMessageChannel {
  return isTextBasedChannel(channel) && channel.messages !== undefined;
}

function isMessagePageChannel(
  channel: DiscordServiceMessageChannel,
): channel is DiscordServiceMessagePageChannel {
  // External: discord.js MessageManager.fetch also accepts { limit, before, after } page options.
  return typeof channel.messages.fetch === "function";
}

function isSendableChannel(value: unknown): value is SendableChannel {
  return (
    typeof value === "object" &&
    value !== null &&
    "send" in value &&
    typeof value.send === "function"
  );
}

function sentMessageId(sent: unknown): string | undefined {
  return typeof sent === "object" && sent !== null && "id" in sent && typeof sent.id === "string"
    ? sent.id
    : undefined;
}

function splitMessage(content: string): string[] {
  const chunks: string[] = [];

  for (let offset = 0; offset < content.length; offset += DISCORD_MESSAGE_LIMIT) {
    chunks.push(content.slice(offset, offset + DISCORD_MESSAGE_LIMIT));
  }

  return chunks;
}

export class DiscordJsChannelApi implements DiscordChannelApi {
  private readonly channels = new Map<string, SendableChannel>();
  private readonly directMessageChannels = new Map<string, string>();
  private readonly client: DiscordJsChannelApiOptions["client"];
  private readonly accessPolicy: DiscordAccessPolicy;
  private readonly messageAdapter: DiscordJsMessageAdapter;
  private readonly choiceRequester: DiscordChoiceRequester;
  private readonly logger?: Logger;

  constructor(options: DiscordJsChannelApiOptions) {
    this.client = options.client;
    this.accessPolicy = options.accessPolicy;
    this.messageAdapter = options.messageAdapter;
    this.choiceRequester = options.choiceRequester;
    this.logger = options.logger;
  }

  rememberChannel(channelId: string, channel: unknown): boolean {
    if (!isSendableChannel(channel)) return false;
    this.channels.set(channelId, channel);
    return true;
  }

  clearChannels(): void {
    this.channels.clear();
  }

  async getOrCreateDirectMessageChannel(userId: string): Promise<string | undefined> {
    const cached = this.directMessageChannels.get(userId);
    if (cached) return cached;

    try {
      const channel = await this.client.users.createDM(userId);
      this.directMessageChannels.set(userId, channel.id);
      this.channels.set(channel.id, channel);
      return channel.id;
    } catch (error) {
      this.logger?.warn(
        { err: error, event: "discord_direct_message_channel_open_failed", userId },
        "Failed to open a Discord direct message channel",
      );
      return undefined;
    }
  }

  async getChannelLocation(channelId: string): Promise<DiscordChannelLocation> {
    const channel = await this.client.channels.fetch(channelId);
    if (!isTextBasedChannel(channel)) {
      throw new Error(`Discord channel cannot contain messages: ${channelId}`);
    }
    const thread = channel.isThread() ? channel : undefined;
    const channelName = "name" in channel && typeof channel.name === "string" ? channel.name : "";
    return {
      guildId: "guildId" in channel ? (channel.guildId ?? undefined) : undefined,
      channelId: thread?.parentId ?? channel.id,
      threadId: thread?.id,
      ...(channelName ? { channelName } : {}),
    };
  }

  async sendTyping(channelId: string): Promise<void> {
    const channel = await this.getChannel(channelId);
    await channel.sendTyping?.();
  }

  async sendMessage(channelId: string, content: string): Promise<readonly string[]> {
    const channel = await this.getChannel(channelId);
    const sentIds: string[] = [];

    for (const chunk of splitMessage(content)) {
      const sent = await channel.send(chunk);
      if (
        typeof sent === "object" &&
        sent !== null &&
        "id" in sent &&
        typeof sent.id === "string"
      ) {
        sentIds.push(sent.id);
      }
    }

    return sentIds;
  }

  sendChoices(channelId: string, request: DiscordChoiceRequest): Promise<string> {
    return this.choiceRequester.send(channelId, request);
  }

  async sendAudio(channelId: string, audio: Uint8Array, filename: string): Promise<void> {
    const channel = await this.getChannel(channelId);
    await channel.send({ files: [new AttachmentBuilder(Buffer.from(audio), { name: filename })] });
  }

  async sendImage(
    channelId: string,
    image: Uint8Array,
    filename: string,
    caption?: string,
  ): Promise<readonly string[]> {
    const channel = await this.getChannel(channelId);
    const sent = await channel.send({
      ...(caption ? { content: caption } : {}),
      files: [new AttachmentBuilder(Buffer.from(image), { name: filename })],
    });

    const messageId = sentMessageId(sent);
    return messageId === undefined ? [] : [messageId];
  }

  async readMessage(
    locator: DiscordMessageLocator,
    requester?: DiscordMessageRequester,
  ): Promise<DiscordMessage> {
    const channel = await this.client.channels.fetch(locator.channelId);
    if (!isReadableChannel(channel)) {
      throw new Error(`Discord channel cannot contain messages: ${locator.channelId}`);
    }

    const thread = channel.isThread() ? channel : undefined;
    if (
      !this.accessPolicy.canReceive({
        guildId: "guildId" in channel ? (channel.guildId ?? undefined) : undefined,
        channelId: thread?.parentId ?? channel.id,
        threadId: thread?.id,
        ...requester,
      })
    ) {
      throw new Error(`Discord channel access denied: ${locator.channelId}`);
    }

    const message = await channel.messages.fetch(locator.messageId);
    const normalizedMessage = this.messageAdapter.toDiscordMessage(message);
    const [images, replyTo] = await Promise.all([
      this.messageAdapter.fetchImages(message),
      this.messageAdapter.fetchReplyReference(message),
    ]);

    return {
      ...normalizedMessage,
      images,
      replyTo,
    };
  }

  async readMessages(
    request: DiscordChannelHistoryPageRequest,
    requester?: DiscordMessageRequester,
  ): Promise<readonly DiscordChannelHistoryMessage[]> {
    const channel = await this.getReadableChannelForHistory(request.channelId, requester);
    if (!isMessagePageChannel(channel)) {
      throw new Error(`Discord channel cannot contain messages: ${request.channelId}`);
    }
    const messages = await channel.messages.fetch({
      limit: request.limit,
      ...(request.before ? { before: request.before } : {}),
      ...(request.after ? { after: request.after } : {}),
    });

    return [...messages.values()].map((message) =>
      this.messageAdapter.toDiscordChannelHistoryMessage(message),
    );
  }

  private async getReadableChannelForHistory(
    channelId: string,
    requester?: DiscordMessageRequester,
  ): Promise<DiscordServiceMessageChannel> {
    const channel = await this.client.channels.fetch(channelId);
    if (!isReadableChannel(channel)) {
      throw new Error(`Discord channel cannot contain messages: ${channelId}`);
    }

    const thread = channel.isThread() ? channel : undefined;
    if (
      !this.accessPolicy.canReceive({
        guildId: "guildId" in channel ? (channel.guildId ?? undefined) : undefined,
        channelId: thread?.parentId ?? channel.id,
        threadId: thread?.id,
        ...requester,
      })
    ) {
      throw new Error(`Discord channel access denied: ${channelId}`);
    }

    return channel;
  }

  private async getChannel(channelId: string): Promise<SendableChannel> {
    const cachedChannel = this.channels.get(channelId);
    if (cachedChannel) return cachedChannel;

    const channel = await this.client.channels.fetch(channelId);
    if (!isSendableChannel(channel)) {
      throw new Error(`Discord channel is not sendable: ${channelId}`);
    }

    this.channels.set(channelId, channel);
    return channel;
  }
}
