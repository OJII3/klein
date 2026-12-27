import type { DiscordConversationKey } from "@shared/kernel/discord-conversation-key";

export interface ChannelSessionState {
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope?: string;
  /** Why: Bystanders share the owner scope, so owner capabilities must be recorded from who spoke. */
  readonly ownerFeaturesAllowed?: boolean;
  /** Why: Last known Discord channel name, persisted so the web UI can label sessions without calling Discord. */
  readonly channelName?: string;
  readonly sessionKey: string;
  readonly lastActivityAt: number | null;
  readonly lastRotationDate: string;
  readonly hasActivitySinceRotation: boolean;
  readonly handoffContext?: string;
}

export interface ChannelSessionStateStore {
  readonly getOrCreate: (
    conversationKey: DiscordConversationKey,
    rotationBucket: string,
  ) => Promise<ChannelSessionState>;
  readonly list: () => Promise<readonly ChannelSessionState[]>;
  readonly listChannelNames: () => Promise<ReadonlyMap<string, string>>;
  readonly save: (state: ChannelSessionState) => Promise<void>;
}
