import { resolve } from "node:path";

import type { Logger } from "pino";

import { createDeferredValue } from "./application-ports";
import { ProactiveCheckInCoordinator } from "@modules/proactivity/application/proactive-check-in-coordinator";
import { ProactiveCoordinator } from "@modules/proactivity/application/proactive-coordinator";
import type { ResolvedProactivityConfig } from "@modules/proactivity/application/proactive-config";
import { FileFollowUpStore } from "@modules/proactivity/infrastructure/file-follow-up-store";
import { FileProactiveCheckInStateStore } from "@modules/proactivity/infrastructure/file-proactive-check-in-state-store";
import { FileProactivePreferenceStore } from "@modules/proactivity/infrastructure/file-proactive-preference-store";
import { FileProactiveSignalStore } from "@modules/proactivity/infrastructure/file-proactive-signal-store";
import { PiSignalTitleGenerator } from "@modules/proactivity/infrastructure/pi/pi-signal-title-generator";
import { ScheduledTaskWatcherLookup } from "@modules/proactivity/infrastructure/scheduled-task-watcher-lookup";
import { SystemCheckInClock } from "@modules/proactivity/infrastructure/system-check-in-clock";
import { InitiativeCoordinator } from "@modules/initiative/application/initiative-coordinator";
import type { ResolvedInitiativeConfig } from "@modules/initiative/application/initiative-config";
import { FileInitiativeGoalStore } from "@modules/initiative/infrastructure/file-initiative-goal-store";
import { FilePlannerStateStore } from "@modules/initiative/infrastructure/file-planner-state-store";
import { PiConversationTranscriptReader } from "@modules/initiative/infrastructure/pi/pi-conversation-transcript-reader";
import type { InitiativePlanner } from "@modules/initiative/ports/initiative-planner";
import type { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { DiscordChannelLocation } from "@modules/discord/ports/discord-channel-api";
import { createBotChannelLister } from "@modules/channel-access/application/bot-channel-list";
import type { DiscordChannelLinkStore } from "@modules/channel-access/ports/discord-channel-link-store";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { ChannelSessionStateStore } from "@shared/contracts/channel-session-state";
import { renderUserMemoryForContext } from "@modules/user-memory/application/user-memory-context-renderer";
import type { UserMemoryStore } from "@modules/user-memory/ports/user-memory-store";
import type { SharedMemoryConversation } from "@modules/shared-memory/ports/shared-memory-conversation";
import type { ModelConfiguration } from "@shared/contracts/model-configuration";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import type { WorkerControl } from "@shared/contracts/worker-control";
import type { ProactiveCheckInChannel } from "@modules/proactivity/ports/proactive-check-in-channel";
import type { PiModelRuntime } from "./bootstrap-model-runtime";
import type { AgentCoordinator } from "@application/conversation/agent-coordinator";
import { whenEnabled } from "./feature-wiring";

type ProactiveCheckInDiscord = ProactiveCheckInChannel & {
  readonly selfUserId: string | undefined;
  getChannelLocation(channelId: string): Promise<{ readonly channelName?: string }>;
};

export interface ProactivityRuntimeDependencies {
  readonly proactivityConfig: ResolvedProactivityConfig;
  readonly initiativeConfig: ResolvedInitiativeConfig;
  readonly initiativePlanner: InitiativePlanner | undefined;
  readonly modelRuntime: PiModelRuntime;
  readonly signalTitleLlm: ModelConfiguration;
  readonly scheduledTaskStore: ScheduledTaskStore;
  readonly workerAgentCoordinator: Pick<WorkerControl, "start" | "list">;
  readonly discordOperatingState: Pick<DiscordOperatingState, "isActive">;
  readonly channelSessionStateStore: Pick<ChannelSessionStateStore, "list">;
  readonly userMemoryStore: Pick<UserMemoryStore, "read"> | undefined;
  readonly sharedMemoryCoordinator: Pick<SharedMemoryConversation, "getContext"> | undefined;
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
  const initiative = createDeferredValue<InitiativeCoordinator>();
  const proactiveCoordinator = whenEnabled(
    proactivityConfig,
    (config) =>
      new ProactiveCoordinator({
        preferenceStore: proactivePreferenceStore,
        followUpStore: proactiveFollowUpStore,
        signalStore: proactiveSignalStore,
        watcherLookup: new ScheduledTaskWatcherLookup(scheduledTaskStore),
        workers: workerAgentCoordinator,
        defaults: config.defaults,
        titleGenerator: new PiSignalTitleGenerator(
          modelRuntime,
          resolveConfiguredModel(signalTitleLlm.provider, signalTitleLlm.model, modelRuntime),
        ),
        onSignalSurfaced: async (signal, _mode, now) => {
          if (signal.source.kind !== "goal" || signal.source.ref === undefined) return;
          await initiative.peek()?.markResultDelivered(signal.source.ref, now);
        },
        logger,
      }),
  );
  const initiativeRuntime = whenEnabled(initiativeConfig, (config) => {
    const goalStore = new FileInitiativeGoalStore(config.goalsDirectory);
    const plannerStateStore = new FilePlannerStateStore(config.plannerStateDirectory);
    const coordinator =
      initiativePlanner && proactiveCoordinator
        ? new InitiativeCoordinator({
            config,
            goalStore,
            plannerStateStore,
            channelStateStore: channelSessionStateStore,
            transcriptReader: new PiConversationTranscriptReader(agentDir),
            preferenceStore: proactivePreferenceStore,
            planner: initiativePlanner,
            proactive: proactiveCoordinator,
            workers: workerAgentCoordinator,
            operatingState: discordOperatingState,
            ...(userMemoryStore
              ? {
                  getUserMemoryContext: async (userId: string) => {
                    const memory = await userMemoryStore.read(userId);
                    return memory === undefined
                      ? undefined
                      : renderUserMemoryForContext(memory, { fullReadHint: false });
                  },
                }
              : {}),
            getChannelLocation,
            getSharedMemory: (location) =>
              sharedMemoryCoordinator?.getContext(location) ?? Promise.resolve(undefined),
            ...(ownerUserId ? { ownerUserId } : {}),
            logger,
          })
        : undefined;
    return { goalStore, coordinator };
  });
  const initiativeGoalStore = initiativeRuntime?.goalStore;
  const initiativeCoordinator = initiativeRuntime?.coordinator;
  if (initiativeCoordinator) {
    initiative.resolve(initiativeCoordinator);
  }
  if (initiativeRuntime && !initiativeCoordinator) {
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

export interface ProactiveCheckInRuntimeDependencies {
  readonly proactivityConfig: ResolvedProactivityConfig;
  readonly stateDir: string;
  readonly discordOperatingState: Pick<DiscordOperatingState, "isActive">;
  readonly discordService: ProactiveCheckInDiscord;
  readonly discordChannelLinkStore: Pick<DiscordChannelLinkStore, "listAllLinks">;
  readonly ownerUserId: string | undefined;
  readonly agentCoordinator: Pick<AgentCoordinator, "promptEvent">;
  readonly logger: Logger;
}

export function createProactiveCheckInRuntime(
  dependencies: ProactiveCheckInRuntimeDependencies,
): ProactiveCheckInCoordinator | undefined {
  const {
    proactivityConfig,
    stateDir,
    discordOperatingState,
    discordService,
    discordChannelLinkStore,
    ownerUserId,
    agentCoordinator,
    logger,
  } = dependencies;
  if (!ownerUserId) return undefined;

  return whenEnabled(
    proactivityConfig.checkIns,
    (checkIns) =>
      new ProactiveCheckInCoordinator({
        config: checkIns,
        stateStore: new FileProactiveCheckInStateStore(
          resolve(stateDir, "proactive/check-ins.json"),
        ),
        clock: new SystemCheckInClock(),
        operatingState: discordOperatingState,
        channelApi: discordService,
        ownerUserId,
        listBotChannels: createBotChannelLister({
          linkStore: discordChannelLinkStore,
          getSelfUserId: () => discordService.selfUserId,
          getChannelLocation: (channelId) => discordService.getChannelLocation(channelId),
        }),
        promptEvent: (input) => agentCoordinator.promptEvent(input),
        logger,
      }),
  );
}
