import type { Logger } from "pino";

import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import type {
  DiscordMessageHandler,
  DiscordReactionHandler,
} from "@modules/discord/ports/discord-gateway";
import {
  APPLICATION_SHUTDOWN_STEPS,
  APPLICATION_STARTUP_STEPS,
  runLifecycleSteps,
  type ApplicationShutdownStep,
  type ApplicationStartupStep,
} from "./application-lifecycle-plan";

export interface ApplicationStartupDependencies {
  readonly operatingStatus: { isActive(): boolean };
  readonly workerAgentCoordinator: { load(): Promise<void>; resumePendingWork(): Promise<void> };
  readonly discordService: {
    start(onMessage: DiscordMessageHandler, onReaction?: DiscordReactionHandler): Promise<void>;
    reconcileApprovals(): Promise<void>;
  };
  readonly agentCoordinator: {
    acceptDiscordMessage(message: DiscordMessage): Promise<void>;
    initialize(): Promise<void>;
  };
  readonly evalFeedbackObserver: { handleReaction(reaction: DiscordReactionEvent): Promise<void> };
}

export async function startApplicationRuntime(
  dependencies: ApplicationStartupDependencies,
): Promise<void> {
  const {
    operatingStatus,
    workerAgentCoordinator,
    discordService,
    agentCoordinator,
    evalFeedbackObserver,
  } = dependencies;
  const pendingReactions: DiscordReactionEvent[] = [];
  let restoringReactions = true;
  const handleReaction = (reaction: DiscordReactionEvent): Promise<void> =>
    operatingStatus.isActive() ? evalFeedbackObserver.handleReaction(reaction) : Promise.resolve();

  const steps: Record<ApplicationStartupStep, () => Promise<void> | void> = {
    "workers.load": () => workerAgentCoordinator.load(),
    "discord.start": () =>
      discordService.start(
        (message) => agentCoordinator.acceptDiscordMessage(message),
        (reaction) => {
          if (restoringReactions) {
            pendingReactions.push(reaction);
            return Promise.resolve();
          }
          return handleReaction(reaction);
        },
      ),
    "discord.reconcileApprovals": () => discordService.reconcileApprovals(),
    "agent.initialize": () => agentCoordinator.initialize(),
    "workers.resumePendingWork": () => workerAgentCoordinator.resumePendingWork(),
    "reactions.restore": async () => {
      restoringReactions = false;
      await Promise.all(pendingReactions.map((reaction) => handleReaction(reaction)));
    },
  };

  await runLifecycleSteps(APPLICATION_STARTUP_STEPS, steps);
}

export interface ApplicationShutdownDependencies {
  readonly logger: Pick<Logger, "info">;
  readonly scheduler: { stop(): void };
  readonly webUi: { stop(): Promise<void> } | undefined;
  readonly discordService: { stopAccepting(): void; stop(): Promise<void> };
  readonly workerAgentCoordinator: { dispose(): Promise<void> };
  readonly sharedMemoryCoordinator: { flush(): Promise<void>; dispose(): void } | undefined;
  readonly userMemoryCoordinator: { flush(): Promise<void>; dispose(): void } | undefined;
  readonly taskCoordinator: { waitForCompletion(): Promise<void> };
  readonly agentCoordinator: { dispose(): Promise<void> };
  readonly browserDisplayManager: { shutdown(): Promise<void> };
  readonly evalFeedbackObserver: { flush(): Promise<void> };
  readonly discordUserDirectory: { flush(): Promise<void> };
  readonly flushLogs: () => void;
}

export function createApplicationShutdown(
  dependencies: ApplicationShutdownDependencies,
): (signal: string) => Promise<void> {
  const {
    logger,
    scheduler,
    webUi,
    discordService,
    workerAgentCoordinator,
    sharedMemoryCoordinator,
    userMemoryCoordinator,
    taskCoordinator,
    agentCoordinator,
    browserDisplayManager,
    evalFeedbackObserver,
    discordUserDirectory,
    flushLogs,
  } = dependencies;

  const steps: Record<ApplicationShutdownStep, () => Promise<void> | void> = {
    "scheduler.stop": () => scheduler.stop(),
    "webUi.stop": async () => {
      await webUi?.stop();
    },
    "discord.stopAccepting": () => discordService.stopAccepting(),
    "workerAgentCoordinator.dispose": () => workerAgentCoordinator.dispose(),
    "taskCoordinator.waitForCompletion": () => taskCoordinator.waitForCompletion(),
    "memory.flush": async () => {
      await Promise.all([sharedMemoryCoordinator?.flush(), userMemoryCoordinator?.flush()]);
    },
    "memory.dispose": () => {
      sharedMemoryCoordinator?.dispose();
      userMemoryCoordinator?.dispose();
    },
    "discord.stop": () => discordService.stop(),
    "agentCoordinator.dispose": () => agentCoordinator.dispose(),
    "browserDisplayManager.shutdown": () => browserDisplayManager.shutdown(),
    "evalFeedbackObserver.flush": () => evalFeedbackObserver.flush(),
    "discordUserDirectory.flush": () => discordUserDirectory.flush(),
    "logs.flush": () => {
      logger.info({ event: "shutdown_completed" }, "Shutdown complete");
      flushLogs();
    },
  };

  return async (signal: string): Promise<void> => {
    logger.info({ event: "shutdown_started", signal }, "Shutting down");
    await runLifecycleSteps(APPLICATION_SHUTDOWN_STEPS, steps);
  };
}
