import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import { DISCORD_CHANNEL_SESSION_KEY_PREFIX } from "./discord-channel-session-key";
import { japanDateKey, japanLocalParts } from "@shared/kernel/japan-time";

export function createDiscordConversationSessionKey(
  key: DiscordConversationKey,
  options: {
    readonly accessScope?: string;
    readonly useAccessScope?: boolean;
    readonly rotationBucket?: string;
  } = {},
): string {
  const sessionKey = `${DISCORD_CHANNEL_SESSION_KEY_PREFIX}${key.channelId}${options.useAccessScope ? `:${options.accessScope ?? "public"}` : ""}`;
  return options.rotationBucket ? `${sessionKey}:rotation:${options.rotationBucket}` : sessionKey;
}

export const CHANNEL_ROTATION_IDLE_MS = 60 * 60 * 1_000;

const CHANNEL_ROTATION_INTERVAL_HOURS = 4;

export function getChannelRotationBucket(timestamp: number): string {
  const { hour } = japanLocalParts(timestamp);
  const bucketHour = hour - (hour % CHANNEL_ROTATION_INTERVAL_HOURS);
  return `${japanDateKey(timestamp)}T${String(bucketHour).padStart(2, "0")}`;
}

export function isChannelRotationDue(state: ChannelSessionState, timestamp: number): boolean {
  return (
    state.hasActivitySinceRotation &&
    state.lastActivityAt !== null &&
    timestamp - state.lastActivityAt >= CHANNEL_ROTATION_IDLE_MS &&
    getChannelRotationBucket(timestamp) > state.lastRotationDate
  );
}
