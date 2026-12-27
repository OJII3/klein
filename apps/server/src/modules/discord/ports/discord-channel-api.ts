import type { DiscordChoiceRequest } from "../domain/discord-choice";
import type {
  DiscordChannelHistoryMessage,
  DiscordChannelHistoryPageRequest,
  DiscordMessage,
  DiscordMessageLocator,
} from "@shared/kernel/discord-message";

export interface DiscordMessageRequester {
  readonly userId: string;
  readonly userIsBot?: boolean;
}

export interface DiscordChannelLocation {
  readonly guildId?: string;
  readonly channelId: string;
  readonly threadId?: string;
  readonly channelName?: string;
}

/**
 * External: boundary with only Discord read/write; it does not depend on the gateway connection or operating state.
 */
export interface DiscordChannelApi {
  getChannelLocation(channelId: string): Promise<DiscordChannelLocation>;
  getOrCreateDirectMessageChannel(userId: string): Promise<string | undefined>;
  sendTyping(channelId: string): Promise<void>;
  sendMessage(channelId: string, content: string): Promise<readonly string[] | void>;
  sendChoices(channelId: string, request: DiscordChoiceRequest): Promise<string>;
  sendAudio(channelId: string, audio: Uint8Array, filename: string): Promise<void>;
  sendImage(
    channelId: string,
    image: Uint8Array,
    filename: string,
    caption?: string,
  ): Promise<readonly string[]>;
  readMessage(
    locator: DiscordMessageLocator,
    requester?: DiscordMessageRequester,
  ): Promise<DiscordMessage>;
  /** Format: Reads recent messages newest first. limit must be between 1 and 100. */
  readMessages(
    request: DiscordChannelHistoryPageRequest,
    requester?: DiscordMessageRequester,
  ): Promise<readonly DiscordChannelHistoryMessage[]>;
}
