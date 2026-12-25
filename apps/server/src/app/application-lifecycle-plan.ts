export const APPLICATION_STARTUP_STEPS = [
  "workers.load",
  "discord.start",
  "discord.reconcileApprovals",
  "agent.initialize",
  "workers.resumePendingWork",
  "reactions.restore",
] as const;

export type ApplicationStartupStep = (typeof APPLICATION_STARTUP_STEPS)[number];

export const APPLICATION_SHUTDOWN_STEPS = [
  "scheduler.stop",
  "webUi.stop",
  "discord.stopAccepting",
  "workerAgentCoordinator.dispose",
  "taskCoordinator.waitForCompletion",
  "memory.flush",
  "memory.dispose",
  "discord.stop",
  "agentCoordinator.dispose",
  "browserDisplayManager.shutdown",
  "evalFeedbackObserver.flush",
  "discordUserDirectory.flush",
  "logs.flush",
] as const;

export type ApplicationShutdownStep = (typeof APPLICATION_SHUTDOWN_STEPS)[number];

export async function runLifecycleSteps<Step extends string>(
  order: readonly Step[],
  steps: Record<Step, () => Promise<void> | void>,
): Promise<void> {
  for (const step of order) {
    await steps[step]();
  }
}
