export {
  decideDiscordOperatingModeCommand,
  type DiscordOperatingModeCommandRejection,
} from "./application/discord-operating-mode-command";
export { DiscordUserDirectory } from "./application/discord-user-directory";
export { truncateTextLines } from "./application/truncate-text-lines";
export {
  createDiscordChoiceAnswerMessage,
  createDiscordChoiceButtonId,
  parseDiscordChoiceButtonId,
  type DiscordChoiceButton,
  type DiscordChoiceChannel,
  type DiscordChoiceRequest,
  type PendingDiscordChoice,
} from "./domain/discord-choice";
export {
  DISCORD_CHANNEL_SESSION_KEY_PREFIX,
  parseDiscordChannelId,
} from "./domain/discord-channel-session-key";
export {
  CHANNEL_ROTATION_IDLE_MS,
  createDiscordConversationSessionKey,
  getChannelRotationBucket,
  isChannelRotationDue,
} from "./domain/discord-channel-session-state";
export {
  isDiscordConversationKey,
  isSameDiscordConversationKey,
  serializeDiscordConversationKey,
} from "./domain/discord-conversation-key";
export {
  formatDiscordChannelHistoryMessage,
  formatDiscordMessage,
  formatDiscordReply,
  formatDiscordUser,
  isDiscordMessageAddressedToCharacter,
  resolveDiscordMentions,
  resolveDiscordUsernameMentions,
} from "./domain/discord-message-format";
export { DiscordOperatingState, type DiscordOperatingMode } from "./domain/discord-operating-state";
export type { DiscordReactionEvent } from "./domain/discord-reaction";
export { normalizeEscapedNewlines } from "./domain/discord-text";
export type { DiscordUserGuildProfile, DiscordUserProfile } from "./domain/discord-user-profile";
export type {
  DiscordChannelApi,
  DiscordChannelLocation,
  DiscordMessageRequester,
} from "./ports/discord-channel-api";
export type {
  DiscordGatewayAttachment,
  DiscordGatewayChannel,
  DiscordGatewayMessage,
  DiscordGatewayMessageReader,
} from "./ports/discord-gateway-message";
export type {
  DiscordGateway,
  DiscordMessageHandler,
  DiscordReactionHandler,
} from "./ports/discord-gateway";
export type { DiscordUserProfileReader } from "./ports/discord-user-profile-reader";
export type { DiscordUserResolver } from "./ports/discord-user-resolver";
export type { ChannelSessionStateStore } from "./ports/channel-session-state-store";
