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

const DISCORD_REPLY_PREVIEW_LIMIT = 256;
export const DISCORD_CHANNEL_HISTORY_CONTENT_LIMIT = 1_500;

export function formatDiscordUser(user: DiscordUser): string {
  if (user.displayName === user.username) return user.displayName;

  return `${user.displayName} (@${user.username})`;
}

export function formatDiscordReply(reply: DiscordReplyReference): string {
  const author = reply.author?.displayName ?? "unknown user";
  const content = reply.content?.replaceAll(/\s+/gu, " ").trim() ?? "";
  const preview = Array.from(content).slice(0, DISCORD_REPLY_PREVIEW_LIMIT).join("");
  const truncated = content.length > preview.length ? `${preview}…` : preview;

  return `↪ ${author}${truncated ? `: ${truncated}` : ""} ⟦${reply.id}⟧`;
}

export function formatDiscordMessage(message: DiscordMessage): string {
  const replyContext = message.replyTo ? `${formatDiscordReply(message.replyTo)}\n` : "";
  const content = message.content || "(image only)";
  const imageContext =
    message.images.length > 0
      ? `\n[Attached images: ${message.images.map((image) => image.filename).join(", ")}]`
      : "";

  return `${replyContext}${formatDiscordUser(message.author)}:\n${content}${imageContext}`;
}

export function formatDiscordChannelHistoryMessage(
  message: DiscordChannelHistoryMessage,
  contentLimit = DISCORD_CHANNEL_HISTORY_CONTENT_LIMIT,
): string {
  const characters = Array.from(message.content);
  const content =
    characters.length > contentLimit
      ? `${characters.slice(0, contentLimit).join("")}… (truncated, ${characters.length} chars total)`
      : message.content;
  const attachmentContext =
    message.attachments.length > 0
      ? `\n[Attachment: ${message.attachments
          .map((attachment) => `${attachment.filename} (${attachment.url})`)
          .join(", ")}]`
      : "";

  return (
    `[${message.id}] ${message.occurredAt} | ${formatDiscordUser(message.author)} | userId=${message.author.id}\n` +
    `${content || "(no text)"}${attachmentContext}`
  );
}

export function resolveDiscordMentions(
  content: string,
  resolvers: {
    readonly user: (userId: string) => DiscordUser | undefined;
    readonly role: (roleId: string) => DiscordRole | undefined;
  },
): string {
  return content.replaceAll(/<@([!&]?)(\d+)>/g, (mention, kind: string, id: string) => {
    if (kind === "&") {
      const role = resolvers.role(id);
      return role ? `@${role.name}` : mention;
    }

    const user = resolvers.user(id);
    return user ? `@${formatDiscordUser(user)}` : mention;
  });
}

export function isDiscordMessageAddressedToCharacter(
  message: Pick<DiscordMessage, "guildId" | "author" | "mentionsSelf" | "content">,
  characterName?: string,
): boolean {
  if (message.author.bot) return false;
  if (message.guildId === undefined) return true;
  if (message.mentionsSelf) return true;
  const trimmedName = characterName?.trim();
  if (!trimmedName) return false;
  return message.content.toLowerCase().includes(trimmedName.toLowerCase());
}
