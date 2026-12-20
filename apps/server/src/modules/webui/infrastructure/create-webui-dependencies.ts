import type { LocationStore, WebUiDependencies, WebUiLogger } from "@klein/webui-api";

import type { SkillAudienceCapabilities } from "@shared/contracts/skill-availability";

import type { ChannelNameSource } from "../ports/channel-name-source";
import type { GuildNameSource } from "../ports/guild-name-source";
import { createChannelNameReader, createGuildNameReader } from "./adapters/discord-name-adapters";
import {
  createSharedMemoryWebAdapter,
  type SharedMemoryWebSource,
} from "./adapters/shared-memory-web-adapter";
import {
  createUserMemoryWebAdapter,
  type UserMemoryWebSource,
} from "./adapters/user-memory-web-adapter";
import { PinoJsonlReader } from "./pino-jsonl-reader";
import { PiSessionReader } from "./pi/pi-session-reader";
import { PiSkillReader } from "./pi/pi-skill-reader";
import { PiToolUsageReader } from "./pi/pi-tool-usage-reader";
import {
  ProactivityStoreReader,
  type ProactivityStoreReaderOptions,
} from "./proactivity-store-reader";

export interface WebUiSourceDependencies {
  readonly displayName: string;
  readonly agentDir: string;
  readonly logDirectory: string;
  readonly profile: string;
  readonly skillsDirectories: readonly string[];
  readonly skillCapabilities: SkillAudienceCapabilities;
  readonly channelNameSource: ChannelNameSource;
  readonly guildNameSource: GuildNameSource;
  readonly sharedMemory?: SharedMemoryWebSource;
  readonly userMemory?: UserMemoryWebSource;
  readonly proactivity?: ProactivityStoreReaderOptions;
  readonly location?: LocationStore;
  readonly logger?: WebUiLogger;
}

export function createWebUiDependencies(source: WebUiSourceDependencies): WebUiDependencies {
  const channelNames = createChannelNameReader(source.channelNameSource);
  const sharedMemory = createSharedMemoryWebAdapter(source.sharedMemory);
  const userMemory = createUserMemoryWebAdapter(source.userMemory);

  return {
    displayName: source.displayName,
    channelNames,
    guildNames: createGuildNameReader(source.guildNameSource),
    ...(sharedMemory ? { memory: sharedMemory, memoryEditor: sharedMemory } : {}),
    ...(userMemory ? { userMemory, userMemoryEditor: userMemory } : {}),
    piSessions: new PiSessionReader(source.agentDir, channelNames),
    pinoLogs: new PinoJsonlReader(source.logDirectory),
    toolUsage: new PiToolUsageReader(source.agentDir),
    skills: new PiSkillReader({
      profile: source.profile,
      skillsDirectories: source.skillsDirectories,
      agentDirectory: source.agentDir,
      capabilities: source.skillCapabilities,
    }),
    ...(source.proactivity ? { proactivity: new ProactivityStoreReader(source.proactivity) } : {}),
    ...(source.location ? { location: source.location } : {}),
    ...(source.logger ? { logger: source.logger } : {}),
  };
}
