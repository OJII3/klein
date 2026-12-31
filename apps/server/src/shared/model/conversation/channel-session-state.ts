import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";

export interface ChannelSessionState {
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope?: string;
  readonly ownerFeaturesAllowed?: boolean;
  readonly channelName?: string;
  readonly sessionKey: string;
  readonly lastActivityAt: number | null;
  readonly lastRotationDate: string;
  readonly hasActivitySinceRotation: boolean;
  readonly handoffContext?: string;
}
