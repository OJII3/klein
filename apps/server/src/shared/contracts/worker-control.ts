import type { AccessScope } from "@shared/kernel/access";

import type { DiscordConversationKey } from "@shared/kernel/discord-conversation-key";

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
  /**
   * Security: Persisted with the result and is the only source of owner capabilities for
   * result delivery, so delivery never re-derives them from the shared owner access scope.
   * Older records without it are treated as false.
   */
  readonly ownerFeaturesAllowed?: boolean;
  readonly status: "completed" | "failed";
  readonly text: string;
  readonly error?: string;
}

export interface WorkerScope {
  readonly conversationKey: DiscordConversationKey;
  readonly accessScope: AccessScope;
  /**
   * Security: Owner and bystander sessions share an access scope but must not see or
   * operate each other's workers, so worker operations are keyed by this flag too.
   */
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
  /**
   * Why: secret and auth follow-ups address a worker by id after a restart, when its
   * runtime and tool-scoped capability maps may not exist yet, so callers need the
   * worker's own scope instead of re-deriving it from the request.
   */
  scopeOf(workerId: string): WorkerScope | undefined;
}
