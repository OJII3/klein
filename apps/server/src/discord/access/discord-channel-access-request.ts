import type { Logger } from "pino";

import type {
  DiscordApprovalNoticeOutcome,
  DiscordApprovalRejection,
} from "@modules/channel-access/domain/discord-approval-request";
import {
  DISCORD_CHANNEL_ACCESS_BUTTON_PREFIX,
  type DiscordChannelAccessRequest,
  type PendingDiscordAccessRequest,
} from "@modules/channel-access/domain/discord-access-request";
import type { DiscordApprovalRequestStore } from "@modules/channel-access/ports/discord-approval-request-store";
import type {
  DiscordAccessRuleStore,
  DiscordAccessRuleTarget,
} from "@modules/channel-access/ports/discord-access-rule-store";
import {
  DiscordChannelAccessService,
  type DiscordChannelAccessRequestOutcome,
  type DiscordChannelAccessUpdateResult,
} from "@modules/channel-access/application/discord-channel-access-service";
import {
  DiscordApprovalRequester,
  type DiscordApprovalButtonInteraction,
  type DiscordApprovalClient,
  type DiscordApprovalMessages,
} from "./discord-approval-requester";
import {
  createEphemeralTextContainerMessage,
  createTextContainerMessage,
  type DiscordContainerMessage,
  type DiscordEphemeralContainerMessage,
} from "../discord-component-message";
import {
  resolveCommandLocation,
  type DiscordCommandLocationInteraction,
} from "../discord-interaction-location";

export type { DiscordChannelAccessRequest } from "@modules/channel-access/domain/discord-access-request";
export type DiscordChannelAccessButtonInteraction = DiscordApprovalButtonInteraction;
export type DiscordChannelAccessClient = DiscordApprovalClient;
export type {
  DiscordChannelAccessNoticeOutcome,
  DiscordChannelAccessRejection,
} from "@modules/channel-access/domain/discord-access-request";

export interface DiscordChannelAccessCommandInteraction extends DiscordCommandLocationInteraction {
  readonly guildId: string | null;
  readonly user: { readonly id: string; readonly bot: boolean };
  inGuild(): boolean;
  reply(options: DiscordEphemeralContainerMessage): Promise<unknown>;
  deferReply(options: { ephemeral: boolean }): Promise<unknown>;
  editReply(options: DiscordContainerMessage): Promise<unknown>;
  deleteReply(): Promise<void>;
}

const REJECTION_MESSAGES: Readonly<Record<DiscordApprovalRejection, string>> = {
  "owner-only": "この操作を実行できるのはオーナーだけです。",
  expired: "このリクエストは既に処理済みか、期限切れです。",
  "update-failed": "アクセスルールを更新できませんでした。",
  conflict: "このリクエストは他の操作と競合しました。",
};

const ACCESS_MESSAGES: DiscordApprovalMessages<PendingDiscordAccessRequest> = {
  pendingNotice: (request) => ({
    text: [
      "### 承認待ち",
      `<@${request.requesterUserId}> から、このチャンネルの許可リクエストがありました。`,
      "オーナーに確認しています。",
    ].join("\n"),
    tone: "warning",
  }),
  ownerRequest: (_request, location) => ({
    text: [
      "### チャンネルの許可リクエスト",
      ...location,
      "",
      "このチャンネルを許可しますか？",
    ].join("\n"),
    tone: "warning",
  }),
  decision: (_request, allowed, location) => ({
    text: [
      allowed ? "### 許可しました" : "### 拒否しました",
      ...location,
      "",
      allowed ? "このチャンネルを許可しました。" : "このチャンネルは許可しませんでした。",
    ].join("\n"),
    tone: allowed ? "success" : "danger",
  }),
  notice: (_request, outcome) => noticeFor(outcome),
  rejection: (reason) => REJECTION_MESSAGES[reason],
};

function noticeFor(outcome: DiscordApprovalNoticeOutcome): {
  text: string;
  tone: "success" | "warning" | "danger" | "neutral";
} {
  const notices = {
    allowed: {
      text: "### 許可されました\nこのチャンネルが許可されました。メンションまたは返信で話しかけられます。",
      tone: "success" as const,
    },
    denied: {
      text: "### 拒否されました\nこのチャンネルは許可されませんでした。",
      tone: "danger" as const,
    },
    expired: {
      text: "### 期限切れです\nこの承認リクエストは期限切れになりました。もう一度メンションするか /access allow を実行してください。",
      tone: "warning" as const,
    },
    "owner-unreachable": {
      text: "### 確認できませんでした\nオーナーに確認できなかったため、このチャンネルでは返信できません。",
      tone: "danger" as const,
    },
  };
  return notices[outcome];
}

export class DiscordChannelAccessRequester {
  private readonly service: DiscordChannelAccessService;
  private readonly approval: DiscordApprovalRequester<PendingDiscordAccessRequest>;

  constructor(
    client: DiscordApprovalClient,
    accessRuleStore: Pick<DiscordAccessRuleStore, "setAccess" | "clearAccess">,
    accessRequestStore: Pick<
      DiscordApprovalRequestStore<PendingDiscordAccessRequest>,
      "list" | "save" | "remove"
    >,
    ownerUserId: string | undefined,
    logger?: Logger,
  ) {
    this.service = new DiscordChannelAccessService({
      accessRuleStore,
      accessRequestStore,
      ownerUserId,
      logger,
    });
    this.approval = new DiscordApprovalRequester({
      client,
      service: this.service,
      messages: ACCESS_MESSAGES,
      buttonPrefix: DISCORD_CHANNEL_ACCESS_BUTTON_PREFIX,
      ownerUserId,
      logger,
    });
  }

  request(request: DiscordChannelAccessRequest): Promise<DiscordChannelAccessRequestOutcome> {
    return this.approval.request(request);
  }

  async requestFromInteraction(interaction: DiscordChannelAccessCommandInteraction): Promise<void> {
    const guildId = interaction.guildId;
    if (!interaction.inGuild() || !guildId) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "このコマンドはサーバー内でのみ使用できます。",
          "danger",
        ),
      );
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    const location = await resolveCommandLocation(interaction, guildId);
    const outcome = await this.request({
      ...location.target,
      pendingChannelId: location.pendingChannelId,
      ...(location.channelName ? { channelName: location.channelName } : {}),
      requesterUserId: interaction.user.id,
    });

    switch (outcome) {
      case "requested":
        await interaction.deleteReply();
        return;
      case "pending":
        await interaction.editReply(
          createTextContainerMessage("この場所の承認は既にオーナーに確認しています。", "warning"),
        );
        return;
      case "unavailable":
        await interaction.editReply(
          createTextContainerMessage("オーナーに確認できませんでした。", "danger"),
        );
        return;
    }
  }

  grant(target: DiscordAccessRuleTarget): Promise<DiscordChannelAccessUpdateResult> {
    return this.service.grant(target, this.approval);
  }

  deny(target: DiscordAccessRuleTarget): Promise<DiscordChannelAccessUpdateResult> {
    return this.service.deny(target, this.approval);
  }

  reset(target: DiscordAccessRuleTarget): Promise<DiscordChannelAccessUpdateResult> {
    return this.service.reset(target, this.approval);
  }

  cancelPending(
    location: DiscordAccessRuleTarget,
    outcome?: DiscordApprovalNoticeOutcome,
  ): Promise<void> {
    return this.approval.cancelPending(location, outcome);
  }

  handleButton(interaction: DiscordApprovalButtonInteraction): Promise<boolean> {
    return this.approval.handleButton(interaction);
  }

  reconcile(): Promise<void> {
    return this.approval.reconcile();
  }
}
