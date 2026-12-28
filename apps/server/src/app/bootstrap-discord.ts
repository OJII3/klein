import { resolve } from "node:path";

import type { Logger } from "pino";

import { VoiceChatCoordinator } from "@application/voice/voice-chat-coordinator";
import type { WorkerControl } from "@shared/model/worker/worker-control";
import { DiscordAgent } from "@agents/discord/discord-agent";
import { createDiscordAgentTools } from "@agents/discord/discord-tools";
import { DiscordJsService, type DiscordJsServiceOptions } from "@discord";
import {
  FileDiscordAccessRuleStore,
  FileDiscordAccessRequestStore,
  FileDiscordChannelLinkStore,
  FileDiscordChannelLinkRequestStore,
  FileDiscordChannelRuleStore,
  FileDiscordDmAccessRequestStore,
  FileDiscordDmAccessStore,
} from "@modules/channel-access/composition";
import type {
  DiscordAccessPolicy,
  DiscordChannelRuleStore,
  DiscordAccessRuleStore,
  DiscordAccessRequestStore,
  DiscordChannelLinkStore,
  DiscordDmAccessStore,
} from "@modules/channel-access";
import type { DiscordOperatingState, DiscordUserDirectory } from "@modules/discord";
import {
  type resolveVoiceChatConfig,
  type VoiceTranscriptQueueSelector,
  VadStream,
  type TextToSpeech,
} from "@modules/voice";
import { WebSocketAsrClient, SileroVadModel } from "@modules/voice/composition";
import type { ScheduledTaskStore, WatchCheckRunner } from "@modules/scheduling";
import type { UserMemoryStore, UserMemoryObserver } from "@modules/user-memory";
import type { SecretRequestLifecycle } from "@modules/secrets";
import type { AuthRequestLifecycle } from "@modules/auth-requests";
import type { LocationReader } from "@modules/location";
import type { RouteMapService } from "@modules/map";
import type { ProactiveToolOperations, ResolvedProactivityConfig } from "@modules/proactivity";
import type { InitiativeGoalTools } from "@modules/initiative";
import { parseAccessScope, resolveConversationPrincipal } from "@shared/model/access";
import type { PiAgentFactory } from "./bootstrap-model-runtime";
import {
  renderConversationSystemPrompt,
  resolveConversationPromptCapabilities,
  type ConversationPromptSources,
} from "@application/conversation/prompt";
import { pickDefined } from "./feature-wiring";

export interface DiscordStores {
  readonly channelRuleStore: DiscordChannelRuleStore;
  readonly discordAccessRuleStore: DiscordAccessRuleStore;
  readonly discordAccessRequestStore: DiscordAccessRequestStore;
  readonly discordDmAccessStore: DiscordDmAccessStore;
  readonly discordDmAccessRequestStore: NonNullable<
    DiscordJsServiceOptions["dmAccessRequestStore"]
  >;
  readonly discordChannelLinkStore: DiscordChannelLinkStore;
  readonly discordChannelLinkRequestStore: NonNullable<
    DiscordJsServiceOptions["channelLinkRequestStore"]
  >;
}

export async function createDiscordStores(stateDir: string): Promise<DiscordStores> {
  const channelRuleStore = new FileDiscordChannelRuleStore(resolve(stateDir, "channel-rules"));
  const discordAccessRuleStore = new FileDiscordAccessRuleStore(
    resolve(stateDir, "discord-access.json"),
  );
  await discordAccessRuleStore.load();
  const discordAccessRequestStore = new FileDiscordAccessRequestStore(
    resolve(stateDir, "discord-access-requests.json"),
  );
  await discordAccessRequestStore.load();
  const discordDmAccessStore = new FileDiscordDmAccessStore(
    resolve(stateDir, "discord-dm-access.json"),
  );
  await discordDmAccessStore.load();
  const discordDmAccessRequestStore = new FileDiscordDmAccessRequestStore(
    resolve(stateDir, "discord-dm-access-requests.json"),
  );
  await discordDmAccessRequestStore.load();
  const discordChannelLinkStore = new FileDiscordChannelLinkStore(
    resolve(stateDir, "discord-channel-links.json"),
  );
  await discordChannelLinkStore.load();
  const discordChannelLinkRequestStore = new FileDiscordChannelLinkRequestStore(
    resolve(stateDir, "discord-channel-link-requests.json"),
  );
  await discordChannelLinkRequestStore.load();

  return {
    channelRuleStore,
    discordAccessRuleStore,
    discordAccessRequestStore,
    discordDmAccessStore,
    discordDmAccessRequestStore,
    discordChannelLinkStore,
    discordChannelLinkRequestStore,
  };
}

export interface DiscordRuntimeDependencies {
  readonly token: string;
  readonly accessPolicy: DiscordAccessPolicy;
  readonly logger: Logger;
  readonly operatingState: DiscordOperatingState;
  readonly voiceChatConfig: ReturnType<typeof resolveVoiceChatConfig>;
  readonly voiceSystemPrompt: string | undefined;
  readonly voiceChatAgentFactory: PiAgentFactory;
  readonly transcriptQueueSelector: VoiceTranscriptQueueSelector | undefined;
  readonly userMemoryCoordinator: UserMemoryObserver | undefined;
  readonly discordUserDirectory: DiscordUserDirectory;
  readonly userMemoryStore: UserMemoryStore | undefined;
  readonly watchCheckRunner: WatchCheckRunner;
  readonly scheduledTaskStore: ScheduledTaskStore;
  readonly tts: TextToSpeech | undefined;
  readonly piAgentFactory: PiAgentFactory;
  readonly conversationPrompt: ConversationPromptSources;
  readonly ownerUserId: string | undefined;
  readonly characterName: string;
  readonly proactivityConfig: ResolvedProactivityConfig;
  readonly proactiveCoordinator: ProactiveToolOperations | undefined;
  readonly initiativeCoordinator: InitiativeGoalTools | undefined;
  readonly workerAgentCoordinator: WorkerControl;
  readonly stores: DiscordStores;
  readonly secretService: SecretRequestLifecycle;
  readonly authRequestService: AuthRequestLifecycle;
  readonly location: LocationReader;
  readonly map: RouteMapService;
}

export function createDiscordRuntime(dependencies: DiscordRuntimeDependencies) {
  const {
    token,
    accessPolicy,
    logger,
    operatingState,
    voiceChatConfig,
    voiceSystemPrompt,
    voiceChatAgentFactory,
    transcriptQueueSelector,
    userMemoryCoordinator,
    discordUserDirectory,
    userMemoryStore,
    watchCheckRunner,
    scheduledTaskStore,
    tts,
    piAgentFactory,
    conversationPrompt,
    ownerUserId,
    characterName,
    proactivityConfig,
    proactiveCoordinator,
    initiativeCoordinator,
    workerAgentCoordinator,
    stores,
    secretService,
    authRequestService,
    location,
    map,
  } = dependencies;
  const {
    channelRuleStore,
    discordAccessRuleStore,
    discordAccessRequestStore,
    discordChannelLinkStore,
    discordChannelLinkRequestStore,
    discordDmAccessStore,
    discordDmAccessRequestStore,
  } = stores;

  const createDiscordAgent = (
    channelId: string,
    sessionKey: string,
    handoffContext?: string,
    accessScope?: string,
    ownerFeaturesAllowed = false,
  ) => {
    const principal = resolveConversationPrincipal({
      accessScope: parseAccessScope(accessScope),
      ownerUserId,
      ownerFeaturesAllowed,
    });
    const scope = principal.accessScope;
    const systemPrompt = renderConversationSystemPrompt(
      conversationPrompt,
      resolveConversationPromptCapabilities({
        ownerFeaturesAllowed: principal.ownerFeaturesAllowed,
        ownerUserId: principal.ownerUserId,
        accessScope: scope,
        proactivityEnabled: proactivityConfig.enabled,
        initiativeAvailable: initiativeCoordinator !== undefined,
        selfDirectedCheckInsEnabled: proactivityConfig.checkIns.enabled,
      }),
    );
    return DiscordAgent.create(piAgentFactory, channelId, systemPrompt, {
      accessScope: scope,
      handoffContext,
      ownerFeaturesAllowed: principal.ownerFeaturesAllowed,
      ownerUserId: principal.ownerUserId,
      sessionKey,
      tools: (toolContext, hooks) =>
        createDiscordAgentTools({
          accessScope: scope,
          analyzeImage: toolContext.analyzeImage,
          channelApi: discordService,
          channelId,
          discordUserDirectory,
          ownerFeaturesAllowed: principal.ownerFeaturesAllowed,
          ownerUserId: principal.ownerUserId,
          requesterUserId: toolContext.requesterId,
          scheduledTaskStore,
          sessionFilePath: toolContext.sessionFilePath,
          tts,
          userMemoryStore,
          watchCheckRunner,
          workers: workerAgentCoordinator,
          promiseGuard: { mode: proactivityConfig.promiseGuard, logger },
          ...pickDefined({
            proactive: proactiveCoordinator,
            initiative: initiativeCoordinator,
          }),
          ...(principal.ownerFeaturesAllowed ? { location, map } : {}),
          onMessageSent: hooks.onMessageSent,
        }),
    });
  };

  const voiceChatCoordinator =
    voiceSystemPrompt === undefined
      ? undefined
      : new VoiceChatCoordinator({
          createVoiceChatAgent: (channelId, sessionKey, speak) =>
            DiscordAgent.create(voiceChatAgentFactory, channelId, voiceSystemPrompt, {
              sessionKey,
              tools: (toolContext) =>
                createDiscordAgentTools({
                  analyzeImage: toolContext.analyzeImage,
                  channelApi: discordService,
                  channelId,
                  discordUserDirectory,
                  ownerFeaturesAllowed: false,
                  requesterUserId: toolContext.requesterId,
                  sessionFilePath: toolContext.sessionFilePath,
                  speak,
                  userMemoryStore,
                  watchCheckRunner,
                  workers: workerAgentCoordinator,
                }),
            }),
          logger,
          discordUserDirectory,
          transcriptQueueSelector,
          userMemoryCoordinator,
        });

  const voiceChat =
    voiceChatConfig && voiceChatCoordinator
      ? {
          asr: new WebSocketAsrClient(voiceChatConfig.asrServerUrl),
          characterName,
          conversationFactory: voiceChatCoordinator,
          createVad: createDefaultVad,
          language: voiceChatConfig.language,
          tts,
        }
      : undefined;
  const discordService = new DiscordJsService({
    token,
    accessPolicy,
    logger,
    operatingState,
    ...pickDefined({ voiceChat }),
    channelRuleStore,
    accessRuleStore: discordAccessRuleStore,
    ownerUserId,
    accessRequestStore: discordAccessRequestStore,
    enableReactions: true,
    channelLinkStore: discordChannelLinkStore,
    channelLinkRequestStore: discordChannelLinkRequestStore,
    dmAccessStore: discordDmAccessStore,
    dmAccessRequestStore: discordDmAccessRequestStore,
    secrets: secretService,
    authRequests: authRequestService,
  });

  return { discordService, createDiscordAgent };
}

async function createDefaultVad() {
  const model = await SileroVadModel.create();
  const stream = new VadStream(model);
  return {
    push: (pcm: Uint8Array) => stream.push(pcm),
    pushSilence: (durationMs: number) => stream.pushSilence(durationMs),
    finish: () => stream.finish(),
    reset: () => stream.reset(),
    close: () => model.close(),
  };
}
