import type { AccessScope } from "@shared/model/access";

import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";

export type WorkerStatus = "running" | "idle" | "failed" | "interrupted";

export interface WorkerInfo {
  readonly id: string;
  readonly prompt: string;
  readonly status: WorkerStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface WorkerResult {
  readonly workerId: string;
  readonly resultId?: string;
  readonly ownerFeaturesAllowed?: boolean;
  readonly status: "completed" | "failed";
  readonly text: string;
  readonly error?: string;
}

export interface WorkerScope {
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope: AccessScope;
  readonly ownerFeaturesAllowed: boolean;
}

export interface WorkerStartInput extends WorkerScope {
  readonly id?: string;
  readonly prompt: string;
  readonly closeAfterResult?: boolean;
  readonly contextSessionFile?: string;
}

export interface WorkerControl {
  start(input: WorkerStartInput): Promise<string>;
  send(scope: WorkerScope, workerId: string, message: string): Promise<boolean>;
  close(scope: WorkerScope, workerId: string): Promise<boolean>;
  list(scope: WorkerScope): readonly WorkerInfo[];
  scopeOf(workerId: string): WorkerScope | undefined;
}
