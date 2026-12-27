import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import type { Logger } from "pino";

import type {
  AuthRequest,
  AuthRequestDecisionOutcome,
  AuthRequestDraft,
  AuthRequestIntake,
  AuthRequestLifecycle,
  AuthRequestOutcome,
  AuthVerification,
} from "@modules/auth-requests/ports/auth-request-service";
import {
  createEphemeralTextContainerMessage,
  createTextContainer,
  createTextContainerMessage,
  type DiscordContainerMessage,
  type DiscordEphemeralContainerMessage,
  type DiscordMessageTone,
} from "../discord-component-message";

const AUTH_BUTTON_PREFIX = "klein-auth";

type AuthButtonAction = "done" | "cancel" | "verify" | "skip";

export interface DiscordAuthButtonInteraction {
  readonly customId: string;
  readonly user: { readonly id: string };
  deferUpdate(): Promise<unknown>;
  editReply(options: DiscordContainerMessage): Promise<unknown>;
  reply(options: DiscordEphemeralContainerMessage): Promise<unknown>;
  update(options: DiscordContainerMessage): Promise<unknown>;
}

export interface DiscordAuthClient {
  readonly channels: { fetch(id: string): Promise<unknown> };
  readonly users: {
    fetch(id: string): Promise<{
      send(payload: DiscordContainerMessage): Promise<unknown>;
    }>;
  };
}

export interface DiscordAuthRequestRequesterDependencies {
  readonly client: DiscordAuthClient;
  readonly service: AuthRequestLifecycle;
  readonly logger?: Logger;
}

interface SendableMessage {
  readonly id: string;
  readonly channelId: string;
}

interface FetchableMessageChannel {
  readonly messages: { fetch(messageId: string): Promise<unknown> };
}

interface EditableMessage {
  edit(payload: DiscordContainerMessage): Promise<unknown>;
}

/**
 * Security: the link and code go only to the linked user's direct messages, so
 * they never appear in the conversation channel where others can read them.
 */
export class DiscordAuthRequestRequester implements AuthRequestIntake {
  constructor(private readonly dependencies: DiscordAuthRequestRequesterDependencies) {}

  async requestAuth(draft: AuthRequestDraft): Promise<AuthRequestOutcome> {
    const creation = await this.dependencies.service.createPending(draft);
    if (creation.kind === "invalid") return creation;
    if (creation.kind === "pending" && creation.request.dmMessageId) return creation;

    // Why: a pending request without a message came from a failed delivery.
    const delivered = await this.deliver(creation.request);
    return delivered ? { kind: "requested", request: creation.request } : { kind: "unavailable" };
  }

  async handleButton(interaction: DiscordAuthButtonInteraction): Promise<boolean> {
    const parsed = parseButtonId(interaction.customId);
    if (!parsed) return false;

    const lookup = await this.dependencies.service.lookupPending(parsed.requestId);
    if (lookup.kind !== "pending") {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "この認証のお願いは期限切れか、既に処理済みです。",
          "warning",
        ),
      );
      return true;
    }
    if (lookup.request.userId !== interaction.user.id) {
      await interaction.reply(
        createEphemeralTextContainerMessage(
          "この認証のお願いを操作できるのは、依頼された本人だけです。",
          "danger",
        ),
      );
      return true;
    }

    const acknowledged =
      parsed.action === "cancel" ? false : await this.acknowledge(interaction, parsed.requestId);
    let outcome: AuthRequestDecisionOutcome;
    try {
      outcome =
        parsed.action === "verify" || parsed.action === "skip"
          ? await this.dependencies.service.decideVerification(
              parsed.requestId,
              interaction.user.id,
              parsed.action === "verify" ? "run" : "skip",
            )
          : await this.dependencies.service.decide(
              parsed.requestId,
              interaction.user.id,
              parsed.action === "done" ? "confirmed" : "cancelled",
            );
    } catch (error) {
      this.dependencies.logger?.error(
        { err: error, event: "auth_request_decide_failed", requestId: parsed.requestId },
        "Failed to resolve an auth request",
      );
      await this.respond(
        interaction,
        acknowledged,
        "### 記録できませんでした\n時間を置いてもう一度お試しください。",
        "danger",
      );
      return true;
    }

    switch (outcome.kind) {
      case "verification-required":
        await this.respond(
          interaction,
          acknowledged,
          "完了を受け付けました。DMで確認コマンドを実行するか選んでください。",
          "neutral",
        );
        await this.updateDirectMessagePayload(
          lookup.request,
          createVerificationApprovalMessage(lookup.request),
        );
        return true;
      case "confirmed": {
        // Why: 完了 only proves the button press, so the wording follows the verification result.
        const wording = confirmedWording(outcome.verification);
        await this.respond(interaction, acknowledged, wording.reply, wording.tone);
        await this.updateDirectMessage(lookup.request, wording.directMessage, wording.tone);
        return true;
      }
      case "cancelled":
        await this.respond(
          interaction,
          acknowledged,
          "認証のお願いをキャンセルしました。",
          "warning",
        );
        await this.updateDirectMessage(
          lookup.request,
          "### キャンセルしました\nこの認証のお願いはキャンセルされました。",
          "warning",
        );
        return true;
      case "expired":
      case "missing":
        await this.respond(
          interaction,
          acknowledged,
          "この認証のお願いは期限切れか、既に処理済みです。",
          "danger",
        );
        await this.updateDirectMessage(
          lookup.request,
          "### 期限切れ\nこの認証のお願いは期限切れか、既に処理済みです。",
          "danger",
        );
        return true;
      case "forbidden":
        await this.respond(
          interaction,
          acknowledged,
          "この認証のお願いを操作できるのは、依頼された本人だけです。",
          "danger",
        );
        return true;
    }
    throw new Error("Unhandled auth request decision outcome.");
  }

  private async acknowledge(
    interaction: DiscordAuthButtonInteraction,
    requestId: string,
  ): Promise<boolean> {
    try {
      await interaction.deferUpdate();
      return true;
    } catch (error) {
      this.dependencies.logger?.warn(
        { err: error, event: "auth_request_defer_failed", requestId },
        "Failed to acknowledge an auth request button",
      );
      return false;
    }
  }

  private async respond(
    interaction: DiscordAuthButtonInteraction,
    acknowledged: boolean,
    text: string,
    tone: DiscordMessageTone,
  ): Promise<void> {
    if (acknowledged) {
      await interaction.editReply(createTextContainerMessage(text, tone));
      return;
    }
    await interaction.reply(createEphemeralTextContainerMessage(text, tone));
  }

  private async deliver(request: AuthRequest): Promise<boolean> {
    let message: unknown;
    try {
      const user = await this.dependencies.client.users.fetch(request.userId);
      message = await user.send(createRequestMessage(request));
    } catch (error) {
      await this.dependencies.service.abandon(request.requestId);
      this.dependencies.logger?.warn(
        {
          err: error,
          event: "auth_request_dm_failed",
          userId: request.userId,
          requestId: request.requestId,
        },
        "Failed to send an auth request by direct message",
      );
      return false;
    }

    if (!isSentMessage(message)) return true;
    try {
      await this.dependencies.service.attachMessage(
        request.requestId,
        message.channelId,
        message.id,
      );
    } catch (error) {
      this.dependencies.logger?.warn(
        {
          err: error,
          event: "auth_request_message_attach_failed",
          requestId: request.requestId,
        },
        "Failed to remember the auth request direct message",
      );
    }
    return true;
  }

  private async updateDirectMessage(
    request: AuthRequest,
    text: string,
    tone: DiscordMessageTone,
  ): Promise<void> {
    await this.updateDirectMessagePayload(request, createTextContainerMessage(text, tone));
  }

  private async updateDirectMessagePayload(
    request: AuthRequest,
    payload: DiscordContainerMessage,
  ): Promise<void> {
    if (!request.dmChannelId || !request.dmMessageId) return;
    try {
      const channel = await this.dependencies.client.channels.fetch(request.dmChannelId);
      if (!isFetchableMessageChannel(channel)) return;
      const message = await channel.messages.fetch(request.dmMessageId);
      if (!isEditableMessage(message)) return;
      await message.edit(payload);
    } catch (error) {
      this.dependencies.logger?.warn(
        {
          err: error,
          event: "auth_request_dm_update_failed",
          requestId: request.requestId,
          channelId: request.dmChannelId,
          messageId: request.dmMessageId,
        },
        "Failed to update the auth request direct message",
      );
    }
  }
}

function createRequestMessage(request: AuthRequest): DiscordContainerMessage {
  const lines = [
    "### 認証のお願い",
    `<#${request.channelId}> で ${request.label} の認証が必要です。`,
    "",
    request.reason,
    "",
    ...(request.code === undefined
      ? ["認証ページを開いて、画面の案内に従ってください。"]
      : [`コード: \`${request.code}\``, "認証ページを開いて、このコードを入力してください。"]),
    ...(request.verify === undefined
      ? []
      : [
          "",
          `確認コマンド: \`${request.verify}\``,
          "「完了」を押したあと、このコマンドを実行してよいか改めて確認します。",
        ]),
    "リンクとコードはこのDMにだけ送っています。他の人には見せないでください。",
    "終わったら「完了」を押してください。",
  ];
  const container = createTextContainer(lines.join("\n"), "warning").addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setLabel("認証ページを開く")
        .setStyle(ButtonStyle.Link)
        .setURL(request.url),
      new ButtonBuilder()
        .setCustomId(createButtonId("done", request.requestId))
        .setLabel("完了")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(createButtonId("cancel", request.requestId))
        .setLabel("キャンセル")
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

function createVerificationApprovalMessage(request: AuthRequest): DiscordContainerMessage {
  const lines = [
    "### 確認コマンドの実行",
    `${request.label} の完了を受け付けました。`,
    "",
    "次のコマンドを実行して、ログインが使えるか確認しますか？",
    `\`${request.verify ?? ""}\``,
    "",
    "このコマンドは Klein の worker のシェルで実行されます。",
  ];
  const container = createTextContainer(lines.join("\n"), "warning").addActionRowComponents(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(createButtonId("verify", request.requestId))
        .setLabel("実行する")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(createButtonId("skip", request.requestId))
        .setLabel("実行しない")
        .setStyle(ButtonStyle.Secondary),
    ),
  );
  return { components: [container], flags: MessageFlags.IsComponentsV2 };
}

function confirmedWording(verification: AuthVerification): {
  readonly directMessage: string;
  readonly reply: string;
  readonly tone: DiscordMessageTone;
} {
  return CONFIRMED_WORDING[verification.kind];
}

const CONFIRMED_WORDING: Readonly<
  Record<
    AuthVerification["kind"],
    { readonly directMessage: string; readonly reply: string; readonly tone: DiscordMessageTone }
  >
> = {
  verified: {
    directMessage:
      "### 認証を確認しました\n認証の完了を受け付け、ログインが使えることを確認しました。",
    reply: "認証を確認しました。",
    tone: "success",
  },
  failed: {
    directMessage:
      "### 完了は受け付けました\n完了は受け付けましたが、まだ確認できません。認証ページの手順を最後まで終えてから、もう一度お願いが届くのをお待ちください。",
    reply: "完了は受け付けましたが、まだ確認できません。",
    tone: "warning",
  },
  declined: {
    directMessage:
      "### 完了しました\n認証の完了を受け付けました。確認コマンドは実行していないため、実際に使えるかはまだ分かりません。",
    reply: "認証の完了を記録しました。確認コマンドは実行していません。",
    tone: "neutral",
  },
  "not-configured": {
    directMessage:
      "### 完了しました\n認証の完了を受け付けました。確認は行っていないため、実際に使えるかはまだ分かりません。",
    reply: "認証の完了を記録しました。確認は行っていません。",
    tone: "neutral",
  },
  unavailable: {
    directMessage:
      "### 完了しました\n認証の完了を受け付けました。確認を実行できなかったため、実際に使えるかはまだ分かりません。",
    reply: "認証の完了を記録しました。確認は実行できませんでした。",
    tone: "neutral",
  },
};

function createButtonId(action: AuthButtonAction, requestId: string): string {
  return `${AUTH_BUTTON_PREFIX}:${action}:${requestId}`;
}

function parseButtonId(
  customId: string,
): { action: AuthButtonAction; requestId: string } | undefined {
  const [prefix, action, ...rest] = customId.split(":");
  if (prefix !== AUTH_BUTTON_PREFIX) return undefined;
  if (action !== "done" && action !== "cancel" && action !== "verify" && action !== "skip") {
    return undefined;
  }
  const requestId = rest.join(":");
  return requestId.length === 0 ? undefined : { action, requestId };
}

function isSentMessage(value: unknown): value is SendableMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "channelId" in value &&
    typeof value.channelId === "string"
  );
}

function isFetchableMessageChannel(value: unknown): value is FetchableMessageChannel {
  if (typeof value !== "object" || value === null || !("messages" in value)) return false;
  const messages = value.messages;
  return (
    typeof messages === "object" &&
    messages !== null &&
    "fetch" in messages &&
    typeof messages.fetch === "function"
  );
}

function isEditableMessage(value: unknown): value is EditableMessage {
  return (
    typeof value === "object" &&
    value !== null &&
    "edit" in value &&
    typeof value.edit === "function"
  );
}
