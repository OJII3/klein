import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";

export interface ChannelSessionStateStore {
  readonly getOrCreate: (
    conversationKey: DiscordConversationKey,
    rotationBucket: string,
  ) => Promise<ChannelSessionState>;
  readonly list: () => Promise<readonly ChannelSessionState[]>;
  readonly listChannelNames: () => Promise<ReadonlyMap<string, string>>;
  readonly save: (state: ChannelSessionState) => Promise<void>;
}
