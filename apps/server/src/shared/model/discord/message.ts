export interface DiscordUser {
  readonly bot: boolean;
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
}

export interface DiscordRole {
  readonly id: string;
  readonly name: string;
}

export interface DiscordReplyReference {
  readonly id: string;
  readonly author?: DiscordUser;
  readonly content?: string;
}

export interface DiscordImageAttachment {
  readonly id: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly data: string;
}

export interface DiscordMessage {
  readonly occurredAt: string;
  readonly channelId: string;
  readonly channelName?: string;
  readonly guildId?: string;
  readonly guildName?: string;
  readonly parentChannelId?: string;
  readonly parentChannelName?: string;
  readonly threadId?: string;
  readonly author: DiscordUser;
  readonly content: string;
  readonly id: string;
  readonly images: readonly DiscordImageAttachment[];
  readonly replyTo?: DiscordReplyReference;
  readonly mentionsSelf?: boolean;
}

export interface DiscordMessageLocator {
  readonly channelId: string;
  readonly messageId: string;
}

export interface DiscordChannelHistoryAttachment {
  readonly filename: string;
  readonly url: string;
}

export interface DiscordChannelHistoryMessage {
  readonly id: string;
  readonly channelId: string;
  readonly occurredAt: string;
  readonly author: DiscordUser;
  readonly content: string;
  readonly attachments: readonly DiscordChannelHistoryAttachment[];
}

export interface DiscordChannelHistoryPageRequest {
  readonly channelId: string;
  readonly limit: number;
  readonly before?: string;
  readonly after?: string;
}

export type DiscordChannelHistoryOrder = "newest" | "oldest";
