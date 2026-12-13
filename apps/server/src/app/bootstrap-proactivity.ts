import { resolve } from "node:path";

import type { Logger } from "pino";

import { createLateRef } from "./bootstrap-late-ref";
import { ProactiveCheckInCoordinator } from "@modules/proactivity/application/proactive-check-in-coordinator";
import { ProactiveCoordinator } from "@modules/proactivity/application/proactive-coordinator";
import type { ResolvedProactivityConfig } from "@modules/proactivity/application/proactive-config";
import { FileFollowUpStore } from "@modules/proactivity/infrastructure/file-follow-up-store";
import { FileProactiveCheckInStateStore } from "@modules/proactivity/infrastructure/file-proactive-check-in-state-store";
import { FileProactivePreferenceStore } from "@modules/proactivity/infrastructure/file-proactive-preference-store";
import { FileProactiveSignalStore } from "@modules/proactivity/infrastructure/file-proactive-signal-store";
import { PiSignalTitleGenerator } from "@modules/proactivity/infrastructure/pi/pi-signal-title-generator";
import { SystemCheckInClock } from "@modules/proactivity/infrastructure/system-check-in-clock";
import { InitiativeCoordinator } from "@modules/initiative/application/initiative-coordinator";
import type { ResolvedInitiativeConfig } from "@modules/initiative/application/initiative-config";
import { FileInitiativeGoalStore } from "@modules/initiative/infrastructure/file-initiative-goal-store";
import { FilePlannerStateStore } from "@modules/initiative/infrastructure/file-planner-state-store";
import { PiConversationTranscriptReader } from "@modules/initiative/infrastructure/pi/pi-conversation-transcript-reader";
import type { PiInitiativePlanner } from "@modules/initiative/infrastructure/pi/pi-initiative-planner";
import type { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { DiscordChannelLocation } from "@modules/discord/ports/discord-channel-api";
import type { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import type { FileChannelSessionStateStore } from "./channel-session-state-store";
import type { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import type { SharedMemoryCoordinator } from "@modules/shared-memory/application/shared-memory-coordinator";
import type { ModelConfiguration } from "@shared/contracts/model-configuration";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import type { WorkerAgentCoordinator } from "./worker-agent-coordinator";
import type { PiModelRuntime } from "./bootstrap-model-runtime";
import type { BotChannel } from "@modules/discord/application/bot-channel-list";
import type { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import type { AgentCoordinator } from "./agent-coordinator";

export interface ProactivityRuntimeDependencies {
  readonly proactivityConfig: ResolvedProactivityConfig;
  readonly initiativeConfig: ResolvedInitiativeConfig;
  readonly initiativePlanner: PiInitiativePlanner | undefined;
  readonly modelRuntime: PiModelRuntime;
  readonly signalTitleLlm: ModelConfiguration;
  readonly scheduledTaskStore: FileScheduledTaskStore;
  readonly workerAgentCoordinator: WorkerAgentCoordinator;
  readonly discordOperatingState: DiscordOperatingState;
  readonly channelSessionStateStore: FileChannelSessionStateStore;
  readonly userMemoryStore: MarkdownUserMemoryStore | undefined;
  readonly sharedMemoryCoordinator: SharedMemoryCoordinator | undefined;
  readonly ownerUserId: string | undefined;
  readonly agentDir: string;
  readonly logger: Logger;
  readonly getChannelLocation: (channelId: string) => Promise<DiscordChannelLocation>;
}

export function createProactivityRuntime(dependencies: ProactivityRuntimeDependencies) {
  const {
    proactivityConfig,
    initiativeConfig,
    initiativePlanner,
    modelRuntime,
    signalTitleLlm,
    scheduledTaskStore,
    workerAgentCoordinator,
    discordOperatingState,
    channelSessionStateStore,
    userMemoryStore,
    sharedMemoryCoordinator,
    ownerUserId,
    agentDir,
    logger,
    getChannelLocation,
  } = dependencies;

  const proactivePreferenceStore = new FileProactivePreferenceStore(
    proactivityConfig.preferencesDirectory,
  );
  const proactiveFollowUpStore = new FileFollowUpStore(proactivityConfig.followUpDirectory);
  const proactiveSignalStore = new FileProactiveSignalStore(proactivityConfig.signalDirectory);
  const initiativeCoordinatorRef = createLateRef<InitiativeCoordinator>("initiativeCoordinator");
  const proactiveCoordinator = proactivityConfig.enabled
    ? new ProactiveCoordinator({
        preferenceStore: proactivePreferenceStore,
        followUpStore: proactiveFollowUpStore,
        signalStore: proactiveSignalStore,
        scheduledTaskStore,
        workers: workerAgentCoordinator,
        defaults: proactivityConfig.defaults,
        titleGenerator: new PiSignalTitleGenerator(
          modelRuntime,
          resolveConfiguredModel(signalTitleLlm.provider, signalTitleLlm.model, modelRuntime),
        ),
        onSignalSurfaced: async (signal, _mode, now) => {
          if (signal.source.kind !== "goal" || signal.source.ref === undefined) return;
          await initiativeCoordinatorRef.peek()?.markResultDelivered(signal.source.ref, now);
        },
        logger,
      })
    : undefined;
  const initiativeGoalStore = initiativeConfig.enabled
    ? new FileInitiativeGoalStore(initiativeConfig.goalsDirectory)
    : undefined;
  const initiativePlannerStateStore = initiativeConfig.enabled
    ? new FilePlannerStateStore(initiativeConfig.plannerStateDirectory)
    : undefined;
  const initiativeCoordinator =
    initiativeConfig.enabled &&
    initiativePlanner &&
    initiativeGoalStore &&
    initiativePlannerStateStore &&
    proactiveCoordinator
      ? new InitiativeCoordinator({
          config: initiativeConfig,
          goalStore: initiativeGoalStore,
          plannerStateStore: initiativePlannerStateStore,
          channelStateStore: channelSessionStateStore,
          transcriptReader: new PiConversationTranscriptReader(agentDir),
          preferenceStore: proactivePreferenceStore,
          planner: initiativePlanner,
          proactive: proactiveCoordinator,
          workers: workerAgentCoordinator,
          operatingState: discordOperatingState,
          ...(userMemoryStore ? { userMemoryStore } : {}),
          getChannelLocation,
          getSharedMemory: (location) =>
            sharedMemoryCoordinator?.getContext(location) ?? Promise.resolve(undefined),
          ...(ownerUserId ? { ownerUserId } : {}),
          logger,
        })
      : undefined;
  if (initiativeCoordinator) {
    initiativeCoordinatorRef.set(initiativeCoordinator);
  }
  if (initiativeConfig.enabled && !initiativeCoordinator) {
    logger.warn(
      { event: "initiative_disabled_missing_dependencies" },
      "Initiative is enabled but its dependencies are unavailable",
    );
  }

  return {
    proactiveCoordinator,
    initiativeCoordinator,
    proactivePreferenceStore,
    proactiveFollowUpStore,
    proactiveSignalStore,
    initiativeGoalStore,
  };
}

export interface ProactiveCheckInDependencies {
  readonly proactivityConfig: ResolvedProactivityConfig;
  readonly stateDir: string;
  readonly discordOperatingState: DiscordOperatingState;
  readonly discordService: DiscordJsService;
  readonly ownerUserId: string;
  readonly listBotChannels: () => Promise<readonly BotChannel[]>;
  readonly agentCoordinator: Pick<AgentCoordinator, "promptEvent">;
  readonly logger: Logger;
}

export function createProactiveCheckInCoordinator(dependencies: ProactiveCheckInDependencies) {
  const {
    proactivityConfig,
    stateDir,
    discordOperatingState,
    discordService,
    ownerUserId,
    listBotChannels,
    agentCoordinator,
    logger,
  } = dependencies;

  return new ProactiveCheckInCoordinator({
    config: proactivityConfig.checkIns,
    stateStore: new FileProactiveCheckInStateStore(resolve(stateDir, "proactive/check-ins.json")),
    clock: new SystemCheckInClock(),
    operatingState: discordOperatingState,
    channelApi: discordService,
    ownerUserId,
    listBotChannels,
    promptEvent: (input) => agentCoordinator.promptEvent(input),
    logger,
  });
}
