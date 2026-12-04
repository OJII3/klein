export interface SlackUser {
  readonly id: string;
  readonly username?: string;
  readonly displayName?: string;
  readonly bot: boolean;
}

export interface SlackMessage {
  readonly id: string;
  readonly channelId: string;
  readonly channelType: string;
  readonly threadTs?: string;
  readonly occurredAt: string;
  readonly author: SlackUser;
  readonly content: string;
  readonly mentionsSelf: boolean;
  readonly subtype?: string;
}

export function isSlackDirectMessage(message: Pick<SlackMessage, "channelType">): boolean {
  return message.channelType === "im" || message.channelType === "mpim";
}

export function isSlackMessageMentioningUser(content: string, userId: string): boolean {
  const escapedUserId = userId.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
  return new RegExp(String.raw`<@${escapedUserId}(?:\|[^>]*)?>`, "u").test(content);
}

export function isSlackMessageAddressedToUser(
  message: Pick<SlackMessage, "author" | "channelType" | "mentionsSelf" | "subtype">,
  selfUserId: string,
): boolean {
  if (message.author.id === selfUserId) return false;
  if (message.author.bot) return false;
  if (message.subtype !== undefined) return false;
  return isSlackDirectMessage(message) || message.mentionsSelf;
}

export function slackReplyThreadTs(message: Pick<SlackMessage, "id" | "threadTs">): string {
  return message.threadTs ?? message.id;
}

export function slackConversationKey(message: SlackMessage): string {
  return isSlackDirectMessage(message)
    ? `slack-dm:${message.channelId}`
    : `slack-thread:${message.channelId}:${slackReplyThreadTs(message)}`;
}

export function formatSlackUser(user: SlackUser): string {
  const displayName = user.displayName?.trim() || user.username?.trim() || user.id;
  if (!user.username || user.username === displayName) return displayName;
  return `${displayName} (@${user.username})`;
}
