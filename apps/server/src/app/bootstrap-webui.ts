import type { Logger } from "pino";

import { DEFAULT_PROFILE, type LoadedProfile } from "./profile";
import type { AppConfig } from "./config/config-schema";
import { createWebUiDependencies } from "@webui/infrastructure/create-webui-dependencies";
import {
  resolveWebUiConfig,
  resolveWebUiStaticDirectory,
} from "@webui/infrastructure/webui-config";
import { startWebUi } from "@webui/infrastructure/elysia-webui-app";
import { resolveSkillAudienceCapabilities } from "@runtime/pi/skill-availability";
import type { SharedMemoryWebSource } from "@webui/infrastructure/adapters/shared-memory-web-adapter";
import type { UserMemoryWebSource } from "@webui/infrastructure/adapters/user-memory-web-adapter";
import type { ProactivePreferenceStore } from "@modules/proactivity/ports/proactive-preference-store";
import type { FollowUpStore } from "@modules/proactivity/ports/follow-up-store";
import type { ProactiveSignalStore } from "@modules/proactivity/ports/proactive-signal-store";
import type { InitiativeGoalStore } from "@modules/initiative/ports/initiative-goal-store";
import type { LocationStore } from "@modules/location/ports/location-store";
import type { ChannelSessionStateStore } from "@shared/contracts/channel-session-state";
import { pickDefined } from "./feature-wiring";

export interface WebUiRuntimeDependencies {
  readonly config: AppConfig;
  readonly profile: LoadedProfile;
  readonly logger: Logger;
  readonly sharedMemoryCoordinator: SharedMemoryWebSource | undefined;
  readonly userMemoryStore: UserMemoryWebSource | undefined;
  readonly channelSessionStateStore: Pick<ChannelSessionStateStore, "listChannelNames">;
  readonly discordService: { listGuildNames(): ReadonlyMap<string, string> };
  readonly agentDir: string;
  readonly logDirectory: string;
  readonly ownerUserId: string | undefined;
  readonly tunnelToken: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly proactivity:
    | {
        readonly preferenceStore: ProactivePreferenceStore;
        readonly followUpStore: FollowUpStore;
        readonly signalStore: ProactiveSignalStore;
        readonly goalStore: Pick<InitiativeGoalStore, "listAll"> | undefined;
      }
    | undefined;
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
    proactivity,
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
    channelNames: { read: () => channelSessionStateStore.listChannelNames() },
    guildNames: { read: async () => discordService.listGuildNames() },
    ...pickDefined({
      sharedMemory: sharedMemoryCoordinator,
      userMemory: userMemoryStore,
      proactivity: proactivity
        ? {
            preferenceStore: proactivity.preferenceStore,
            followUpStore: proactivity.followUpStore,
            signalStore: proactivity.signalStore,
            ...pickDefined({ goalStore: proactivity.goalStore }),
          }
        : undefined,
    }),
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
    ownerEmail: webUiConfig.ownerEmail,
    allowedHosts: webUiConfig.allowedHosts,
    cloudflareTeamDomain: webUiConfig.cloudflareTeamDomain,
    cloudflareAudience: webUiConfig.cloudflareAudience,
    environment,
    logger,
  });
}
