import type { Logger } from "pino";

import {
  DiscordApprovalService,
  type DiscordApprovalButtonResult,
  type DiscordApprovalPresentation,
  type DiscordApprovalRequestOutcome,
} from "./discord-approval-service";
import {
  DISCORD_DM_ACCESS_BUTTON_PREFIX,
  type PendingDiscordDmAccessRequest,
} from "../domain/discord-dm-access-request";
import type {
  DiscordApprovalNoticeOutcome,
  DiscordApprovalRequestDraft,
} from "../domain/discord-approval-request";
import type { DiscordApprovalRequestStore } from "../ports/discord-approval-request-store";
import type { DiscordDmAccessStore } from "../ports/discord-dm-access-store";

export type DiscordDmAccessButtonResult =
  DiscordApprovalButtonResult<PendingDiscordDmAccessRequest>;

export type DiscordDmAccessRequestOutcome = DiscordApprovalRequestOutcome;

export interface DiscordDmAccessServiceDependencies {
  readonly accessStore: Pick<DiscordDmAccessStore, "get" | "set">;
  readonly requestStore: Pick<
    DiscordApprovalRequestStore<PendingDiscordDmAccessRequest>,
    "list" | "save" | "remove"
  >;
  readonly ownerUserId?: string;
  readonly logger?: Logger;
  readonly now?: () => number;
}

export class DiscordDmAccessService {
  private readonly approval: DiscordApprovalService<PendingDiscordDmAccessRequest>;

  constructor(private readonly dependencies: DiscordDmAccessServiceDependencies) {
    const currentTime = (): Date => new Date(dependencies.now?.() ?? Date.now());
    this.approval = new DiscordApprovalService({
      store: dependencies.requestStore,
      buttonPrefix: DISCORD_DM_ACCESS_BUTTON_PREFIX,
      createRequest: (draft, requestId) => ({ ...draft, requestId }),
      ownerUserId: dependencies.ownerUserId,
      logger: dependencies.logger,
      now: dependencies.now,
      hooks: {
        onAllow: async (request) => {
          await dependencies.accessStore.set(request.requesterUserId, "allow", currentTime());
          return undefined;
        },
        onDeny: async (request) => {
          await dependencies.accessStore.set(request.requesterUserId, "deny", currentTime());
          return undefined;
        },
      },
    });
  }

  async request(
    request: DiscordApprovalRequestDraft<PendingDiscordDmAccessRequest>,
    presentation: DiscordApprovalPresentation<PendingDiscordDmAccessRequest>,
  ): Promise<DiscordDmAccessRequestOutcome> {
    if (this.dependencies.accessStore.get(request.requesterUserId) === "deny") {
      return "unavailable";
    }
    return this.approval.request(request, presentation);
  }

  reconcile(
    presentation: DiscordApprovalPresentation<PendingDiscordDmAccessRequest>,
  ): Promise<void> {
    return this.approval.reconcile(presentation);
  }

  handleButton(button: {
    readonly customId: string;
    readonly userId: string;
  }): Promise<DiscordDmAccessButtonResult> {
    return this.approval.handleButton(button);
  }

  cancelPending(
    location: { readonly channelId: string; readonly requesterUserId?: string },
    presentation: Pick<
      DiscordApprovalPresentation<PendingDiscordDmAccessRequest>,
      "updatePendingNotice"
    >,
    outcome?: DiscordApprovalNoticeOutcome,
  ): Promise<void> {
    return this.approval.cancelPending(location, presentation, outcome);
  }
}
