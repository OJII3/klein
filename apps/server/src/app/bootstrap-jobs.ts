import type { Logger } from "pino";

import type { TaskCoordinator } from "@shared/contracts/task-coordinator";
import type { AgentCoordinator } from "./agent-coordinator";
import type { WorkerAgentCoordinator } from "./worker-agent-coordinator";
import type { InitiativeCoordinator } from "@modules/initiative/application/initiative-coordinator";
import type { ProactiveCheckInCoordinator } from "@modules/proactivity/application/proactive-check-in-coordinator";
import type { SlackDigestDelivery } from "@modules/slack-digest/application/slack-digest-delivery";
import { PeriodicScheduler, type PeriodicTimers } from "./periodic-scheduler";

export const DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS = 60 * 60 * 1_000;
export const CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS = 60 * 1_000;
export const WORKER_IDLE_CHECK_INTERVAL_MS = 60 * 1_000;
export const SCHEDULED_TASK_CHECK_INTERVAL_MS = 10 * 1_000;
export const INITIATIVE_PLAN_CHECK_INTERVAL_MS = 60 * 1_000;
export const PROACTIVE_CHECK_IN_INTERVAL_MS = 60 * 1_000;

export interface ApplicationPeriodicJobDependencies {
  readonly logger: Logger;
  readonly taskCoordinator: TaskCoordinator;
  readonly agentCoordinator: Pick<
    AgentCoordinator,
    "deliverDueTasks" | "deliverDueDigests" | "rotateIdleChannels"
  >;
  readonly workerAgentCoordinator: Pick<WorkerAgentCoordinator, "closeIdleWorkers">;
  readonly initiativeCoordinator:
    Pick<InitiativeCoordinator, "planDueChannels" | "deliverDueGoals"> | undefined;
  readonly proactiveCheckInCoordinator: Pick<ProactiveCheckInCoordinator, "tick"> | undefined;
  readonly slackDigestDelivery: Pick<SlackDigestDelivery, "deliver"> | undefined;
  readonly updateDiscordUsageStatus: () => Promise<void>;
}

export function createApplicationPeriodicScheduler(
  dependencies: ApplicationPeriodicJobDependencies,
  options: { readonly timers?: PeriodicTimers } = {},
): PeriodicScheduler {
  const { logger, taskCoordinator } = dependencies;
  const scheduler = new PeriodicScheduler({
    onError: (jobName, error) => {
      logger.error(
        { err: error, event: "application_periodic_job_failed", job: jobName },
        "Application periodic job failed",
      );
    },
    ...(options.timers ? { timers: options.timers } : {}),
  });

  const runCoordinatedTask = (
    work: () => Promise<void>,
    logFailure: (error: unknown) => void,
  ): void => {
    void taskCoordinator.run(work).catch(logFailure);
  };

  const runChannelContextRotationCheck = (): void => {
    runCoordinatedTask(
      () => dependencies.agentCoordinator.rotateIdleChannels(),
      (error) => {
        logger.error(
          { err: error, event: "channel_context_rotation_check_failed" },
          "Failed to check Discord channel context rotation",
        );
      },
    );
  };
  const runWorkerIdleCleanup = (): void => {
    runCoordinatedTask(
      async () => {
        await dependencies.workerAgentCoordinator.closeIdleWorkers();
      },
      (error) => {
        logger.error(
          { err: error, event: "worker_idle_cleanup_failed" },
          "Failed to close idle workers",
        );
      },
    );
  };
  const runInitiativePlan = (): void => {
    if (!dependencies.initiativeCoordinator) return;
    const initiative = dependencies.initiativeCoordinator;
    runCoordinatedTask(
      () => initiative.planDueChannels(),
      (error) => {
        logger.warn(
          { err: error, event: "initiative_plan_check_failed" },
          "Failed to check initiative planning",
        );
      },
    );
  };
  const runInitiativeGoalDelivery = (): void => {
    if (!dependencies.initiativeCoordinator) return;
    const initiative = dependencies.initiativeCoordinator;
    runCoordinatedTask(
      () => initiative.deliverDueGoals(),
      (error) => {
        logger.warn(
          { err: error, event: "initiative_goal_check_failed" },
          "Failed to check due initiative goals",
        );
      },
    );
  };
  const runProactiveCheckIns = (): void => {
    if (!dependencies.proactiveCheckInCoordinator) return;
    const checkIns = dependencies.proactiveCheckInCoordinator;
    runCoordinatedTask(
      () => checkIns.tick(),
      (error) => {
        logger.warn(
          { err: error, event: "proactive_check_in_check_failed" },
          "Failed to check proactive check-ins",
        );
      },
    );
  };
  const runSlackDigestDelivery = (): void => {
    if (!dependencies.slackDigestDelivery) return;
    const delivery = dependencies.slackDigestDelivery;
    void delivery.deliver().catch((error: unknown) => {
      logger.warn(
        { err: error, event: "slack_digest_check_failed" },
        "Failed to check slack-watch digests",
      );
    });
  };
  const runScheduledTaskCheck = (): void => {
    void dependencies.agentCoordinator.deliverDueTasks();
    void dependencies.agentCoordinator.deliverDueDigests();
    runInitiativeGoalDelivery();
    runSlackDigestDelivery();
  };

  scheduler.register({
    name: "channel-context-rotation",
    intervalMs: CHANNEL_CONTEXT_ROTATION_CHECK_INTERVAL_MS,
    runOnStart: true,
    run: runChannelContextRotationCheck,
  });
  scheduler.register({
    name: "worker-idle-cleanup",
    intervalMs: WORKER_IDLE_CHECK_INTERVAL_MS,
    runOnStart: true,
    run: runWorkerIdleCleanup,
  });
  scheduler.register({
    name: "scheduled-task-check",
    intervalMs: SCHEDULED_TASK_CHECK_INTERVAL_MS,
    runOnStart: true,
    run: runScheduledTaskCheck,
  });
  scheduler.register({
    name: "initiative-planning",
    intervalMs: INITIATIVE_PLAN_CHECK_INTERVAL_MS,
    runOnStart: true,
    run: runInitiativePlan,
  });
  scheduler.register({
    name: "proactive-check-ins",
    intervalMs: PROACTIVE_CHECK_IN_INTERVAL_MS,
    runOnStart: true,
    run: runProactiveCheckIns,
  });
  scheduler.register({
    name: "discord-usage-status",
    intervalMs: DISCORD_USAGE_STATUS_REFRESH_INTERVAL_MS,
    run: dependencies.updateDiscordUsageStatus,
  });

  return scheduler;
}
