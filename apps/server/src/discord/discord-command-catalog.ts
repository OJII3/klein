import { PermissionFlagsBits, SlashCommandBuilder, type SharedSlashCommand } from "discord.js";

import { VOICE_COMMAND } from "./voice/discord-voice-chat-controller";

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
const ACCESS_COMMAND = new SlashCommandBuilder()
  .setName("access")
  .setDescription("チャンネルへのアクセス権とリンクを管理します")
  .setDefaultMemberPermissions(PermissionFlagsBits.UseApplicationCommands)
  .setDMPermission(false)
  .addSubcommand((subcommand) =>
    subcommand.setName("status").setDescription("この場所のアクセス状態を表示します"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("list")
      .setDescription("このサーバーで許可されたチャンネルとスレッドを表示します"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("allow")
      .setDescription("この場所へのアクセスを許可（またはリクエスト）します"),
  )
  .addSubcommand((subcommand) =>
    subcommand.setName("deny").setDescription("この場所へのアクセスを拒否します"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("reset")
      .setDescription("この場所の個別アクセスルールを解除し、親の設定に戻します"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("link")
      .setDescription("この場所を専用チャンネルとして登録（またはリクエスト）します")
      .addUserOption((option) =>
        option
          .setName("user")
          .setDescription("登録するユーザー（他ユーザーとこの Bot の指定はオーナーのみ）")
          .setRequired(false),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("unlink")
      .setDescription("この場所のユーザーリンクを解除し、アクセスルールをリセットします"),
  );

export interface DiscordCommandCatalogOptions {
  readonly voiceChatEnabled: boolean;
}

export function createDiscordCommands(
  options: DiscordCommandCatalogOptions,
): readonly SharedSlashCommand[] {
  return [
    OPERATING_MODE_COMMAND,
    CHANNEL_RULE_COMMAND,
    ACCESS_COMMAND,
    ...(options.voiceChatEnabled ? [VOICE_COMMAND] : []),
  ];
}
