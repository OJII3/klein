import type { DiscordUser } from "@shared/kernel/discord-message";

export interface VoiceChatConversationContext {
  readonly channelId: string;
  readonly guildId: string;
  readonly parentChannelId?: string;
  readonly threadId?: string;
  readonly user: DiscordUser;
  readonly voiceChannelId: string;
  readonly speak: (text: string, toolCallId?: string) => Promise<void>;
}

export interface VoiceChatConversation {
  handleTranscript(text: string, requestId?: string): Promise<void>;
  stop(): Promise<void>;
}

export interface VoiceChatConversationFactory {
  create(context: VoiceChatConversationContext): Promise<VoiceChatConversation>;
}
