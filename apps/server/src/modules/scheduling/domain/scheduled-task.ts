import { parseAccessScope, type AccessScope } from "@shared/kernel/access";
import { isRecord } from "@shared/kernel/type-guards";

import { isRecurringSchedule, parseStoredSchedule, type StoredSchedule } from "./schedule";

export type ScheduledTaskAccessScope = AccessScope;
export type WatchStatus = "ok" | "error";
export type WatchPriority = "normal" | "urgent";

interface ScheduledTaskBase {
  readonly id: string;
  readonly channelId: string;
  readonly accessScope: ScheduledTaskAccessScope;
  /**
   * Security: Persisted when the task is created so delivery uses the creator's
   * owner capability instead of re-deriving it from the shared access scope.
   * Older records without it are treated as false.
   */
  readonly ownerFeaturesAllowed?: boolean;
  readonly createdAt: string;
  readonly schedule: StoredSchedule;
  readonly nextRunAt: string;
}

export interface ReminderTask extends ScheduledTaskBase {
  readonly kind: "reminder";
  readonly message: string;
  readonly runningWorkerId?: string;
  readonly attempts?: number;
  readonly lastError?: string;
}

export interface WatchTask extends ScheduledTaskBase {
  readonly kind: "watch";
  readonly name: string;
  readonly script: string;
  readonly args: readonly string[];
  readonly message: string;
  /**
   * Format: How urgently the wake should reach the conversation. Older saved watches
   * without this field are read as "normal".
   */
  readonly priority?: WatchPriority;
  /**
   * Why: The worker that registered the watch. Its wake goes to that worker
   * session instead of the conversation session.
   */
  readonly ownerWorkerId?: string;
  readonly enabled: boolean;
  readonly state?: Readonly<Record<string, unknown>>;
  readonly lastCheckedAt?: string;
  readonly lastTriggeredAt?: string;
  readonly lastStatus?: WatchStatus;
  readonly lastError?: string;
  readonly consecutiveFailures: number;
  readonly lastDeliveryAt?: string;
  readonly lastDeliveryStatus?: WatchStatus;
  readonly lastDeliveryError?: string;
  readonly consecutiveDeliveryFailures?: number;
}

export type ScheduledTaskErrorCode =
  | "invalid_stored_task_format"
  | "invalid_stored_task"
  | "invalid_stored_reminder"
  | "invalid_stored_watch"
  | "invalid_task_kind";

// Format: domain errors carry only a machine-readable code; callers render English messages.
export class ScheduledTaskError extends Error {
  constructor(readonly code: ScheduledTaskErrorCode) {
    super(code);
    this.name = "ScheduledTaskError";
  }
}

export type ScheduledTask = ReminderTask | WatchTask;

export function parseScheduledTask(value: unknown): ScheduledTask {
  if (!isRecord(value) || "dueAt" in value || "repeat" in value || "sessionKey" in value) {
    throw new ScheduledTaskError("invalid_stored_task_format");
  }

  const { id, channelId, createdAt, nextRunAt, kind } = value;
  const { ownerFeaturesAllowed } = value;
  const accessScope = parseAccessScope(value.accessScope);
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof channelId !== "string" ||
    channelId.length === 0 ||
    accessScope === undefined ||
    (accessScope !== "public" && !/^(?:owner|user):\d+$/u.test(accessScope)) ||
    (ownerFeaturesAllowed !== undefined && typeof ownerFeaturesAllowed !== "boolean") ||
    typeof createdAt !== "string" ||
    !Number.isFinite(Date.parse(createdAt)) ||
    typeof nextRunAt !== "string" ||
    !Number.isFinite(Date.parse(nextRunAt))
  ) {
    throw new ScheduledTaskError("invalid_stored_task");
  }

  const schedule = parseStoredSchedule(value.schedule);
  if (kind === "reminder") {
    const { message, runningWorkerId, attempts, lastError } = value;
    if (
      typeof message !== "string" ||
      message.length === 0 ||
      (runningWorkerId !== undefined &&
        (typeof runningWorkerId !== "string" || runningWorkerId.length === 0)) ||
      (attempts !== undefined &&
        (typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 0)) ||
      (lastError !== undefined && (typeof lastError !== "string" || lastError.length === 0))
    ) {
      throw new ScheduledTaskError("invalid_stored_reminder");
    }
    return {
      kind: "reminder",
      id,
      channelId,
      accessScope,
      ...(ownerFeaturesAllowed !== undefined ? { ownerFeaturesAllowed } : {}),
      createdAt,
      schedule,
      nextRunAt,
      message,
      ...(runningWorkerId !== undefined ? { runningWorkerId } : {}),
      ...(attempts !== undefined ? { attempts } : {}),
      ...(lastError !== undefined ? { lastError } : {}),
    };
  }

  if (kind === "watch") {
    const {
      name,
      script,
      args,
      message,
      priority,
      ownerWorkerId: storedOwnerWorkerId,
      ownerTaskId: legacyOwnerWorkerId,
      enabled,
      state,
      lastCheckedAt,
      lastTriggeredAt,
      lastStatus,
      lastError,
      consecutiveFailures,
      lastDeliveryAt,
      lastDeliveryStatus,
      lastDeliveryError,
      consecutiveDeliveryFailures,
    } = value;
    const ownerWorkerId = storedOwnerWorkerId ?? legacyOwnerWorkerId;
    if (
      typeof name !== "string" ||
      name.length === 0 ||
      typeof script !== "string" ||
      script.length === 0 ||
      !isStringArray(args) ||
      typeof message !== "string" ||
      message.length === 0 ||
      (priority !== undefined && priority !== "normal" && priority !== "urgent") ||
      (ownerWorkerId !== undefined &&
        (typeof ownerWorkerId !== "string" || ownerWorkerId.length === 0)) ||
      (enabled !== undefined && typeof enabled !== "boolean") ||
      (state !== undefined && !isRecord(state)) ||
      !isRecurringSchedule(schedule) ||
      (lastCheckedAt !== undefined &&
        (typeof lastCheckedAt !== "string" || !Number.isFinite(Date.parse(lastCheckedAt)))) ||
      (lastTriggeredAt !== undefined &&
        (typeof lastTriggeredAt !== "string" || !Number.isFinite(Date.parse(lastTriggeredAt)))) ||
      (lastStatus !== undefined && lastStatus !== "ok" && lastStatus !== "error") ||
      (lastError !== undefined && typeof lastError !== "string") ||
      typeof consecutiveFailures !== "number" ||
      !Number.isInteger(consecutiveFailures) ||
      consecutiveFailures < 0 ||
      (lastDeliveryAt !== undefined &&
        (typeof lastDeliveryAt !== "string" || !Number.isFinite(Date.parse(lastDeliveryAt)))) ||
      (lastDeliveryStatus !== undefined &&
        lastDeliveryStatus !== "ok" &&
        lastDeliveryStatus !== "error") ||
      (lastDeliveryError !== undefined &&
        (typeof lastDeliveryError !== "string" || lastDeliveryError.length === 0)) ||
      (consecutiveDeliveryFailures !== undefined &&
        (typeof consecutiveDeliveryFailures !== "number" ||
          !Number.isInteger(consecutiveDeliveryFailures) ||
          consecutiveDeliveryFailures < 0))
    ) {
      throw new ScheduledTaskError("invalid_stored_watch");
    }
    return {
      kind: "watch",
      id,
      channelId,
      accessScope,
      ...(ownerFeaturesAllowed !== undefined ? { ownerFeaturesAllowed } : {}),
      createdAt,
      schedule,
      nextRunAt,
      name,
      script,
      args,
      message,
      priority: priority ?? "normal",
      ...(ownerWorkerId !== undefined ? { ownerWorkerId } : {}),
      enabled: enabled !== false,
      ...(state !== undefined ? { state } : {}),
      ...(lastCheckedAt !== undefined ? { lastCheckedAt } : {}),
      ...(lastTriggeredAt !== undefined ? { lastTriggeredAt } : {}),
      ...(lastStatus !== undefined ? { lastStatus } : {}),
      ...(lastError !== undefined ? { lastError } : {}),
      consecutiveFailures,
      ...(lastDeliveryAt !== undefined ? { lastDeliveryAt } : {}),
      ...(lastDeliveryStatus !== undefined ? { lastDeliveryStatus } : {}),
      ...(lastDeliveryError !== undefined ? { lastDeliveryError } : {}),
      ...(consecutiveDeliveryFailures !== undefined ? { consecutiveDeliveryFailures } : {}),
    };
  }

  throw new ScheduledTaskError("invalid_task_kind");
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item): item is string => typeof item === "string");
}
