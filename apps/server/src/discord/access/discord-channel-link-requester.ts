import type { Logger } from "pino";

import {
  DiscordChannelLinkService,
  type DiscordChannelUnlinkResult,
} from "@modules/channel-access/application/discord-channel-link-service";
import type { DiscordApprovalNoticeOutcome } from "@modules/channel-access/domain/discord-approval-request";
import type {
  DiscordChannelLink,
  DiscordChannelLinkTarget,
} from "@modules/channel-access/domain/discord-channel-link";
import {
  DISCORD_CHANNEL_LINK_BUTTON_PREFIX,
  type DiscordChannelLinkRequest,
  type PendingDiscordChannelLinkRequest,
} from "@modules/channel-access/domain/discord-channel-link-request";
import type { DiscordApprovalRequestStore } from "@modules/channel-access/ports/discord-approval-request-store";
import type { DiscordAccessRuleStore } from "@modules/channel-access/ports/discord-access-rule-store";
import type { DiscordChannelLinkStore } from "@modules/channel-access/ports/discord-channel-link-store";
import {
  DiscordApprovalRequester,
  type DiscordApprovalButtonInteraction,
  type DiscordApprovalClient,
  type DiscordApprovalMessage,
  type DiscordApprovalMessages,
} from "./discord-approval-requester";
import {
  createEphemeralTextContainerMessage,
  createTextContainerMessage,
  type DiscordContainerMessage,
  type DiscordInteractionMessage,
} from "../discord-component-message";
import {
  resolveCommandLocation,
  type DiscordCommandChannel,
  type DiscordCommandLocationInteraction,
} from "../discord-interaction-location";

export type DiscordChannelLinkChannel = DiscordCommandChannel;

export interface DiscordChannelLinkCommandInteraction extends DiscordCommandLocationInteraction {
  readonly guildId: string | null;
  readonly user: { readonly id: string; readonly bot: boolean };
  readonly options?: {
    getUser?(name: string): { readonly id: string; readonly bot: boolean } | null;
  };
  inGuild(): boolean;
  reply(options: DiscordInteractionMessage): Promise<unknown>;
  deferReply(options: { ephemeral: boolean }): Promise<unknown>;
  editReply(options: DiscordContainerMessage): Promise<unknown>;
  deleteReply(): Promise<void>;
}

const LINK_MESSAGES: DiscordApprovalMessages<PendingDiscordChannelLinkRequest> = {
  pendingNotice: (request) => ({
    text: [
      "### 承認待ち",
      `<@${request.requesterUserId}> から、この場所を自分のチャンネルとして登録するリクエストがありました。`,
      "オーナーに確認しています。",
    ].join("\n"),
    tone: "warning",
  }),
  ownerRequest: (request, location) => ({
    text: [
      "### チャンネルの登録リクエスト",
      ...location,
      "",
      `<@${request.requesterUserId}> のチャンネルとして登録しますか？`,
    ].join("\n"),
    tone: "warning",
  }),
  decision: (request, allowed, location) => ({
    text: [
      allowed ? "### 登録しました" : "### 登録しませんでした",
      ...location,
      "",
      allowed
        ? `このチャンネルを <@${request.requesterUserId}> のチャンネルとして登録しました。`
        : `このチャンネルを <@${request.requesterUserId}> のチャンネルとして登録しませんでした。`,
    ].join("\n"),
    tone: allowed ? "success" : "danger",
  }),
  notice: (request, outcome) => linkNotice(request, outcome),
  rejection: (reason) => {
    const messages = {
      "owner-only": "この操作を実行できるのはオーナーだけです。",
      expired: "このリクエストは既に処理済みか、期限切れです。",
      "update-failed": "チャンネルのリンクを更新できませんでした。",
      conflict: "この場所は既に別のユーザーにリンクされています。",
    };
    return messages[reason];
  },
};

function linkNotice(
  request: PendingDiscordChannelLinkRequest,
  outcome: DiscordApprovalNoticeOutcome,
): DiscordApprovalMessage {
  if (outcome === "owner-unreachable") {
    return {
      text: "### 確認できませんでした\nオーナーに確認できなかったため、このチャンネルは登録されませんでした。",
      tone: "danger",
    };
  }
  if (outcome === "expired") {
    return {
      text: "### 期限切れです\nこの承認リクエストは期限切れになりました。もう一度 /access link を実行してください。",
      tone: "warning",
    };
  }
  const user = `<@${request.requesterUserId}>`;
  return outcome === "allowed"
    ? {
        text: `### 登録されました\nこのチャンネルは ${user} のチャンネルとして登録されました。`,
        tone: "success",
      }
    : {
        text: `### 登録されませんでした\nこのチャンネルは ${user} のチャンネルとして登録されませんでした。`,
        tone: "danger",
      };
}

export interface DiscordChannelLinkRequesterDependencies {
  readonly client: DiscordApprovalClient;
  readonly accessRuleStore: Pick<DiscordAccessRuleStore, "setAccess" | "clearAccess">;
  readonly linkStore: DiscordChannelLinkStore;
  readonly requestStore: Pick<
    DiscordApprovalRequestStore<PendingDiscordChannelLinkRequest>,
    "list" | "save" | "remove"
  >;
  readonly ownerUserId?: string;
  readonly selfUserId?: () => string | undefined;
  readonly logger?: Logger;
}

export class DiscordChannelLinkRequester {
  private readonly approval: DiscordApprovalRequester<PendingDiscordChannelLinkRequest>;
  private readonly service: DiscordChannelLinkService;

  constructor(private readonly dependencies: DiscordChannelLinkRequesterDependencies) {
    this.service = new DiscordChannelLinkService({
      accessRuleStore: dependencies.accessRuleStore,
      linkStore: dependencies.linkStore,
      requestStore: dependencies.requestStore,
      ownerUserId: dependencies.ownerUserId,
      logger: dependencies.logger,
    });
    this.approval = new DiscordApprovalRequester({
      client: dependencies.client,
      service: this.service,
      messages: LINK_MESSAGES,
      buttonPrefix: DISCORD_CHANNEL_LINK_BUTTON_PREFIX,
      ownerUserId: dependencies.ownerUserId,
      logger: dependencies.logger,
    });
  }

  getLink(target: DiscordChannelLinkTarget): DiscordChannelLink | undefined {
    return this.dependencies.linkStore.getLink(target);
  }

  listLinks(guildId: string): readonly DiscordChannelLink[] {
    return this.dependencies.linkStore.listLinks(guildId);
  }

  handleButton(interaction: DiscordApprovalButtonInteraction): Promise<boolean> {
    return this.approval.handleButton(interaction);
  }

  reconcile(): Promise<void> {
    return this.approval.reconcile();
  }

  unlinkTarget(target: DiscordChannelLinkTarget): Promise<DiscordChannelUnlinkResult> {
    return this.service.unlink(target, this.approval);
  }

  async requestFromInteraction(
    interaction: DiscordChannelLinkCommandInteraction,
  ): Promise<DiscordChannelLinkTarget | undefined> {
    const guildId = interaction.guildId;
    if (!interaction.inGuild() || !guildId) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "このコマンドはサーバー内でのみ使用できます。",
          "danger",
        ),
      );
      return undefined;
    }

    const targetUser = interaction.options?.getUser?.("user") ?? interaction.user;
    const isOwner = Boolean(
      this.dependencies.ownerUserId &&
      interaction.user.id === this.dependencies.ownerUserId &&
      !interaction.user.bot,
    );

    if (targetUser.id !== interaction.user.id && !isOwner) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "他のユーザーのチャンネルを登録できるのはオーナーだけです。",
          "danger",
        ),
      );
      return undefined;
    }

    if (targetUser.bot && targetUser.id !== this.dependencies.selfUserId?.()) {
      await interaction.reply(
        createEphemeralTextContainerMessage("Bot はチャンネルにリンクできません。", "danger"),
      );
      return undefined;
    }

    if (isOwner) {
      const location = await resolveCommandLocation(interaction, guildId);
      const result = await this.service.link(location.target, targetUser.id, this.approval);
      switch (result.kind) {
        case "linked":
          await interaction.reply(
            createTextContainerMessage(
              `この場所を <@${targetUser.id}> のチャンネルとして登録しました。`,
              "success",
            ),
          );
          return location.target;
        case "already-linked":
          await interaction.reply(
            createEphemeralTextContainerMessage(
              targetUser.id === interaction.user.id
                ? "この場所は既にあなたのチャンネルとして登録されています。"
                : `この場所は既に <@${targetUser.id}> のチャンネルとして登録されています。`,
              "warning",
            ),
          );
          return undefined;
        case "conflict":
          await interaction.reply(
            createEphemeralTextContainerMessage(
              `この場所は既に <@${result.link.userId}> のチャンネルとして登録されています。解除はオーナーが /access unlink で行えます。`,
              "warning",
            ),
          );
          return undefined;
        case "failed":
          await interaction.reply(
            createEphemeralTextContainerMessage("チャンネルを登録できませんでした。", "danger"),
          );
          return undefined;
      }
    }

    await interaction.deferReply({ ephemeral: true });

    const location = await resolveCommandLocation(interaction, guildId);
    const existing = this.dependencies.linkStore.getLink(location.target);
    if (existing) {
      const text =
        existing.userId === interaction.user.id
          ? "この場所は既にあなたのチャンネルとして登録されています。"
          : `この場所は既に <@${existing.userId}> のチャンネルとして登録されています。解除はオーナーが /access unlink で行えます。`;
      await interaction.editReply(createTextContainerMessage(text, "warning"));
      return undefined;
    }

    const outcome = await this.service.request(
      {
        ...location.target,
        pendingChannelId: location.pendingChannelId,
        ...(location.channelName ? { channelName: location.channelName } : {}),
        requesterUserId: interaction.user.id,
      } satisfies DiscordChannelLinkRequest,
      this.approval,
    );

    switch (outcome) {
      case "requested":
        // Why: The pending notice in the channel already tells the requester what happens next.
        await interaction.deleteReply();
        return undefined;
      case "pending":
        await interaction.editReply(
          createTextContainerMessage("この場所の承認は既にオーナーに確認しています。", "warning"),
        );
        return undefined;
      case "unavailable":
        await interaction.editReply(
          createTextContainerMessage("オーナーに確認できませんでした。", "danger"),
        );
        return undefined;
    }
    return undefined;
  }

  async unlinkFromInteraction(
    interaction: DiscordChannelLinkCommandInteraction,
  ): Promise<DiscordChannelLinkTarget | undefined> {
    const guildId = interaction.guildId;
    if (!interaction.inGuild() || !guildId) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "このコマンドはサーバー内でのみ使用できます。",
          "danger",
        ),
      );
      return undefined;
    }

    if (!this.dependencies.ownerUserId || interaction.user.id !== this.dependencies.ownerUserId) {
      await interaction.reply(
        createEphemeralTextContainerMessage("この操作を実行できるのはオーナーだけです。", "danger"),
      );
      return undefined;
    }

    const location = await resolveCommandLocation(interaction, guildId);
    const result = await this.service.unlink(location.target, this.approval);
    switch (result.kind) {
      case "unlinked":
        await interaction.reply(
          createTextContainerMessage(
            "この場所のリンクを解除し、アクセスルールをリセットしました。",
            "success",
          ),
        );
        return location.target;
      case "not-linked":
        await interaction.reply(
          createEphemeralTextContainerMessage("この場所はリンクされていません。", "warning"),
        );
        return undefined;
      case "failed":
        await interaction.reply(
          createEphemeralTextContainerMessage("リンクを解除できませんでした。", "danger"),
        );
        return undefined;
    }
    return undefined;
  }
}
