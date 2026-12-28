import { resolve } from "node:path";

import type { Logger } from "pino";

import { createDeferredValue } from "./application-ports";
import {
  ProactiveCheckInCoordinator,
  ProactiveCoordinator,
  type ResolvedProactivityConfig,
  type ProactiveCheckInChannel,
} from "@modules/proactivity";
import {
  FileFollowUpStore,
  FileProactiveCheckInStateStore,
  FileProactivePreferenceStore,
  FileProactiveSignalStore,
  PiSignalTitleGenerator,
  ScheduledTaskWatcherLookup,
  SystemCheckInClock,
} from "@modules/proactivity/composition";
import {
  InitiativeCoordinator,
  type ResolvedInitiativeConfig,
  type InitiativePlanner,
} from "@modules/initiative";
import {
  FileInitiativeGoalStore,
  FilePlannerStateStore,
  PiConversationTranscriptReader,
} from "@modules/initiative/composition";
import type { DiscordOperatingState, DiscordChannelLocation } from "@modules/discord";
import { createBotChannelLister, type DiscordChannelLinkStore } from "@modules/channel-access";
import type { ScheduledTaskStore } from "@modules/scheduling";
import type { ChannelSessionStateStore } from "@shared/model/conversation/channel-session-state";
import { renderUserMemoryForContext, type UserMemoryStore } from "@modules/user-memory";
import type { SharedMemoryConversation } from "@modules/shared-memory";
import type { ModelConfiguration } from "@shared/model/llm/model-configuration";
import { resolveConfiguredModel } from "@runtime/pi/pi-agent-runtime";
import type { WorkerControl } from "@shared/model/worker/worker-control";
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
