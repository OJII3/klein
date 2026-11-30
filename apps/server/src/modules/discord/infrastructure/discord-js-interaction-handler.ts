import {
  ActionRowBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type ApplicationCommandDataResolvable,
} from "discord.js";

import type { DiscordSecretRequester } from "../../secrets/infrastructure/discord-secret-requester";

import type { DiscordChannelAccessUpdateResult } from "../application/discord-channel-access-service";
import type { DiscordChannelUnlinkResult } from "../application/discord-channel-link-service";
import {
  buildAllowedDiscordChannelLines,
  buildDiscordChannelAccessStatusLines,
} from "../application/discord-channel-list";
import {
  DiscordChannelRuleCommand,
  type DiscordChannelRuleCommandRejection,
} from "../application/discord-channel-rule-command";
import {
  decideDiscordOperatingModeCommand,
  type DiscordOperatingModeCommandRejection,
} from "../application/discord-operating-mode-command";
import type { DiscordApprovalNoticeOutcome } from "../domain/discord-approval-request";
import type { DiscordOperatingMode } from "../domain/discord-operating-state";
import type { DiscordAccessPolicy } from "../domain/discord-access-policy";
import type {
  DiscordAccessRuleStore,
  DiscordAccessRuleTarget,
} from "../ports/discord-access-rule-store";
import type { DiscordChannelRuleStore } from "../ports/discord-channel-rule-store";
import { truncateTextLines } from "../domain/discord-text";
import {
  createEphemeralTextContainerMessage,
  createTextContainerMessage,
  type DiscordInteractionMessage,
} from "./discord-component-message";
import type { DiscordChannelAccessCommandInteraction } from "./discord-channel-access-request";
import type { DiscordChannelLink, DiscordChannelLinkTarget } from "../domain/discord-channel-link";
import type { DiscordChannelLinkCommandInteraction } from "./discord-channel-link-requester";
import { createDiscordCommands } from "./discord-command-catalog";
import { resolveCommandLocation } from "./discord-interaction-location";
import {
  DiscordVoiceChatController,
  type VoiceChatCommandInteraction,
} from "./discord-voice-chat-controller";

const CHANNEL_RULE_MODAL_ID = "channel-rule-edit";
const CHANNEL_RULE_INPUT_ID = "channel-rule";
const OPERATING_MODE_REJECTION_MESSAGES: Readonly<
  Record<DiscordOperatingModeCommandRejection, string>
> = {
  "guild-only": "このコマンドはサーバー内でのみ使用できます。",
  "missing-permission": "このコマンドを実行する権限がありません。",
};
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
 * Discord clients cache modal input values per custom id, even across channels and bots, until the
 * modal is submitted. Reusing a fixed id would show a rule from another channel after the modal was
 * dismissed, so every open gets its own id.
 */
function createChannelRuleComponentIds(nonce: string): { modalId: string; inputId: string } {
  return {
    modalId: `${CHANNEL_RULE_MODAL_ID}:${nonce}`,
    inputId: `${CHANNEL_RULE_INPUT_ID}:${nonce}`,
  };
}

export interface DiscordInteractionChannel {
  readonly id: string;
  readonly name?: string | null;
  readonly parentId?: string | null;
  isThread(): boolean;
}

export interface DiscordInteractionClient {
  readonly channels: {
    readonly cache: { get(id: string): DiscordInteractionChannel | undefined };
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

async function fetchChannelName(
  client: DiscordInteractionClient,
  channelId: string,
): Promise<string | undefined> {
  const cached = client.channels.cache.get(channelId);
  const channel = cached ?? (await client.channels.fetch(channelId).catch(() => null));
  if (!channel) return undefined;
  return "name" in channel && typeof channel.name === "string" && channel.name
    ? channel.name
    : undefined;
}

export class DiscordJsInteractionHandler {
  readonly commands: readonly ApplicationCommandDataResolvable[];
  private readonly channelRuleCommand: DiscordChannelRuleCommand;

  constructor(
    private readonly accessPolicy: DiscordAccessPolicy,
    private readonly setOperatingMode: (mode: DiscordOperatingMode) => void,
    private readonly voiceChatController?: DiscordVoiceChatController,
    channelRuleStore?: DiscordChannelRuleStore,
    private readonly accessRuleStore?: DiscordAccessRuleStore,
    private readonly channelLink?: DiscordChannelLinkCommand,
    private readonly secretRequester?: Pick<DiscordSecretRequester, "handleModalSubmit">,
    private readonly channelAccess?: DiscordChannelAccessCommand,
    private readonly ownerUserId?: string,
  ) {
    this.channelRuleCommand = new DiscordChannelRuleCommand(channelRuleStore);
    this.commands = createDiscordCommands({ voiceChatEnabled: voiceChatController !== undefined });
  }

  async handle(interaction: DiscordHandlerInteraction): Promise<void> {
    if (isModalSubmit(interaction)) {
      if (this.secretRequester && (await this.secretRequester.handleModalSubmit(interaction))) {
        return;
      }
      if (!interaction.customId.startsWith(`${CHANNEL_RULE_MODAL_ID}:`)) return;
      if (!(await this.canUseCommandsInChannel(interaction))) {
        await interaction.reply(
          createEphemeralTextContainerMessage(
            "このチャンネルではコマンドを利用できません。",
            "danger",
          ),
        );
        return;
      }
      await this.saveChannelRule(interaction);
      return;
    }
    if (!isChatInputCommand(interaction)) return;
    if (interaction.commandName === "access") {
      await this.handleAccessCommand(interaction);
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
      await this.openChannelRuleEditor(interaction);
      return;
    }

    if (interaction.commandName === "voice") {
      if (this.voiceChatController) {
        await this.voiceChatController.handleCommand(interaction);
      } else {
        await interaction.reply(
          createEphemeralTextContainerMessage(
            interaction.inGuild()
              ? "VC会話は無効です。"
              : "このコマンドはサーバー内でのみ使用できます。",
            "danger",
          ),
        );
      }
      return;
    }

    const subcommand =
      interaction.commandName === "status" ? interaction.options.getSubcommand() : undefined;
    if (subcommand === undefined) return;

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

  private isBotOwner(user: { readonly id: string; readonly bot: boolean }): boolean {
    return Boolean(this.ownerUserId && user.id === this.ownerUserId && !user.bot);
  }

  private async handleAccessCommand(interaction: DiscordChatInputInteraction): Promise<void> {
    if (!interaction.inGuild() || !interaction.guildId) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "このコマンドはサーバー内でのみ使用できます。",
          "danger",
        ),
      );
      return;
    }

    const guildId = interaction.guildId;
    const subcommand = interaction.options.getSubcommand();
    switch (subcommand) {
      case "status":
        await this.showAccessStatus(interaction, guildId);
        return;
      case "list":
        await this.listAllowedChannels(interaction, guildId);
        return;
      case "allow":
        await this.allowChannelAccess(interaction, guildId);
        return;
      case "deny":
        await this.denyChannelAccess(interaction, guildId);
        return;
      case "reset":
        await this.resetChannelAccess(interaction, guildId);
        return;
      case "link": {
        if (!this.channelLink) {
          await interaction.reply(
            createEphemeralTextContainerMessage("チャンネルのリンク操作は無効です。", "danger"),
          );
          return;
        }
        const linked = await this.channelLink.requestFromInteraction(interaction);
        if (linked) {
          await this.channelAccess?.cancelPending(linked, "allowed");
        }
        return;
      }
      case "unlink": {
        if (!this.channelLink) {
          await interaction.reply(
            createEphemeralTextContainerMessage("チャンネルのリンク操作は無効です。", "danger"),
          );
          return;
        }
        const unlinked = await this.channelLink.unlinkFromInteraction(interaction);
        if (unlinked) {
          await this.channelAccess?.cancelPending(unlinked, "denied");
        }
        return;
      }
      default:
        return;
    }
  }

  private async showAccessStatus(
    interaction: DiscordChatInputInteraction,
    guildId: string,
  ): Promise<void> {
    const location = await resolveCommandLocation(interaction, guildId);
    const lines = buildDiscordChannelAccessStatusLines(
      {
        guildId,
        channelId: location.target.channelId,
        ...(location.target.threadId ? { threadId: location.target.threadId } : {}),
        userId: interaction.user.id,
        userIsBot: interaction.user.bot,
      },
      {
        getGuildRule: (id) => this.accessRuleStore?.getGuildRule(id),
        resolveAccess: (target) => this.accessPolicy.resolveAccess(target),
        resolveChannelOwner: (target) => this.channelLink?.getLink({ guildId, ...target })?.userId,
      },
    );
    await interaction.reply(createEphemeralTextContainerMessage(truncateTextLines(lines)));
  }

  private async listAllowedChannels(
    interaction: DiscordChatInputInteraction,
    guildId: string,
  ): Promise<void> {
    const lines = await buildAllowedDiscordChannelLines(
      {
        guildId,
        userId: interaction.user.id,
        userIsBot: interaction.user.bot,
      },
      {
        getGuildRule: (id) => this.accessRuleStore?.getGuildRule(id),
        resolveAccess: (target) => this.accessPolicy.resolveAccess(target),
        resolveChannelName: (id) => fetchChannelName(interaction.client, id),
        resolveChannelOwner: (target) => this.channelLink?.getLink({ guildId, ...target })?.userId,
        listChannelLinks: (id) => this.channelLink?.listLinks(id) ?? [],
      },
    );

    await interaction.reply(createEphemeralTextContainerMessage(truncateTextLines(lines)));
  }

  private async allowChannelAccess(
    interaction: DiscordChatInputInteraction,
    guildId: string,
  ): Promise<void> {
    const location = await resolveCommandLocation(interaction, guildId);

    if (this.isBotOwner(interaction.user)) {
      const ruleStore = this.accessRuleStore;
      if (!ruleStore) {
        await interaction.reply(
          createEphemeralTextContainerMessage("アクセスルールの更新は無効です。", "danger"),
        );
        return;
      }

      const result = this.channelAccess
        ? await this.channelAccess.grant(location.target)
        : await this.applyDirectRuleUpdate(() => ruleStore.setAccess(location.target, "allow"));
      if (result === "failed") {
        await interaction.reply(
          createEphemeralTextContainerMessage("アクセスルールを更新できませんでした。", "danger"),
        );
        return;
      }

      const existingLink = this.channelLink?.getLink(location.target);
      await interaction.reply(
        createTextContainerMessage(
          existingLink
            ? `この場所へのアクセスを許可しました（現在 <@${existingLink.userId}> にリンクされています）。`
            : "この場所へのアクセスを許可しました。",
          "success",
        ),
      );
      return;
    }

    const currentAccess = this.accessPolicy.resolveAccess({
      ...location.target,
      userId: interaction.user.id,
      userIsBot: interaction.user.bot,
    });
    if (currentAccess !== "deny") {
      await interaction.reply(
        createEphemeralTextContainerMessage("この場所は既に許可されています。", "warning"),
      );
      return;
    }

    if (!this.channelAccess) {
      await interaction.reply(
        createEphemeralTextContainerMessage("アクセスリクエストは無効です。", "danger"),
      );
      return;
    }

    await this.channelAccess.requestFromInteraction(interaction);
  }

  private async denyChannelAccess(
    interaction: DiscordChatInputInteraction,
    guildId: string,
  ): Promise<void> {
    if (!this.isBotOwner(interaction.user)) {
      await interaction.reply(
        createEphemeralTextContainerMessage("この操作を実行できるのはオーナーだけです。", "danger"),
      );
      return;
    }

    const ruleStore = this.accessRuleStore;
    if (!ruleStore) {
      await interaction.reply(
        createEphemeralTextContainerMessage("アクセスルールの更新は無効です。", "danger"),
      );
      return;
    }

    const location = await resolveCommandLocation(interaction, guildId);
    const existingLink = this.channelLink?.getLink(location.target);
    if (existingLink && this.channelLink) {
      const unlinkResult = await this.channelLink.unlinkTarget(location.target);
      if (unlinkResult.kind === "failed") {
        await interaction.reply(
          createEphemeralTextContainerMessage(
            "リンクを解除できなかったため、拒否に変更できませんでした。",
            "danger",
          ),
        );
        return;
      }
    }

    const result = this.channelAccess
      ? await this.channelAccess.deny(location.target)
      : await this.applyDirectRuleUpdate(() => ruleStore.setAccess(location.target, "deny"));
    if (result === "failed") {
      await interaction.reply(
        createEphemeralTextContainerMessage("アクセスルールを更新できませんでした。", "danger"),
      );
      return;
    }

    await interaction.reply(
      createTextContainerMessage(
        existingLink
          ? `この場所へのアクセスを拒否し、<@${existingLink.userId}> のリンクを解除しました。`
          : "この場所へのアクセスを拒否しました。",
        "success",
      ),
    );
  }

  private async resetChannelAccess(
    interaction: DiscordChatInputInteraction,
    guildId: string,
  ): Promise<void> {
    if (!this.isBotOwner(interaction.user)) {
      await interaction.reply(
        createEphemeralTextContainerMessage("この操作を実行できるのはオーナーだけです。", "danger"),
      );
      return;
    }

    const ruleStore = this.accessRuleStore;
    if (!ruleStore) {
      await interaction.reply(
        createEphemeralTextContainerMessage("アクセスルールの更新は無効です。", "danger"),
      );
      return;
    }

    const location = await resolveCommandLocation(interaction, guildId);
    const result = this.channelAccess
      ? await this.channelAccess.reset(location.target)
      : await this.applyDirectRuleUpdate(() => ruleStore.clearAccess(location.target));
    if (result === "failed") {
      await interaction.reply(
        createEphemeralTextContainerMessage("アクセスルールを更新できませんでした。", "danger"),
      );
      return;
    }

    const existingLink = this.channelLink?.getLink(location.target);
    await interaction.reply(
      createTextContainerMessage(
        existingLink
          ? `この場所の個別アクセスルールをリセットしました（現在 <@${existingLink.userId}> にリンクされているため、リンク解除には /access unlink を使用してください）。`
          : "この場所の個別アクセスルールをリセットしました。",
        "success",
      ),
    );
  }

  private async applyDirectRuleUpdate(
    mutate: () => Promise<void>,
  ): Promise<DiscordChannelAccessUpdateResult> {
    try {
      await mutate();
      return "updated";
    } catch {
      return "failed";
    }
  }

  private async openChannelRuleEditor(interaction: DiscordChatInputInteraction): Promise<void> {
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

  private async saveChannelRule(interaction: DiscordModalSubmitInteraction): Promise<void> {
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
