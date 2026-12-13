import type { Logger } from "pino";

import { DEFAULT_PROFILE, type LoadedProfile } from "./profile";
import type { AppConfig } from "./config-schema";
import type { FileChannelSessionStateStore } from "./channel-session-state-store";
import {
  resolveWebUiConfig,
  resolveWebUiStaticDirectory,
} from "@modules/webui/infrastructure/webui-config";
import { startWebUi } from "@modules/webui/infrastructure/elysia-webui-app";
import { PinoJsonlReader } from "@modules/webui/infrastructure/pino-jsonl-reader";
import { PiSessionReader } from "@modules/webui/infrastructure/pi/pi-session-reader";
import { PiSkillReader } from "@modules/webui/infrastructure/pi/pi-skill-reader";
import { PiToolUsageReader } from "@modules/webui/infrastructure/pi/pi-tool-usage-reader";
import { ProactivityStoreReader } from "@modules/webui/infrastructure/proactivity-store-reader";
import { resolveSkillAudienceCapabilities } from "@runtime/pi/skill-availability";
import { createWebUiSharedMemoryAccessor } from "@modules/shared-memory/application/shared-memory-web-accessor";
import type { SharedMemoryCoordinator } from "@modules/shared-memory/application/shared-memory-coordinator";
import type { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import type { FileProactivePreferenceStore } from "@modules/proactivity/infrastructure/file-proactive-preference-store";
import type { FileFollowUpStore } from "@modules/proactivity/infrastructure/file-follow-up-store";
import type { FileProactiveSignalStore } from "@modules/proactivity/infrastructure/file-proactive-signal-store";
import type { FileInitiativeGoalStore } from "@modules/initiative/infrastructure/file-initiative-goal-store";
import type { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";

export interface WebUiRuntimeDependencies {
  readonly config: AppConfig;
  readonly profile: LoadedProfile;
  readonly logger: Logger;
  readonly sharedMemoryCoordinator: SharedMemoryCoordinator | undefined;
  readonly userMemoryStore: MarkdownUserMemoryStore | undefined;
  readonly channelSessionStateStore: FileChannelSessionStateStore;
  readonly discordService: DiscordJsService;
  readonly agentDir: string;
  readonly logDirectory: string;
  readonly ownerUserId: string | undefined;
  readonly tunnelToken: string | undefined;
  readonly proactivityEnabled: boolean;
  readonly proactivePreferenceStore: FileProactivePreferenceStore;
  readonly proactiveFollowUpStore: FileFollowUpStore;
  readonly proactiveSignalStore: FileProactiveSignalStore;
  readonly initiativeGoalStore: FileInitiativeGoalStore | undefined;
}

export async function createWebUiRuntime(dependencies: WebUiRuntimeDependencies) {
  const {
    config,
    profile,
    logger,
    sharedMemoryCoordinator,
    userMemoryStore,
    channelSessionStateStore,
    discordService,
    agentDir,
    logDirectory,
    ownerUserId,
    tunnelToken,
    proactivityEnabled,
    proactivePreferenceStore,
    proactiveFollowUpStore,
    proactiveSignalStore,
    initiativeGoalStore,
  } = dependencies;

  const webUiConfig = resolveWebUiConfig(config);
  if (!webUiConfig.enabled) return undefined;

  const webUiMemory = createWebUiSharedMemoryAccessor(sharedMemoryCoordinator);
  return startWebUi({
    displayName: profile.displayName,
    host: webUiConfig.host,
    logger,
    memory: webUiMemory,
    memoryEditor: webUiMemory,
    userMemory: userMemoryStore,
    userMemoryEditor: userMemoryStore,
    channelNames: {
      read: () => channelSessionStateStore.listChannelNames(),
    },
    guildNames: {
      read: async () => discordService.listGuildNames(),
    },
    piSessions: new PiSessionReader(agentDir, {
      read: () => channelSessionStateStore.listChannelNames(),
    }),
    pinoLogs: new PinoJsonlReader(logDirectory),
    toolUsage: new PiToolUsageReader(agentDir),
    skills: new PiSkillReader({
      profile: config.profile ?? DEFAULT_PROFILE,
      skillsDirectories: profile.skillsDirectories,
      agentDirectory: agentDir,
      capabilities: resolveSkillAudienceCapabilities(config.permissions, ownerUserId !== undefined),
    }),
    ...(proactivityEnabled
      ? {
          proactivity: new ProactivityStoreReader({
            preferenceStore: proactivePreferenceStore,
            followUpStore: proactiveFollowUpStore,
            signalStore: proactiveSignalStore,
            ...(initiativeGoalStore ? { goalStore: initiativeGoalStore } : {}),
          }),
        }
      : {}),
    port: webUiConfig.port,
    staticDirectory: resolveWebUiStaticDirectory(),
    cloudflaredEnabled: webUiConfig.cloudflaredEnabled,
    tunnelToken,
  });
}
