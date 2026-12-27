import { resolve } from "node:path";

import type { Logger } from "pino";

import { VoiceChatCoordinator } from "@application/voice/voice-chat-coordinator";
import type { WorkerControl } from "@shared/contracts/worker-control";
import { DiscordAgent } from "@agents/discord/discord-agent";
import { createDiscordAgentTools } from "@agents/discord/discord-tools";
import { DiscordJsService, type DiscordJsServiceOptions } from "@discord/discord-js-service";
import { FileDiscordAccessRuleStore } from "@modules/channel-access/infrastructure/file-discord-access-rule-store";
import { FileDiscordAccessRequestStore } from "@modules/channel-access/infrastructure/file-discord-access-request-store";
import { FileDiscordChannelLinkStore } from "@modules/channel-access/infrastructure/file-discord-channel-link-store";
import { FileDiscordChannelLinkRequestStore } from "@modules/channel-access/infrastructure/file-discord-channel-link-request-store";
import { FileDiscordChannelRuleStore } from "@modules/channel-access/infrastructure/file-discord-channel-rule-store";
import { FileDiscordDmAccessRequestStore } from "@modules/channel-access/infrastructure/file-discord-dm-access-request-store";
import { FileDiscordDmAccessStore } from "@modules/channel-access/infrastructure/file-discord-dm-access-store";
import type { DiscordAccessPolicy } from "@modules/channel-access/domain/discord-access-policy";
import type { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import type { resolveVoiceChatConfig } from "@modules/voice/application/voice-chat-config";
import type { DiscordChannelRuleStore } from "@modules/channel-access/ports/discord-channel-rule-store";
import type { DiscordAccessRuleStore } from "@modules/channel-access/ports/discord-access-rule-store";
import type { DiscordAccessRequestStore } from "@modules/channel-access/ports/discord-access-request-store";
import type { DiscordChannelLinkStore } from "@modules/channel-access/ports/discord-channel-link-store";
import type { DiscordDmAccessStore } from "@modules/channel-access/ports/discord-dm-access-store";
import type { VoiceTranscriptQueueSelector } from "@modules/voice/ports/voice-transcript-queue-selector";
import { WebSocketAsrClient } from "@modules/voice/infrastructure/asr/websocket-asr-client";
import { VadStream } from "@modules/voice/application/vad-stream";
import { SileroVadModel } from "@modules/voice/infrastructure/vad/silero-vad-model";
import type { TextToSpeech } from "@modules/voice/ports/text-to-speech";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";
import type { UserMemoryStore } from "@modules/user-memory/ports/user-memory-store";
import type { UserMemoryObserver } from "@modules/user-memory/ports/user-memory-observer";
import type { SecretRequestLifecycle } from "@modules/secrets/ports/secret-request-service";
import type { AuthRequestLifecycle } from "@modules/auth-requests/ports/auth-request-service";
import type { LocationReader } from "@modules/location/ports/location-store";
import type { RouteMapService } from "@modules/map/ports/map-sources";
import type { ProactiveToolOperations } from "@modules/proactivity/ports/proactive-operations";
import type { ResolvedProactivityConfig } from "@modules/proactivity/application/proactive-config";
import type { InitiativeGoalTools } from "@modules/initiative/ports/initiative-operations";
import { parseAccessScope, resolveConversationPrincipal } from "@shared/kernel/access";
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
