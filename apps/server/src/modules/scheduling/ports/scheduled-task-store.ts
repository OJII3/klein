import type {
  ReminderTask,
  ScheduledTask,
  ScheduledTaskAccessScope,
  WatchTask,
} from "../domain/scheduled-task";

/**
 * Why: Returning `undefined` declines the change; returning `null` deletes the
 * record. Mutations run against the latest stored record so concurrent writers
 * cannot silently drop each other's fields.
 */
export type ScheduledTaskMutation = (current: ScheduledTask) => ScheduledTask | null | undefined;

export interface ScheduledTaskStore {
  create(task: ScheduledTask): Promise<void>;
  /** Why: Optional so in-memory stores can omit it; callers fall back to `listForScope`. */
  get?(taskId: string): Promise<ScheduledTask | undefined>;
  listDue(now: number): Promise<readonly ScheduledTask[]>;
  listForScope(
    kind: "reminder",
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ReminderTask[]>;
  listForScope(
    kind: "watch",
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly WatchTask[]>;
  listForScope(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
  ): Promise<readonly ScheduledTask[]>;
  delete(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
    taskId: string,
  ): Promise<boolean>;
  update(task: ScheduledTask): Promise<void>;
  /**
   * Why: Optional so in-memory stores can omit it; callers fall back to
   * `get`/`listForScope` plus `update`.
   */
  mutate?(taskId: string, mutate: ScheduledTaskMutation): Promise<ScheduledTask | null | undefined>;
}
