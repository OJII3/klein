import { PermissionFlagsBits } from "discord.js";

import {
  decideDiscordOperatingModeCommand,
  type DiscordOperatingModeCommandRejection,
} from "@modules/discord/application/discord-operating-mode-command";
import type { DiscordOperatingMode } from "@modules/discord/domain/discord-operating-state";
import {
  createEphemeralTextContainerMessage,
  createTextContainerMessage,
} from "./discord-component-message";
import type { DiscordChatInputInteraction } from "./discord-js-interaction-types";

const OPERATING_MODE_REJECTION_MESSAGES: Readonly<
  Record<DiscordOperatingModeCommandRejection, string>
> = {
  "guild-only": "このコマンドはサーバー内でのみ使用できます。",
  "missing-permission": "このコマンドを実行する権限がありません。",
};

export class DiscordStatusCommandHandler {
  constructor(private readonly setOperatingMode: (mode: DiscordOperatingMode) => void) {}

  async handle(interaction: DiscordChatInputInteraction): Promise<void> {
    if (interaction.commandName !== "status") return;
    const subcommand = interaction.options.getSubcommand();

    const result = decideDiscordOperatingModeCommand({
      subcommand,
      inGuild: interaction.inGuild(),
      canManageGuild: interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false,
    });
    switch (result.kind) {
      case "ignored":
        return;
      case "rejected":
        await interaction.reply(
          createEphemeralTextContainerMessage(
            OPERATING_MODE_REJECTION_MESSAGES[result.reason],
            "danger",
          ),
        );
        return;
      case "changed":
        this.setOperatingMode(result.mode);
        await interaction.reply(
          createTextContainerMessage(
            result.mode === "active" ? "Botを再開しました。" : "Botを一時停止しました。",
          ),
        );
        return;
    }
  }
}
