import type { DiscordApprovalRequest } from "../domain/discord-approval-request";

export interface DiscordApprovalRequestStore<R extends DiscordApprovalRequest> {
  load(): Promise<void>;
  list(): readonly R[];
  save(request: R): Promise<void>;
  remove(requestId: string): Promise<void>;
}
