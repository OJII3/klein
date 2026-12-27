import type { ApplicationCommandDataResolvable } from "discord.js";

import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordOperatingMode } from "@modules/discord/domain/discord-operating-state";
import type { DiscordAccessRuleStore } from "@modules/channel-access/ports/discord-access-rule-store";
import type { DiscordChannelRuleStore } from "@modules/channel-access/ports/discord-channel-rule-store";
import { DiscordAccessCommandHandler } from "./access/discord-access-command-handler";
import { DiscordChannelRuleCommandHandler } from "./access/discord-channel-rule-command-handler";
import { createDiscordCommands } from "./discord-command-catalog";
import { createEphemeralTextContainerMessage } from "./discord-component-message";
import type {
  DiscordChannelAccessCommand,
  DiscordChannelLinkCommand,
  DiscordChatInputInteraction,
  DiscordHandlerInteraction,
  DiscordInteractionChannel,
  DiscordModalSubmitInteraction,
  DiscordSecretModalSubmitCommand,
} from "./discord-js-interaction-types";
import { DiscordStatusCommandHandler } from "./discord-status-command-handler";
import { DiscordVoiceCommandHandler } from "./voice/discord-voice-command-handler";
import type { DiscordVoiceChatController } from "./voice/discord-voice-chat-controller";

export type {
  DiscordChannelAccessCommand,
  DiscordChannelLinkCommand,
  DiscordChatInputInteraction,
  DiscordHandlerInteraction,
  DiscordInteractionChannel,
  DiscordInteractionClient,
  DiscordModalSubmitInteraction,
  DiscordOtherInteraction,
  DiscordSecretModalSubmitCommand,
} from "./discord-js-interaction-types";

export interface DiscordJsInteractionHandlerOptions {
  readonly accessPolicy: DiscordAccessPolicy;
  readonly setOperatingMode: (mode: DiscordOperatingMode) => void;
  readonly voiceChatController?: DiscordVoiceChatController;
  readonly channelRuleStore?: DiscordChannelRuleStore;
  readonly accessRuleStore?: DiscordAccessRuleStore;
  readonly channelLink?: DiscordChannelLinkCommand;
  readonly secretRequester?: DiscordSecretModalSubmitCommand;
  readonly channelAccess?: DiscordChannelAccessCommand;
  readonly ownerUserId?: string;
}

function isModalSubmit(
  interaction: DiscordHandlerInteraction,
): interaction is DiscordModalSubmitInteraction {
  return interaction.isModalSubmit() && "customId" in interaction && "fields" in interaction;
}

function isChatInputCommand(
  interaction: DiscordHandlerInteraction,
): interaction is DiscordChatInputInteraction {
  return (
    interaction.isChatInputCommand() && "commandName" in interaction && "options" in interaction
  );
}

export class DiscordJsInteractionHandler {
  readonly commands: readonly ApplicationCommandDataResolvable[];
  private readonly accessHandler: DiscordAccessCommandHandler;
  private readonly ruleHandler: DiscordChannelRuleCommandHandler;
  private readonly statusHandler: DiscordStatusCommandHandler;
  private readonly voiceHandler: DiscordVoiceCommandHandler;
  private readonly secretRequester?: DiscordSecretModalSubmitCommand;
  private readonly accessPolicy: DiscordAccessPolicy;

  constructor(options: DiscordJsInteractionHandlerOptions) {
    this.accessHandler = new DiscordAccessCommandHandler({
      accessPolicy: options.accessPolicy,
      accessRuleStore: options.accessRuleStore,
      channelLink: options.channelLink,
      channelAccess: options.channelAccess,
      ownerUserId: options.ownerUserId,
    });
    this.ruleHandler = new DiscordChannelRuleCommandHandler(options.channelRuleStore);
    this.statusHandler = new DiscordStatusCommandHandler(options.setOperatingMode);
    this.voiceHandler = new DiscordVoiceCommandHandler(options.voiceChatController);
    this.secretRequester = options.secretRequester;
    this.accessPolicy = options.accessPolicy;
    this.commands = createDiscordCommands({
      voiceChatEnabled: options.voiceChatController !== undefined,
    });
  }

  async handle(interaction: DiscordHandlerInteraction): Promise<void> {
    if (isModalSubmit(interaction)) {
      if (this.secretRequester && (await this.secretRequester.handleModalSubmit(interaction))) {
        return;
      }
      if (!this.ruleHandler.matchesModal(interaction.customId)) return;
      if (!(await this.canUseCommandsInChannel(interaction))) {
        await interaction.reply(
          createEphemeralTextContainerMessage(
            "このチャンネルではコマンドを利用できません。",
            "danger",
          ),
        );
        return;
      }
      await this.ruleHandler.saveRule(interaction);
      return;
    }
    if (!isChatInputCommand(interaction)) return;
    if (interaction.commandName === "access") {
      await this.accessHandler.handle(interaction);
      return;
    }
    if (!(await this.canUseCommandsInChannel(interaction))) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "このチャンネルではコマンドを利用できません。",
          "danger",
        ),
      );
      return;
    }

    if (interaction.commandName === "rule") {
      await this.ruleHandler.openEditor(interaction);
      return;
    }

    if (interaction.commandName === "voice") {
      await this.voiceHandler.handle(interaction);
      return;
    }

    await this.statusHandler.handle(interaction);
  }

  private async canUseCommandsInChannel(
    interaction: DiscordChatInputInteraction | DiscordModalSubmitInteraction,
  ): Promise<boolean> {
    const channelId = interaction.channelId;
    if (!channelId) return false;

    let channel: DiscordInteractionChannel | null = interaction.channel;
    if (!channel && interaction.inGuild()) {
      channel = await interaction.client.channels.fetch(channelId).catch(() => null);
      if (!channel) return false;
    }

    const thread = channel?.isThread() ? channel : undefined;
    return this.accessPolicy.canReceive({
      guildId: interaction.guildId ?? undefined,
      channelId: thread?.parentId ?? channelId,
      threadId: thread?.id,
      userId: interaction.user.id,
      userIsBot: interaction.user.bot,
    });
  }
}
