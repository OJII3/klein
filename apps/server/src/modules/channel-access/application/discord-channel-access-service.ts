import type { Logger } from "pino";

import {
  DiscordApprovalService,
  type DiscordApprovalButtonResult,
  type DiscordApprovalPresentation,
  type DiscordApprovalRequestOutcome,
} from "./discord-approval-service";
import type { DiscordApprovalNoticeOutcome } from "../domain/discord-approval-request";
import {
  DISCORD_CHANNEL_ACCESS_BUTTON_PREFIX,
  type DiscordChannelAccessRequest,
  type PendingDiscordAccessRequest,
} from "../domain/discord-access-request";
import type { DiscordApprovalRequestStore } from "../ports/discord-approval-request-store";
import type {
  DiscordAccessRuleStore,
  DiscordAccessRuleTarget,
} from "../ports/discord-access-rule-store";

export type DiscordChannelAccessButtonResult =
  DiscordApprovalButtonResult<PendingDiscordAccessRequest>;

export type DiscordChannelAccessRequestOutcome = DiscordApprovalRequestOutcome;

export type DiscordChannelAccessUpdateResult = "updated" | "failed";

export interface DiscordChannelAccessServiceDependencies {
  readonly accessRuleStore: Pick<DiscordAccessRuleStore, "setAccess" | "clearAccess">;
  readonly accessRequestStore: Pick<
    DiscordApprovalRequestStore<PendingDiscordAccessRequest>,
    "list" | "save" | "remove"
  >;
  readonly ownerUserId?: string;
  readonly logger?: Logger;
  readonly now?: () => number;
}

export class DiscordChannelAccessService {
  private readonly approval: DiscordApprovalService<PendingDiscordAccessRequest>;

  constructor(private readonly dependencies: DiscordChannelAccessServiceDependencies) {
    this.approval = new DiscordApprovalService({
      store: dependencies.accessRequestStore,
      buttonPrefix: DISCORD_CHANNEL_ACCESS_BUTTON_PREFIX,
      createRequest: (draft, requestId) => ({ ...draft, requestId }),
      ownerUserId: dependencies.ownerUserId,
      logger: dependencies.logger,
      now: dependencies.now,
      hooks: {
        onAllow: async (request) => {
          await dependencies.accessRuleStore.setAccess(
            {
              guildId: request.guildId,
              channelId: request.channelId,
              ...(request.threadId ? { threadId: request.threadId } : {}),
            },
            "allow",
          );
          return undefined;
        },
        onDeny: async (request) => {
          await dependencies.accessRuleStore.setAccess(
            {
              guildId: request.guildId,
              channelId: request.channelId,
              ...(request.threadId ? { threadId: request.threadId } : {}),
            },
            "deny",
          );
          return undefined;
        },
      },
    });
  }

  request(
    request: DiscordChannelAccessRequest,
    presentation: DiscordApprovalPresentation<PendingDiscordAccessRequest>,
  ): Promise<DiscordChannelAccessRequestOutcome> {
    return this.approval.request(request, presentation);
  }

  reconcile(presentation: DiscordApprovalPresentation<PendingDiscordAccessRequest>): Promise<void> {
    return this.approval.reconcile(presentation);
  }

  handleButton(button: {
    readonly customId: string;
    readonly userId: string;
  }): Promise<DiscordChannelAccessButtonResult> {
    return this.approval.handleButton(button);
  }

  cancelPending(
    location: { readonly guildId: string; readonly channelId: string; readonly threadId?: string },
    presentation: Pick<
      DiscordApprovalPresentation<PendingDiscordAccessRequest>,
      "updatePendingNotice"
    >,
    outcome?: DiscordApprovalNoticeOutcome,
  ): Promise<void> {
    return this.approval.cancelPending(location, presentation, outcome);
  }

  grant(
    target: DiscordAccessRuleTarget,
    presentation: Pick<
      DiscordApprovalPresentation<PendingDiscordAccessRequest>,
      "updatePendingNotice"
    >,
  ): Promise<DiscordChannelAccessUpdateResult> {
    return this.applyRuleChange(target, presentation, "allowed", () =>
      this.dependencies.accessRuleStore.setAccess(target, "allow"),
    );
  }

  deny(
    target: DiscordAccessRuleTarget,
    presentation: Pick<
      DiscordApprovalPresentation<PendingDiscordAccessRequest>,
      "updatePendingNotice"
    >,
  ): Promise<DiscordChannelAccessUpdateResult> {
    return this.applyRuleChange(target, presentation, "denied", () =>
      this.dependencies.accessRuleStore.setAccess(target, "deny"),
    );
  }

  reset(
    target: DiscordAccessRuleTarget,
    presentation: Pick<
      DiscordApprovalPresentation<PendingDiscordAccessRequest>,
      "updatePendingNotice"
    >,
  ): Promise<DiscordChannelAccessUpdateResult> {
    return this.applyRuleChange(target, presentation, "denied", () =>
      this.dependencies.accessRuleStore.clearAccess(target),
    );
  }

  private async applyRuleChange(
    target: DiscordAccessRuleTarget,
    presentation: Pick<
      DiscordApprovalPresentation<PendingDiscordAccessRequest>,
      "updatePendingNotice"
    >,
    pendingOutcome: DiscordApprovalNoticeOutcome,
    mutate: () => Promise<void>,
  ): Promise<DiscordChannelAccessUpdateResult> {
    try {
      await mutate();
    } catch (error) {
      this.dependencies.logger?.error(
        {
          err: error,
          event: "discord_channel_access_update_failed",
          guildId: target.guildId,
          channelId: target.channelId,
          threadId: target.threadId,
        },
        "Failed to update Discord channel access rule",
      );
      return "failed";
    }
    await this.approval.cancelPending(target, presentation, pendingOutcome);
    return "updated";
  }
}
