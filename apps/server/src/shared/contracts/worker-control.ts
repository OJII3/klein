import type { AccessScope } from "@shared/kernel/access";

import type { DiscordConversationKey } from "./discord-conversation-key";

/**
 * Format: `interrupted` marks a worker whose prompt was still running when the process
 * stopped. The worker is restored, but its prompt is not re-run automatically.
 */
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
  /**
   * Format: Generated once per result so retries of the same stored result keep a stable
   * event id while separate turns with identical text stay distinct. Older persisted
   * records may omit it.
   */
  readonly resultId?: string;
  readonly status: "completed" | "failed";
  readonly text: string;
  readonly error?: string;
}

export interface WorkerScope {
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope: AccessScope;
}

export interface WorkerStartInput extends WorkerScope {
  readonly id?: string;
  readonly ownerFeaturesAllowed: boolean;
  readonly prompt: string;
  readonly closeAfterResult?: boolean;
  readonly contextSessionFile?: string;
}

export interface WorkerControl {
  start(input: WorkerStartInput): Promise<string>;
  send(scope: WorkerScope, workerId: string, message: string): Promise<boolean>;
  close(scope: WorkerScope, workerId: string): Promise<boolean>;
  list(scope: WorkerScope): readonly WorkerInfo[];
}
