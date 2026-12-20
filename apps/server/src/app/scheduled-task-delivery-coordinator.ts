import type { Logger } from "pino";

import type { AgentEvent } from "@shared/contracts/agent-event";
import type { WorkerControl } from "@shared/contracts/worker-control";
import type { DiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import type { DiscordOperatingStatus } from "./discord-operating-lifecycle";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { ProactiveWatchDelivery } from "@modules/proactivity/ports/proactive-operations";
import { getNextRunAt } from "@modules/scheduling/domain/schedule";
import type {
  ScheduledTask,
  ScheduledTaskAccessScope,
} from "@modules/scheduling/domain/scheduled-task";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";
import { isOwnerAccessScope, PUBLIC_ACCESS_SCOPE, type AccessScope } from "@shared/kernel/access";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { TaskCoordinator } from "@shared/contracts/task-coordinator";
import type { DiscordConversationKey } from "@shared/contracts/discord-conversation-key";
import { ReminderDelivery } from "./scheduled-task-reminder-delivery";
import { taskKey } from "./scheduled-task-delivery-helpers";
import { WatchDelivery } from "./scheduled-task-watch-delivery";

export { MAX_REMINDER_WORKER_ATTEMPTS, reminderWorkerId } from "./scheduled-task-reminder-delivery";

export interface ScheduledTaskDeliveryCoordinatorDependencies {
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly workers: WorkerControl;
  readonly channelApi: DiscordChannelApi;
  readonly enqueueConversationEvent: (input: {
    readonly event: AgentEvent;
    readonly conversationKey: DiscordConversationKey;
    readonly accessScope: AccessScope;
  }) => Promise<boolean>;
  readonly logger: Logger;
  readonly operatingState: Pick<DiscordOperatingStatus, "isActive">;
  readonly ownerUserId?: string;
  readonly proactive?: ProactiveWatchDelivery;
  readonly scheduledTaskStore?: ScheduledTaskStore;
  readonly watchCheckRunner: WatchCheckRunner;
  readonly taskCoordinator: TaskCoordinator;
}

export class ScheduledTaskDeliveryCoordinator {
  private checkRunning = false;
  private readonly skippedTasks = new Set<string>();
  private readonly reminderDelivery: ReminderDelivery;
  private readonly watchDelivery: WatchDelivery;

  constructor(private readonly dependencies: ScheduledTaskDeliveryCoordinatorDependencies) {
    this.reminderDelivery = new ReminderDelivery({
      workers: dependencies.workers,
      logger: dependencies.logger,
      ownerUserId: dependencies.ownerUserId,
      proactive: dependencies.proactive,
      scheduledTaskStore: dependencies.scheduledTaskStore,
    });
    this.watchDelivery = new WatchDelivery({
      workers: dependencies.workers,
      enqueueConversationEvent: dependencies.enqueueConversationEvent,
      logger: dependencies.logger,
      proactive: dependencies.proactive,
      scheduledTaskStore: dependencies.scheduledTaskStore,
      watchCheckRunner: dependencies.watchCheckRunner,
    });
  }

  async deliverDueTasks(now = Date.now()): Promise<void> {
    const store = this.dependencies.scheduledTaskStore;
    if (!store || !this.dependencies.operatingState.isActive() || this.checkRunning) return;
    this.checkRunning = true;

    try {
      const dueTasks = await store.listDue(now);
      this.pruneSkippedTasks(dueTasks);
      const tasks = dueTasks.filter((task) => !this.skippedTasks.has(taskKey(task)));
      for (const task of tasks) {
        try {
          await this.dependencies.taskCoordinator.run(() => this.processTask(task, now));
        } catch (error) {
          this.dependencies.logger.warn(
            {
              err: error,
              event: "scheduled_task_processing_failed",
              taskId: task.id,
              taskKind: task.kind,
            },
            "Failed to process scheduled task",
          );
        }
      }
    } catch (error) {
      this.dependencies.logger.error(
        { err: error, event: "scheduled_task_check_failed" },
        "Failed to check due scheduled tasks",
      );
    } finally {
      this.checkRunning = false;
    }
  }

  private async processTask(task: ScheduledTask, now: number): Promise<void> {
    const store = this.dependencies.scheduledTaskStore;
    if (!store || !this.dependencies.operatingState.isActive()) return;
    const current = (await store.listForScope(task.kind, task.channelId, task.accessScope)).find(
      (candidate) => candidate.id === task.id && candidate.nextRunAt === task.nextRunAt,
    );
    if (!current) return;
    if (current.kind === "watch" && !current.enabled) return;
    if (!(await this.isTaskAllowed(current))) {
      await this.skipTask(current, now);
      return;
    }

    if (current.kind === "watch") {
      const outcome = await this.watchDelivery.checkWatch(current, now);
      if (!outcome) return;
      if (!(await this.taskStillExists(outcome.watch))) return;
      if (outcome.kind === "failed") {
        await this.watchDelivery.deliverWatchFailure(outcome);
        return;
      }
      await this.watchDelivery.processTriggeredWatch(outcome, now);
      return;
    }

    await this.reminderDelivery.deliverReminder(current);
  }

  private async isTaskAllowed(task: ScheduledTask): Promise<boolean> {
    try {
      return await this.isAllowed(task);
    } catch (error) {
      this.dependencies.logger.warn(
        {
          err: error,
          event: "scheduled_task_access_check_failed",
          taskId: task.id,
          taskKind: task.kind,
        },
        "Failed to check scheduled task access",
      );
      return false;
    }
  }

  private async skipTask(task: ScheduledTask, now: number): Promise<void> {
    const store = this.dependencies.scheduledTaskStore;
    if (!store) return;
    const nextRunAt = getNextRunAt(task.schedule, now);
    if (nextRunAt) {
      if (await this.taskStillExists(task)) {
        await store.update({ ...task, nextRunAt });
      }
      return;
    }
    this.skippedTasks.add(taskKey(task));
  }

  private pruneSkippedTasks(tasks: readonly ScheduledTask[]): void {
    const dueKeys = new Set(tasks.map((task) => taskKey(task)));
    for (const key of this.skippedTasks) {
      if (!dueKeys.has(key)) this.skippedTasks.delete(key);
    }
  }

  private async taskStillExists(task: ScheduledTask): Promise<boolean> {
    const store = this.dependencies.scheduledTaskStore;
    if (!store) return false;
    const tasks = await store.listForScope(task.kind, task.channelId, task.accessScope);
    return tasks.some((current) => current.id === task.id);
  }

  private async isAllowed(task: ScheduledTask): Promise<boolean> {
    const accessPolicy = this.dependencies.accessPolicy;
    if (!accessPolicy) {
      return task.accessScope === PUBLIC_ACCESS_SCOPE;
    }

    const location = await this.dependencies.channelApi.getChannelLocation(task.channelId);
    if (task.accessScope === PUBLIC_ACCESS_SCOPE) {
      return accessPolicy.resolveAccess(location) === "allow";
    }

    if (task.accessScope.startsWith("user:")) {
      const userId = task.accessScope.slice("user:".length);
      return accessPolicy.resolveLinkedUser({ ...location, userId, userIsBot: false }) === userId;
    }

    const ownerUserId = this.dependencies.ownerUserId;
    return (
      isOwnerAccessScope(task.accessScope, ownerUserId) &&
      accessPolicy.canUseOwnerFeatures({
        ...location,
        userId: ownerUserId,
        userIsBot: false,
      })
    );
  }

  async completeReminderForWorker(
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
    workerId: string,
  ): Promise<boolean> {
    return this.reminderDelivery.completeReminderForWorker(channelId, accessScope, workerId);
  }

  async releaseReminderWorker(
    channelId: string,
    accessScope: ScheduledTaskAccessScope,
    workerId: string,
  ): Promise<void> {
    await this.reminderDelivery.releaseReminderWorker(channelId, accessScope, workerId);
  }
}
