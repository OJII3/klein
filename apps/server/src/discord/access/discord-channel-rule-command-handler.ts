import {
  ActionRowBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

import {
  DiscordChannelRuleCommand,
  type DiscordChannelRuleCommandRejection,
} from "@modules/channel-access/application/discord-channel-rule-command";
import type { DiscordChannelRuleStore } from "@modules/channel-access/ports/discord-channel-rule-store";
import { createTextContainerMessage } from "../discord-component-message";
import type {
  DiscordChatInputInteraction,
  DiscordModalSubmitInteraction,
} from "../discord-js-interaction-types";

const CHANNEL_RULE_MODAL_ID = "channel-rule-edit";
const CHANNEL_RULE_INPUT_ID = "channel-rule";
const RULE_EDIT_REJECTION_MESSAGES: Readonly<Record<DiscordChannelRuleCommandRejection, string>> = {
  "guild-only": "このコマンドはサーバー内でのみ使用できます。",
  "missing-permission": "このコマンドを実行する権限がありません。",
  "unknown-channel": "チャンネルを特定できませんでした。",
};
const RULE_SUBMIT_REJECTION_MESSAGES: Readonly<Record<DiscordChannelRuleCommandRejection, string>> =
  {
    "guild-only": "この操作はサーバー内でのみ使用できます。",
    "missing-permission": "この操作を実行する権限がありません。",
    "unknown-channel": "チャンネルを特定できませんでした。",
  };

/**
 * External: Discord clients cache modal input values per custom id, even across channels and bots, until the
 * modal is submitted. Reusing a fixed id would show a rule from another channel after the modal was
 * dismissed, so every open gets its own id.
 */
function createChannelRuleComponentIds(nonce: string): { modalId: string; inputId: string } {
  return {
    modalId: `${CHANNEL_RULE_MODAL_ID}:${nonce}`,
    inputId: `${CHANNEL_RULE_INPUT_ID}:${nonce}`,
  };
}

export class DiscordChannelRuleCommandHandler {
  private readonly channelRuleCommand: DiscordChannelRuleCommand;

  constructor(channelRuleStore?: DiscordChannelRuleStore) {
    this.channelRuleCommand = new DiscordChannelRuleCommand(channelRuleStore);
  }

  matchesModal(customId: string): boolean {
    return customId.startsWith(`${CHANNEL_RULE_MODAL_ID}:`);
  }

  async openEditor(interaction: DiscordChatInputInteraction): Promise<void> {
    const result = await this.channelRuleCommand.getRuleForEdit({
      inGuild: interaction.inGuild(),
      canUseApplicationCommands:
        interaction.memberPermissions?.has(PermissionFlagsBits.UseApplicationCommands) ?? false,
      guildId: interaction.guildId ?? undefined,
      channelId: interaction.channelId,
    });
    if (result.kind === "rejected") {
      await interaction.reply(
        createTextContainerMessage(RULE_EDIT_REJECTION_MESSAGES[result.reason], "danger"),
      );
      return;
    }

    const { modalId, inputId } = createChannelRuleComponentIds(interaction.id);
    const input = new TextInputBuilder()
      .setCustomId(inputId)
      .setLabel("この場所のルール")
      .setPlaceholder("このチャンネル／スレッドで守るルール")
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(false)
      .setMaxLength(4_000);
    if (result.rule) input.setValue(result.rule);

    const modal = new ModalBuilder()
      .setCustomId(modalId)
      .setTitle("ルールを編集（空欄で削除）")
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
    await interaction.showModal(modal);
  }

  async saveRule(interaction: DiscordModalSubmitInteraction): Promise<void> {
    const rule = interaction.fields.getTextInputValue(
      interaction.customId.replace(`${CHANNEL_RULE_MODAL_ID}:`, `${CHANNEL_RULE_INPUT_ID}:`),
    );
    const result = await this.channelRuleCommand.applyRuleEdit(
      {
        inGuild: interaction.inGuild(),
        canUseApplicationCommands:
          interaction.memberPermissions?.has(PermissionFlagsBits.UseApplicationCommands) ?? false,
        guildId: interaction.guildId ?? undefined,
        channelId: interaction.channelId ?? undefined,
      },
      rule,
    );
    if (result.kind === "rejected") {
      await interaction.reply(
        createTextContainerMessage(RULE_SUBMIT_REJECTION_MESSAGES[result.reason], "danger"),
      );
      return;
    }

    await interaction.reply(
      createTextContainerMessage(
        result.kind === "saved"
          ? "このチャンネル／スレッドのルールを保存しました。"
          : "このチャンネル／スレッドのルールを削除しました。",
        result.kind === "saved" ? "success" : "neutral",
      ),
    );
  }
}
