import { JsonRecordStore } from "@shared/io/json-file-store";

import {
  parseScheduledTask,
  type ReminderTask,
  type ScheduledTask,
  type WatchTask,
} from "../domain/scheduled-task";
import type { ScheduledTaskStore } from "../ports/scheduled-task-store";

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
    const task = await this.records.get(taskId);
    if (task === undefined) return false;
    if (task.kind !== kind || task.channelId !== channelId || task.accessScope !== accessScope) {
      return false;
    }
    return this.records.delete(taskId);
  }

  async update(task: ScheduledTask): Promise<void> {
    await this.records.save(task);
  }
}
