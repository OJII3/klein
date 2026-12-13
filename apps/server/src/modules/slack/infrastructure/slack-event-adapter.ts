import { isRecord } from "@shared/kernel/type-guards";

import {
  isSlackMessageMentioningUser,
  type SlackMessage,
  type SlackUser,
} from "../domain/slack-message";

export interface SlackMessageEvent {
  readonly type: "message";
  readonly channel: string;
  readonly ts: string;
  readonly text: string;
  readonly user: string;
  readonly channelType: string;
  readonly threadTs?: string;
  readonly subtype?: string;
  readonly userName?: string;
  readonly displayName?: string;
  readonly bot: boolean;
}

export function toSlackMessageEvent(value: unknown): SlackMessageEvent | undefined {
  if (!isRecord(value)) return undefined;
  if (value.type !== "message") return undefined;
  if (typeof value.channel !== "string" || value.channel.length === 0) return undefined;
  if (typeof value.ts !== "string" || value.ts.length === 0) return undefined;
  if (typeof value.text !== "string" || value.text.trim().length === 0) return undefined;
  if (typeof value.user !== "string" || value.user.length === 0) return undefined;

  const channelType =
    typeof value.channel_type === "string" ? value.channel_type : inferChannelType(value.channel);
  const profile = isRecord(value.user_profile) ? value.user_profile : undefined;
  const displayName = firstString(profile?.display_name, profile?.real_name);

  return {
    type: "message",
    channel: value.channel,
    ts: value.ts,
    text: value.text,
    user: value.user,
    channelType,
    ...(typeof value.thread_ts === "string" ? { threadTs: value.thread_ts } : {}),
    ...(typeof value.subtype === "string" ? { subtype: value.subtype } : {}),
    ...(typeof value.username === "string" ? { userName: value.username } : {}),
    ...(displayName ? { displayName } : {}),
    bot: typeof value.bot_id === "string" && value.bot_id.length > 0,
  };
}

export function toSlackMessage(
  event: SlackMessageEvent,
  selfUserId: string,
): SlackMessage | undefined {
  const occurredAt = slackTimestampToIso(event.ts);
  if (!occurredAt) return undefined;

  return {
    id: event.ts,
    channelId: event.channel,
    channelType: event.channelType,
    ...(event.threadTs ? { threadTs: event.threadTs } : {}),
    occurredAt,
    author: toSlackUser(event),
    content: event.text,
    mentionsSelf: isSlackMessageMentioningUser(event.text, selfUserId),
    ...(event.subtype ? { subtype: event.subtype } : {}),
  };
}

function toSlackUser(event: SlackMessageEvent): SlackUser {
  return {
    id: event.user,
    ...(event.userName ? { username: event.userName } : {}),
    ...(event.displayName ? { displayName: event.displayName } : {}),
    bot: event.bot,
  };
}

function inferChannelType(channelId: string): string {
  const prefix = channelId[0];
  if (prefix === "D") return "im";
  if (prefix === "G") return "group";
  return "channel";
}

function slackTimestampToIso(timestamp: string): string | undefined {
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return new Date(Math.round(seconds * 1_000)).toISOString();
}

function firstString(...values: readonly unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return undefined;
}
