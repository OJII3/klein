import type { Logger } from "pino";

import {
  DiscordDmAccessService,
  type DiscordDmAccessButtonResult,
  type DiscordDmAccessRequestOutcome,
} from "@modules/channel-access/application/discord-dm-access-service";
import type {
  DiscordApprovalNoticeOutcome,
  DiscordApprovalRejection,
} from "@modules/channel-access/domain/discord-approval-request";
import {
  DISCORD_DM_ACCESS_BUTTON_PREFIX,
  type DiscordDmAccessRequest,
  type PendingDiscordDmAccessRequest,
} from "@modules/channel-access/domain/discord-dm-access-request";
import type { DiscordApprovalRequestStore } from "@modules/channel-access/ports/discord-approval-request-store";
import type { DiscordDmAccessStore } from "@modules/channel-access/ports/discord-dm-access-store";
import {
  DiscordApprovalRequester,
  type DiscordApprovalButtonInteraction,
  type DiscordApprovalClient,
  type DiscordApprovalMessages,
} from "./discord-approval-requester";

export type { DiscordDmAccessRequest } from "@modules/channel-access/domain/discord-dm-access-request";
export type DiscordDmAccessButtonInteraction = DiscordApprovalButtonInteraction;
export type DiscordDmAccessClient = DiscordApprovalClient;

const REJECTION_MESSAGES: Readonly<Record<DiscordApprovalRejection, string>> = {
  "owner-only": "この操作を実行できるのはオーナーだけです。",
  expired: "このリクエストは既に処理済みか、期限切れです。",
  "update-failed": "DM の許可状態を更新できませんでした。",
  conflict: "このリクエストは他の操作と競合しました。",
};

const DM_ACCESS_MESSAGES: DiscordApprovalMessages<PendingDiscordDmAccessRequest> = {
  pendingNotice: () => ({
    text: ["### 承認待ち", "オーナーに確認中です。", "許可されるまで返信できません。"].join("\n"),
    tone: "warning",
  }),
  ownerRequest: (request, location) => ({
    text: [
      "### DM の許可リクエスト",
      ...location,
      "",
      `${requesterLabel(request)} からの DM を許可しますか？`,
    ].join("\n"),
    tone: "warning",
  }),
  decision: (request, allowed, location) => ({
    text: [
      allowed ? "### 許可しました" : "### 拒否しました",
      ...location,
      "",
      allowed
        ? `${requesterLabel(request)} からの DM を許可しました。`
        : `${requesterLabel(request)} からの DM を拒否しました。`,
    ].join("\n"),
    tone: allowed ? "success" : "danger",
  }),
  notice: (_request, outcome) => noticeFor(outcome),
  rejection: (reason) => REJECTION_MESSAGES[reason],
};

function requesterLabel(request: PendingDiscordDmAccessRequest): string {
  const mention = `<@${request.requesterUserId}>`;
  return request.displayName ? `${request.displayName} (${mention})` : mention;
}

function noticeFor(outcome: DiscordApprovalNoticeOutcome): {
  text: string;
  tone: "success" | "warning" | "danger" | "neutral";
} {
  const notices = {
    allowed: {
      text: "### 許可されました\nオーナーが DM を許可しました。メッセージを送れます。",
      tone: "success" as const,
    },
    denied: {
      text: "### 拒否されました\nオーナーはこの DM を許可しませんでした。",
      tone: "danger" as const,
    },
    expired: {
      text: "### 期限切れです\nこの承認リクエストは期限切れになりました。もう一度 DM を送ると再確認します。",
      tone: "warning" as const,
    },
    "owner-unreachable": {
      text: "### 確認できませんでした\nオーナーに確認できなかったため、この DM には返信できません。",
      tone: "danger" as const,
    },
  };
  return notices[outcome];
}

export class DiscordDmAccessRequester {
  private readonly service: DiscordDmAccessService;
  private readonly approval: DiscordApprovalRequester<PendingDiscordDmAccessRequest>;

  constructor(
    client: DiscordApprovalClient,
    accessStore: Pick<DiscordDmAccessStore, "get" | "set">,
    requestStore: Pick<
      DiscordApprovalRequestStore<PendingDiscordDmAccessRequest>,
      "list" | "save" | "remove"
    >,
    ownerUserId: string | undefined,
    logger?: Logger,
  ) {
    this.service = new DiscordDmAccessService({
      accessStore,
      requestStore,
      ownerUserId,
      logger,
    });
    this.approval = new DiscordApprovalRequester({
      client,
      service: this.service,
      messages: DM_ACCESS_MESSAGES,
      buttonPrefix: DISCORD_DM_ACCESS_BUTTON_PREFIX,
      ownerUserId,
      logger,
    });
  }

  request(request: DiscordDmAccessRequest): Promise<DiscordDmAccessRequestOutcome> {
    return this.service.request(request, this.approval);
  }

  handleButton(interaction: DiscordDmAccessButtonInteraction): Promise<boolean> {
    return this.approval.handleButton(interaction);
  }

  cancelPending(
    location: { readonly channelId: string; readonly requesterUserId?: string },
    outcome?: DiscordApprovalNoticeOutcome,
  ): Promise<void> {
    return this.service.cancelPending(location, this.approval, outcome);
  }

  reconcile(): Promise<void> {
    return this.approval.reconcile();
  }
}

export type DiscordDmAccessRequestButtonResult = DiscordDmAccessButtonResult;
