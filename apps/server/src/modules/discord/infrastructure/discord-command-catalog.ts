import { PermissionFlagsBits, SlashCommandBuilder, type SharedSlashCommand } from "discord.js";

import { VOICE_COMMAND } from "./discord-voice-chat-controller";

const OPERATING_MODE_COMMAND = new SlashCommandBuilder()
  .setName("status")
  .setDescription("Botの稼働状態を変更します")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false)
  .addSubcommand((subcommand) => subcommand.setName("idle").setDescription("Botを一時停止します"))
  .addSubcommand((subcommand) => subcommand.setName("online").setDescription("Botを再開します"));
const CHANNEL_RULE_COMMAND = new SlashCommandBuilder()
  .setName("rule")
  .setDescription("このチャンネルまたはスレッドのルールを編集します")
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setDMPermission(false);
const ALLOWED_CHANNELS_COMMAND = new SlashCommandBuilder()
  .setName("channels")
  .setDescription("このサーバーで明示的に許可されたチャンネルとスレッドを表示します")
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setDMPermission(false);
const CHANNEL_LINK_COMMAND = new SlashCommandBuilder()
  .setName("link")
  .setDescription("この場所をあなたのチャンネルとして登録します")
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setDMPermission(false);
const CHANNEL_UNLINK_COMMAND = new SlashCommandBuilder()
  .setName("unlink")
  .setDescription("この場所のユーザーリンクを解除します")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setDMPermission(false);

export interface DiscordCommandCatalogOptions {
  readonly voiceChatEnabled: boolean;
}

export function createDiscordCommands(
  options: DiscordCommandCatalogOptions,
): readonly SharedSlashCommand[] {
  return [
    OPERATING_MODE_COMMAND,
    CHANNEL_RULE_COMMAND,
    ALLOWED_CHANNELS_COMMAND,
    CHANNEL_LINK_COMMAND,
    CHANNEL_UNLINK_COMMAND,
    ...(options.voiceChatEnabled ? [VOICE_COMMAND] : []),
  ];
}
