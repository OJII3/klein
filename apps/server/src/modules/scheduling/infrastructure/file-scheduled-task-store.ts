import { JsonRecordStore } from "@shared/io/json-file-store";

import {
  parseScheduledTask,
  type ReminderTask,
  type ScheduledTask,
  type WatchTask,
} from "../domain/scheduled-task";
import type { ScheduledTaskMutation, ScheduledTaskStore } from "../ports/scheduled-task-store";

export class FileScheduledTaskStore implements ScheduledTaskStore {
  private readonly records: JsonRecordStore<ScheduledTask>;

  constructor(directory: string) {
    this.records = new JsonRecordStore<ScheduledTask>({
      directory,
      parse: parseScheduledTask,
      keyOf: (task) => task.id,
    });
  }

  async create(task: ScheduledTask): Promise<void> {
    await this.records.save(task);
  }

  get(taskId: string): Promise<ScheduledTask | undefined> {
    return this.records.get(taskId);
  }

  async listDue(now: number): Promise<readonly ScheduledTask[]> {
    const tasks = await this.records.listAll();
    return tasks
      .filter((task) => task.kind !== "watch" || task.enabled)
      .filter((task) => Date.parse(task.nextRunAt) <= now)
      .toSorted((left, right) => left.nextRunAt.localeCompare(right.nextRunAt));
  }

  async listForScope(
    kind: "reminder",
    channelId: string,
    accessScope: ScheduledTask["accessScope"],
  ): Promise<readonly ReminderTask[]>;
  async listForScope(
    kind: "watch",
    channelId: string,
    accessScope: ScheduledTask["accessScope"],
  ): Promise<readonly WatchTask[]>;
  async listForScope(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTask["accessScope"],
  ): Promise<readonly ScheduledTask[]>;
  async listForScope(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTask["accessScope"],
  ): Promise<readonly ScheduledTask[]> {
    const tasks = await this.records.listAll();
    return tasks
      .filter(
        (task) =>
          task.kind === kind && task.channelId === channelId && task.accessScope === accessScope,
      )
      .toSorted((left, right) => left.nextRunAt.localeCompare(right.nextRunAt));
  }

  async delete(
    kind: ScheduledTask["kind"],
    channelId: string,
    accessScope: ScheduledTask["accessScope"],
    taskId: string,
  ): Promise<boolean> {
    const result = await this.records.update(taskId, (current) => {
      if (current === undefined) return undefined;
      if (
        current.kind !== kind ||
        current.channelId !== channelId ||
        current.accessScope !== accessScope
      ) {
        return undefined;
      }
      return null;
    });
    return result.changed;
  }

  /**
   * Why: `update` replaces the whole record by contract; read-modify-write paths
   * call `mutate` so they run against the latest stored fields.
   */
  async update(task: ScheduledTask): Promise<void> {
    await this.mutate(task.id, () => task);
  }

  async mutate(
    taskId: string,
    mutate: ScheduledTaskMutation,
  ): Promise<ScheduledTask | null | undefined> {
    const result = await this.records.update(taskId, (current) =>
      current === undefined ? undefined : mutate(current),
    );
    return result.changed ? (result.record ?? null) : undefined;
  }
}
