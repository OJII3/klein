import type { Logger } from "pino";

import type {
  AuthRequestDraft,
  AuthRequestLifecycle,
  AuthRequestOutcome,
} from "@modules/auth-requests/ports/auth-request-service";
import type {
  SecretRequestDraft,
  SecretRequestLifecycle,
  SecretRequestOutcome,
} from "@modules/secrets/ports/secret-request-service";
import type { PendingDiscordChannelLinkRequest } from "@modules/channel-access/domain/discord-channel-link-request";
import type { PendingDiscordDmAccessRequest } from "@modules/channel-access/domain/discord-dm-access-request";
import type { DiscordAccessRequestStore } from "@modules/channel-access/ports/discord-access-request-store";
import type { DiscordAccessRuleStore } from "@modules/channel-access/ports/discord-access-rule-store";
import type { DiscordApprovalRequestStore } from "@modules/channel-access/ports/discord-approval-request-store";
import type { DiscordChannelLinkStore } from "@modules/channel-access/ports/discord-channel-link-store";
import type { DiscordDmAccessStore } from "@modules/channel-access/ports/discord-dm-access-store";
import { DiscordAuthRequestRequester } from "./access/discord-auth-request-requester";
import { DiscordChannelAccessRequester } from "./access/discord-channel-access-request";
import { DiscordChannelLinkRequester } from "./access/discord-channel-link-requester";
import type { DiscordChoiceRequester } from "./access/discord-choice-requester";
import {
  DiscordDmAccessRequester,
  type DiscordDmAccessRequest,
} from "./access/discord-dm-access-requester";
import type {
  DiscordServiceButtonInteraction,
  DiscordServiceClient,
  DiscordServiceInteraction,
} from "./discord-js-client-types";
import {
  DiscordSecretRequester,
  type DiscordSecretButtonInteraction,
} from "./access/discord-secret-requester";

export interface DiscordJsApprovalRequestersOptions {
  readonly client: DiscordServiceClient;
  readonly logger?: Logger;
  readonly ownerUserId?: string;
  readonly accessRuleStore?: DiscordAccessRuleStore;
  readonly accessRequestStore?: DiscordAccessRequestStore;
  readonly channelLinkStore?: DiscordChannelLinkStore;
  readonly channelLinkRequestStore?: Pick<
    DiscordApprovalRequestStore<PendingDiscordChannelLinkRequest>,
    "list" | "save" | "remove"
  >;
  readonly dmAccessStore?: Pick<DiscordDmAccessStore, "get" | "set">;
  readonly dmAccessRequestStore?: Pick<
    DiscordApprovalRequestStore<PendingDiscordDmAccessRequest>,
    "list" | "save" | "remove"
  >;
  readonly secrets?: SecretRequestLifecycle;
  readonly authRequests?: AuthRequestLifecycle;
}

function isButtonInteraction(
  interaction: DiscordServiceInteraction,
): interaction is DiscordServiceButtonInteraction {
  return (
    "isButton" in interaction &&
    typeof interaction.isButton === "function" &&
    interaction.isButton() &&
    "customId" in interaction &&
    "update" in interaction
  );
}

function isSecretButtonInteraction(
  interaction: DiscordServiceInteraction,
): interaction is DiscordServiceButtonInteraction & DiscordSecretButtonInteraction {
  return (
    isButtonInteraction(interaction) &&
    "showModal" in interaction &&
    typeof interaction.showModal === "function"
  );
}

export class DiscordJsApprovalRequesters {
  readonly channelAccess?: DiscordChannelAccessRequester;
  readonly channelLink?: DiscordChannelLinkRequester;
  readonly dmAccess?: DiscordDmAccessRequester;
  readonly secret?: DiscordSecretRequester;
  readonly auth?: DiscordAuthRequestRequester;

  constructor(options: DiscordJsApprovalRequestersOptions) {
    const { client, logger, ownerUserId } = options;
    this.channelAccess =
      options.accessRuleStore && options.accessRequestStore
        ? new DiscordChannelAccessRequester(
            client,
            options.accessRuleStore,
            options.accessRequestStore,
            ownerUserId,
            logger,
          )
        : undefined;
    this.channelLink =
      options.accessRuleStore && options.channelLinkStore && options.channelLinkRequestStore
        ? new DiscordChannelLinkRequester({
            client,
            accessRuleStore: options.accessRuleStore,
            linkStore: options.channelLinkStore,
            requestStore: options.channelLinkRequestStore,
            ownerUserId,
            selfUserId: () => client.user?.id,
            logger,
          })
        : undefined;
    this.dmAccess =
      options.dmAccessStore && options.dmAccessRequestStore
        ? new DiscordDmAccessRequester(
            client,
            options.dmAccessStore,
            options.dmAccessRequestStore,
            ownerUserId,
            logger,
          )
        : undefined;
    this.secret = options.secrets
      ? new DiscordSecretRequester({
          client,
          service: options.secrets,
          logger,
        })
      : undefined;
    this.auth = options.authRequests
      ? new DiscordAuthRequestRequester({
          client,
          service: options.authRequests,
          logger,
        })
      : undefined;
  }

  requestSecret(draft: SecretRequestDraft): Promise<SecretRequestOutcome> {
    if (!this.secret) return Promise.resolve({ kind: "unavailable" });
    return this.secret.requestSecret(draft);
  }

  requestAuth(draft: AuthRequestDraft): Promise<AuthRequestOutcome> {
    if (!this.auth) return Promise.resolve({ kind: "unavailable" });
    return this.auth.requestAuth(draft);
  }

  requestDmAccess(request: DiscordDmAccessRequest): Promise<unknown> {
    if (!this.dmAccess) return Promise.resolve("unavailable");
    return this.dmAccess.request(request);
  }

  async reconcileApprovals(): Promise<void> {
    await Promise.all([
      this.channelAccess?.reconcile(),
      this.channelLink?.reconcile(),
      this.dmAccess?.reconcile(),
    ]);
  }

  async handleButton(
    interaction: DiscordServiceInteraction,
    choiceRequester: DiscordChoiceRequester,
  ): Promise<boolean> {
    if (
      this.auth &&
      isButtonInteraction(interaction) &&
      (await this.auth.handleButton(interaction))
    ) {
      return true;
    }
    if (
      this.secret &&
      isSecretButtonInteraction(interaction) &&
      (await this.secret.handleButton(interaction))
    ) {
      return true;
    }
    if (isButtonInteraction(interaction) && (await choiceRequester.handleButton(interaction))) {
      return true;
    }
    if (
      this.dmAccess &&
      isButtonInteraction(interaction) &&
      (await this.dmAccess.handleButton(interaction))
    ) {
      return true;
    }
    if (
      this.channelAccess &&
      isButtonInteraction(interaction) &&
      (await this.channelAccess.handleButton(interaction))
    ) {
      return true;
    }
    if (
      this.channelLink &&
      isButtonInteraction(interaction) &&
      (await this.channelLink.handleButton(interaction))
    ) {
      return true;
    }
    return false;
  }
}
