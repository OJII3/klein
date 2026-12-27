import type { ModalBuilder } from "discord.js";

import type { DiscordChannelAccessUpdateResult } from "@modules/channel-access/application/discord-channel-access-service";
import type { DiscordChannelUnlinkResult } from "@modules/channel-access/application/discord-channel-link-service";
import type { DiscordApprovalNoticeOutcome } from "@modules/channel-access/domain/discord-approval-request";
import type {
  DiscordChannelLink,
  DiscordChannelLinkTarget,
} from "@modules/channel-access/domain/discord-channel-link";
import type { DiscordAccessRuleTarget } from "@modules/channel-access/ports/discord-access-rule-store";
import type { DiscordInteractionMessage } from "./discord-component-message";
import type { DiscordChannelAccessCommandInteraction } from "./access/discord-channel-access-request";
import type { DiscordChannelLinkCommandInteraction } from "./access/discord-channel-link-requester";
import type { VoiceChatCommandInteraction } from "./voice/discord-voice-chat-controller";

export interface DiscordInteractionChannel {
  readonly id: string;
  readonly parentId?: string | null;
  isThread(): boolean;
}

export interface DiscordInteractionClient {
  readonly channels: {
    fetch(id: string): Promise<DiscordInteractionChannel | null>;
  };
}

export interface DiscordChatInputInteraction extends VoiceChatCommandInteraction {
  readonly id: string;
  readonly commandName: string;
  readonly client: DiscordInteractionClient;
  readonly options: {
    getSubcommand(): string;
    getUser?(name: string): { readonly id: string; readonly bot: boolean } | null;
  };
  readonly memberPermissions: { has(permission: bigint): boolean } | null;
  isChatInputCommand(): boolean;
  isModalSubmit(): boolean;
  reply(options: DiscordInteractionMessage): Promise<unknown>;
  editReply(options: DiscordInteractionMessage): Promise<unknown>;
  showModal(modal: ModalBuilder): Promise<unknown>;
  deleteReply(): Promise<void>;
}

export interface DiscordModalSubmitInteraction {
  readonly id: string;
  readonly customId: string;
  readonly guildId: string | null;
  readonly channelId: string | null;
  readonly channel: DiscordInteractionChannel | null;
  readonly client: DiscordInteractionClient;
  readonly user: { readonly id: string; readonly bot: boolean };
  readonly memberPermissions: { has(permission: bigint): boolean } | null;
  readonly fields: { getTextInputValue(customId: string): string };
  inGuild(): boolean;
  isChatInputCommand(): boolean;
  isModalSubmit(): boolean;
  reply(options: DiscordInteractionMessage): Promise<unknown>;
}

export interface DiscordOtherInteraction {
  isChatInputCommand(): boolean;
  isModalSubmit(): boolean;
}

export interface DiscordChannelLinkCommand {
  requestFromInteraction(
    interaction: DiscordChannelLinkCommandInteraction,
  ): Promise<DiscordChannelLinkTarget | undefined>;
  unlinkFromInteraction(
    interaction: DiscordChannelLinkCommandInteraction,
  ): Promise<DiscordChannelLinkTarget | undefined>;
  unlinkTarget(target: DiscordChannelLinkTarget): Promise<DiscordChannelUnlinkResult>;
  getLink(target: DiscordChannelLinkTarget): DiscordChannelLink | undefined;
  listLinks(guildId: string): readonly DiscordChannelLink[];
}

export interface DiscordSecretModalSubmitCommand {
  handleModalSubmit(interaction: DiscordModalSubmitInteraction): Promise<boolean>;
}

export interface DiscordChannelAccessCommand {
  requestFromInteraction(interaction: DiscordChannelAccessCommandInteraction): Promise<void>;
  grant(target: DiscordAccessRuleTarget): Promise<DiscordChannelAccessUpdateResult>;
  deny(target: DiscordAccessRuleTarget): Promise<DiscordChannelAccessUpdateResult>;
  reset(target: DiscordAccessRuleTarget): Promise<DiscordChannelAccessUpdateResult>;
  cancelPending(
    location: DiscordAccessRuleTarget,
    outcome?: DiscordApprovalNoticeOutcome,
  ): Promise<void>;
}

export type DiscordHandlerInteraction =
  DiscordChatInputInteraction | DiscordModalSubmitInteraction | DiscordOtherInteraction;
