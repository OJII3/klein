import type { Logger } from "pino";

import { DEFAULT_PROFILE, type LoadedProfile } from "./profile";
import type { AppConfig } from "./config-schema";
import type { FileChannelSessionStateStore } from "./channel-session-state-store";
import { createCloudflareAccessAuthorizer } from "@modules/webui/infrastructure/cloudflare-access";
import { createWebUiDependencies } from "@modules/webui/infrastructure/create-webui-dependencies";
import {
  resolveWebUiConfig,
  resolveWebUiStaticDirectory,
} from "@modules/webui/infrastructure/webui-config";
import { startWebUi } from "@modules/webui/infrastructure/elysia-webui-app";
import { resolveSkillAudienceCapabilities } from "@runtime/pi/skill-availability";
import type { SharedMemoryCoordinator } from "@modules/shared-memory/application/shared-memory-coordinator";
import type { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import type { FileProactivePreferenceStore } from "@modules/proactivity/infrastructure/file-proactive-preference-store";
import type { FileFollowUpStore } from "@modules/proactivity/infrastructure/file-follow-up-store";
import type { FileProactiveSignalStore } from "@modules/proactivity/infrastructure/file-proactive-signal-store";
import type { FileInitiativeGoalStore } from "@modules/initiative/infrastructure/file-initiative-goal-store";
import type { DiscordJsService } from "@modules/discord/infrastructure/discord-js-service";
import type { LocationStore } from "@modules/location/ports/location-store";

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
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly proactivityEnabled: boolean;
  readonly proactivePreferenceStore: FileProactivePreferenceStore;
  readonly proactiveFollowUpStore: FileFollowUpStore;
  readonly proactiveSignalStore: FileProactiveSignalStore;
  readonly initiativeGoalStore: FileInitiativeGoalStore | undefined;
  readonly location: LocationStore;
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
    environment,
    proactivityEnabled,
    proactivePreferenceStore,
    proactiveFollowUpStore,
    proactiveSignalStore,
    initiativeGoalStore,
    location,
  } = dependencies;

  const webUiConfig = resolveWebUiConfig(config);
  if (!webUiConfig.enabled) return undefined;

  const webUiDependencies = createWebUiDependencies({
    displayName: profile.displayName,
    agentDir,
    logDirectory,
    profile: config.profile ?? DEFAULT_PROFILE,
    skillsDirectories: profile.skillsDirectories,
    skillCapabilities: resolveSkillAudienceCapabilities(
      config.permissions,
      ownerUserId !== undefined,
    ),
    channelNameSource: channelSessionStateStore,
    guildNameSource: discordService,
    ...(sharedMemoryCoordinator ? { sharedMemory: sharedMemoryCoordinator } : {}),
    ...(userMemoryStore ? { userMemory: userMemoryStore } : {}),
    ...(proactivityEnabled
      ? {
          proactivity: {
            preferenceStore: proactivePreferenceStore,
            followUpStore: proactiveFollowUpStore,
            signalStore: proactiveSignalStore,
            ...(initiativeGoalStore ? { goalStore: initiativeGoalStore } : {}),
          },
        }
      : {}),
    location,
    logger,
  });

  return startWebUi({
    ...webUiDependencies,
    host: webUiConfig.host,
    port: webUiConfig.port,
    staticDirectory: resolveWebUiStaticDirectory(),
    cloudflaredEnabled: webUiConfig.cloudflaredEnabled,
    tunnelToken,
    environment,
    logger,
    ...(webUiConfig.cloudflaredEnabled
      ? { authorizeRequest: createCloudflareAccessAuthorizer() }
      : {}),
  });
}
