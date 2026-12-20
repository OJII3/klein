import type { AccessScope } from "@shared/kernel/access";
import { formatSchedule } from "@modules/scheduling/domain/schedule";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";

import type {
  ProactiveWatcherInfo,
  ProactiveWatcherLookup,
} from "../ports/proactive-watcher-lookup";

export class ScheduledTaskWatcherLookup implements ProactiveWatcherLookup {
  constructor(private readonly store: ScheduledTaskStore) {}

  async find(
    kind: "watch" | "reminder",
    id: string,
    channelId: string,
    accessScope: AccessScope,
  ): Promise<ProactiveWatcherInfo | undefined> {
    const tasks = await this.store.listForScope(kind, channelId, accessScope);
    const task = tasks.find((candidate) => candidate.id === id);
    if (!task) return undefined;
    return {
      cadenceLabel: formatSchedule(task.schedule),
      active: task.kind === "watch" ? task.enabled : true,
    };
  }
}
