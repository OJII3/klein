import { resolve } from "node:path";

import type { Logger } from "pino";

import { VoiceChatCoordinator } from "./voice-chat-coordinator";
import type { WorkerAgentCoordinator } from "./worker-agent-coordinator";
import { DiscordAgent } from "@agents/discord/discord-agent";
import { createDiscordAgentTools } from "@agents/discord/discord-tools";
import { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import { FileDiscordAccessRuleStore } from "@modules/discord/infrastructure/file-discord-access-rule-store";
import { FileDiscordAccessRequestStore } from "@modules/discord/infrastructure/file-discord-access-request-store";
import { FileDiscordChannelLinkStore } from "@modules/discord/infrastructure/file-discord-channel-link-store";
import { FileDiscordChannelLinkRequestStore } from "@modules/discord/infrastructure/file-discord-channel-link-request-store";
import { FileDiscordChannelRuleStore } from "@modules/discord/infrastructure/file-discord-channel-rule-store";
import { FileDiscordDmAccessRequestStore } from "@modules/discord/infrastructure/file-discord-dm-access-request-store";
import { FileDiscordDmAccessStore } from "@modules/discord/infrastructure/file-discord-dm-access-store";
import type { createDiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import type { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import type { resolveVoiceChatConfig } from "@modules/discord/application/voice-chat-config";
import { WebSocketAsrClient } from "@modules/asr/infrastructure/websocket-asr-client";
import { VadStream } from "@modules/vad/application/vad-stream";
import { SileroVadModel } from "@modules/vad/infrastructure/silero-vad-model";
import type { Sbv2Tts } from "@modules/tts/infrastructure/sbv2-tts";
import type { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import type { QuickJsWatchCheckRunner } from "@modules/scheduling/infrastructure/quickjs-watch-check-runner";
import type { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import type { UserMemoryCoordinator } from "@modules/user-memory/application/user-memory-coordinator";
import type { SecretService } from "@modules/secrets/application/secret-service";
import type { AuthRequestService } from "@modules/auth-requests/application/auth-request-service";
import type { LocationReader } from "@modules/location/ports/location-store";
import type { RouteMapService } from "@modules/map/ports/map-sources";
import type { ProactiveCoordinator } from "@modules/proactivity/application/proactive-coordinator";
import type { ResolvedProactivityConfig } from "@modules/proactivity/application/proactive-config";
import type { InitiativeCoordinator } from "@modules/initiative/application/initiative-coordinator";
import type { PiVoiceTranscriptQueueSelector } from "@modules/discord/infrastructure/pi/pi-voice-transcript-queue-selector";
import { isOwnerAccessScope, parseAccessScope } from "@shared/kernel/access";
import type { PiAgentFactory } from "./bootstrap-model-runtime";

export async function createDiscordStores(stateDir: string) {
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
  readonly accessPolicy: ReturnType<typeof createDiscordAccessPolicy>;
  readonly logger: Logger;
  readonly operatingState: DiscordOperatingState;
  readonly voiceChatConfig: ReturnType<typeof resolveVoiceChatConfig>;
  readonly voiceSystemPrompt: string | undefined;
  readonly voiceChatAgentFactory: PiAgentFactory;
  readonly transcriptQueueSelector: PiVoiceTranscriptQueueSelector | undefined;
  readonly userMemoryCoordinator: UserMemoryCoordinator | undefined;
  readonly discordUserDirectory: DiscordUserDirectory;
  readonly userMemoryStore: MarkdownUserMemoryStore | undefined;
  readonly watchCheckRunner: QuickJsWatchCheckRunner;
  readonly scheduledTaskStore: FileScheduledTaskStore;
  readonly tts: Sbv2Tts | undefined;
  readonly piAgentFactory: PiAgentFactory;
  readonly systemPrompt: string;
  readonly ownerUserId: string | undefined;
  readonly characterName: string;
  readonly proactivityConfig: ResolvedProactivityConfig;
  readonly proactiveCoordinator: ProactiveCoordinator | undefined;
  readonly initiativeCoordinator: InitiativeCoordinator | undefined;
  readonly workerAgentCoordinator: WorkerAgentCoordinator;
  readonly channelRuleStore: FileDiscordChannelRuleStore;
  readonly discordAccessRuleStore: FileDiscordAccessRuleStore;
  readonly discordAccessRequestStore: FileDiscordAccessRequestStore;
  readonly discordChannelLinkStore: FileDiscordChannelLinkStore;
  readonly discordChannelLinkRequestStore: FileDiscordChannelLinkRequestStore;
  readonly discordDmAccessStore: FileDiscordDmAccessStore;
  readonly discordDmAccessRequestStore: FileDiscordDmAccessRequestStore;
  readonly secretService: SecretService;
  readonly authRequestService: AuthRequestService;
  readonly location: LocationReader;
  readonly map: RouteMapService;
  readonly getDiscordService: () => DiscordJsService;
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
    systemPrompt,
    ownerUserId,
    characterName,
    proactivityConfig,
    proactiveCoordinator,
    initiativeCoordinator,
    workerAgentCoordinator,
    channelRuleStore,
    discordAccessRuleStore,
    discordAccessRequestStore,
    discordChannelLinkStore,
    discordChannelLinkRequestStore,
    discordDmAccessStore,
    discordDmAccessRequestStore,
    secretService,
    authRequestService,
    location,
    map,
    getDiscordService,
  } = dependencies;

  const createDiscordAgent = (
    channelId: string,
    sessionKey: string,
    handoffContext?: string,
    accessScope?: string,
  ) => {
    const ownerFeaturesAllowed = isOwnerAccessScope(accessScope, ownerUserId);
    const scope = parseAccessScope(accessScope);
    return DiscordAgent.create(piAgentFactory, channelId, systemPrompt, {
      accessScope: scope,
      handoffContext,
      ownerFeaturesAllowed,
      ownerUserId,
      sessionKey,
      tools: (toolContext, hooks) =>
        createDiscordAgentTools({
          accessScope: scope,
          analyzeImage: toolContext.analyzeImage,
          channelApi: getDiscordService(),
          channelId,
          discordUserDirectory,
          ownerFeaturesAllowed,
          ownerUserId,
          requesterUserId: toolContext.requesterId,
          scheduledTaskStore,
          sessionFilePath: toolContext.sessionFilePath,
          tts,
          userMemoryStore,
          watchCheckRunner,
          workers: workerAgentCoordinator,
          promiseGuard: { mode: proactivityConfig.promiseGuard, logger },
          ...(proactiveCoordinator ? { proactive: proactiveCoordinator } : {}),
          ...(initiativeCoordinator ? { initiative: initiativeCoordinator } : {}),
          ...(ownerFeaturesAllowed ? { location, map } : {}),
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
                  channelApi: getDiscordService(),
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

  const discordService = new DiscordJsService({
    token,
    accessPolicy,
    logger,
    operatingState,
    ...(voiceChatConfig && voiceChatCoordinator
      ? {
          voiceChat: {
            asr: new WebSocketAsrClient(voiceChatConfig.asrServerUrl),
            characterName,
            conversationFactory: voiceChatCoordinator,
            createVad: createDefaultVad,
            language: voiceChatConfig.language,
            tts,
          },
        }
      : {}),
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
