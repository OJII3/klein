import type { Logger } from "pino";

import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import type { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import type { SlackGateway } from "@modules/slack/ports/slack-gateway";
import type { EvalFeedbackObserver } from "@runtime/pi/session-eval-store";
import type { AgentCoordinator } from "./agent-coordinator";
import type { WorkerAgentCoordinator } from "./worker-agent-coordinator";
import type { DiscordOperatingStatus } from "./discord-operating-lifecycle";
import type { PeriodicScheduler } from "./periodic-scheduler";

type SlackGatewayLifecycle = Pick<SlackGateway, "start" | "stop">;

export interface ApplicationStartupDependencies<
  TSlackGateway extends SlackGatewayLifecycle = SlackGatewayLifecycle,
> {
  readonly logger: Logger;
  readonly operatingStatus: Pick<DiscordOperatingStatus, "isActive">;
  readonly workerAgentCoordinator: Pick<WorkerAgentCoordinator, "load" | "resumePendingWork">;
  readonly discordService: Pick<DiscordJsService, "start" | "reconcileApprovals">;
  readonly agentCoordinator: Pick<AgentCoordinator, "acceptDiscordMessage" | "initialize">;
  readonly evalFeedbackObserver: Pick<EvalFeedbackObserver, "handleReaction">;
  readonly slackGateway: TSlackGateway | undefined;
  readonly slackConversationRunner: { handle(message: SlackMessage): Promise<void> } | undefined;
}

export interface ApplicationStartupResult<
  TSlackGateway extends SlackGatewayLifecycle = SlackGatewayLifecycle,
> {
  readonly slackGateway: TSlackGateway | undefined;
}

export async function startApplicationRuntime<
  TSlackGateway extends SlackGatewayLifecycle = SlackGatewayLifecycle,
>(
  dependencies: ApplicationStartupDependencies<TSlackGateway>,
): Promise<ApplicationStartupResult<TSlackGateway>> {
  const {
    logger,
    operatingStatus,
    workerAgentCoordinator,
    discordService,
    agentCoordinator,
    evalFeedbackObserver,
    slackConversationRunner,
  } = dependencies;
  let slackGateway = dependencies.slackGateway;
  const pendingReactions: DiscordReactionEvent[] = [];
  let restoringReactions = true;

  await workerAgentCoordinator.load();
  await discordService.start(
    (message) => agentCoordinator.acceptDiscordMessage(message),
    (reaction) => {
      if (restoringReactions) {
        pendingReactions.push(reaction);
        return Promise.resolve();
      }
      return operatingStatus.isActive()
        ? evalFeedbackObserver.handleReaction(reaction)
        : Promise.resolve();
    },
  );
  await discordService.reconcileApprovals();
  await agentCoordinator.initialize();
  await workerAgentCoordinator.resumePendingWork();
  restoringReactions = false;
  await Promise.all(
    pendingReactions.map((reaction) =>
      operatingStatus.isActive()
        ? evalFeedbackObserver.handleReaction(reaction)
        : Promise.resolve(),
    ),
  );

  if (slackGateway && slackConversationRunner) {
    const gateway = slackGateway;
    const runner = slackConversationRunner;
    try {
      await gateway.start((message) => runner.handle(message));
    } catch (error) {
      logger.warn(
        { err: error, event: "slack_startup_failed" },
        "Slack integration is disabled because startup failed",
      );
      await gateway.stop();
      slackGateway = undefined;
    }
  }

  return { slackGateway };
}

export interface ApplicationShutdownDependencies {
  readonly logger: Pick<Logger, "info">;
  readonly scheduler: Pick<PeriodicScheduler, "stop">;
  readonly webUi: { stop(): Promise<void> } | undefined;
  readonly getSlackGateway: () => Pick<SlackGateway, "stop"> | undefined;
  readonly slackConversationRunner: { dispose(): Promise<void> } | undefined;
  readonly discordService: Pick<DiscordJsService, "stopAccepting" | "stop">;
  readonly workerAgentCoordinator: Pick<WorkerAgentCoordinator, "dispose">;
  readonly sharedMemoryCoordinator: { flush(): Promise<void>; dispose(): void } | undefined;
  readonly userMemoryCoordinator: { flush(): Promise<void>; dispose(): void } | undefined;
  readonly taskCoordinator: { waitForCompletion(): Promise<void> };
  readonly agentCoordinator: Pick<AgentCoordinator, "dispose">;
  readonly browserDisplayManager: { shutdown(): Promise<void> };
  readonly evalFeedbackObserver: Pick<EvalFeedbackObserver, "flush">;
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
    slackConversationRunner,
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

  return async (signal: string): Promise<void> => {
    logger.info({ event: "shutdown_started", signal }, "Shutting down");

    scheduler.stop();
    await webUi?.stop();
    await dependencies.getSlackGateway()?.stop();
    await slackConversationRunner?.dispose();
    discordService.stopAccepting();
    await workerAgentCoordinator.dispose();
    await Promise.all([sharedMemoryCoordinator?.flush(), userMemoryCoordinator?.flush()]);
    sharedMemoryCoordinator?.dispose();
    userMemoryCoordinator?.dispose();
    await taskCoordinator.waitForCompletion();
    await discordService.stop();
    await agentCoordinator.dispose();
    await browserDisplayManager.shutdown();
    await evalFeedbackObserver.flush();
    await discordUserDirectory.flush();
    logger.info({ event: "shutdown_completed" }, "Shutdown complete");
    flushLogs();
  };
}
