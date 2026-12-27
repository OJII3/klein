import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordAccessRuleStore } from "@modules/channel-access/ports/discord-access-rule-store";
import {
  buildAllowedDiscordChannelLines,
  buildDiscordChannelAccessStatusLines,
} from "@modules/channel-access/application/discord-channel-list";
import { truncateTextLines } from "@modules/discord/application/truncate-text-lines";
import {
  createEphemeralTextContainerMessage,
  createTextContainerMessage,
} from "../discord-component-message";
import type { DiscordChannelAccessUpdateResult } from "@modules/channel-access/application/discord-channel-access-service";
import { resolveCommandLocation } from "../discord-interaction-location";
import type {
  DiscordChannelAccessCommand,
  DiscordChannelLinkCommand,
  DiscordChatInputInteraction,
} from "../discord-js-interaction-types";

export interface DiscordAccessCommandHandlerOptions {
  readonly accessPolicy: DiscordAccessPolicy;
  readonly accessRuleStore?: DiscordAccessRuleStore;
  readonly channelLink?: DiscordChannelLinkCommand;
  readonly channelAccess?: DiscordChannelAccessCommand;
  readonly ownerUserId?: string;
}

export class DiscordAccessCommandHandler {
  private readonly accessPolicy: DiscordAccessPolicy;
  private readonly accessRuleStore?: DiscordAccessRuleStore;
  private readonly channelLink?: DiscordChannelLinkCommand;
  private readonly channelAccess?: DiscordChannelAccessCommand;
  private readonly ownerUserId?: string;

  constructor(options: DiscordAccessCommandHandlerOptions) {
    this.accessPolicy = options.accessPolicy;
    this.accessRuleStore = options.accessRuleStore;
    this.channelLink = options.channelLink;
    this.channelAccess = options.channelAccess;
    this.ownerUserId = options.ownerUserId;
  }

  async handle(interaction: DiscordChatInputInteraction): Promise<void> {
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
    const lines = buildAllowedDiscordChannelLines(
      {
        guildId,
        userId: interaction.user.id,
        userIsBot: interaction.user.bot,
      },
      {
        getGuildRule: (id) => this.accessRuleStore?.getGuildRule(id),
        resolveAccess: (target) => this.accessPolicy.resolveAccess(target),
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

  private isBotOwner(user: { readonly id: string; readonly bot: boolean }): boolean {
    return Boolean(this.ownerUserId && user.id === this.ownerUserId && !user.bot);
  }
}
