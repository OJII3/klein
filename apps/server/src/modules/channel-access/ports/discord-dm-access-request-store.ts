import type { PendingDiscordDmAccessRequest } from "../domain/discord-dm-access-request";
import type { DiscordApprovalRequestStore } from "./discord-approval-request-store";

export type { PendingDiscordDmAccessRequest } from "../domain/discord-dm-access-request";

export type DiscordDmAccessRequestStore =
  DiscordApprovalRequestStore<PendingDiscordDmAccessRequest>;
