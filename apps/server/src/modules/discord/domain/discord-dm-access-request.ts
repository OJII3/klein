import {
  createDiscordApprovalButtonId,
  parseDiscordApprovalButtonId,
  type DiscordApprovalAction,
} from "./discord-approval-request";

export interface DiscordDmAccessRequest {
  readonly channelId: string;
  readonly pendingChannelId: string;
  readonly requesterUserId: string;
  readonly displayName?: string;
}

export interface PendingDiscordDmAccessRequest extends DiscordDmAccessRequest {
  readonly requestId: string;
  readonly pendingMessageId?: string;
  readonly ownerMessageId?: string;
  readonly expiresAt?: string;
}

const REQUEST_BUTTON_PREFIX = "dm-access";

export const DISCORD_DM_ACCESS_BUTTON_PREFIX = REQUEST_BUTTON_PREFIX;

export function createDiscordDmAccessButtonId(
  action: DiscordApprovalAction,
  requestId: string,
): string {
  return createDiscordApprovalButtonId(REQUEST_BUTTON_PREFIX, action, requestId);
}

export function parseDiscordDmAccessButtonId(
  customId: string,
): { action: DiscordApprovalAction; requestId: string } | undefined {
  return parseDiscordApprovalButtonId(REQUEST_BUTTON_PREFIX, customId);
}
