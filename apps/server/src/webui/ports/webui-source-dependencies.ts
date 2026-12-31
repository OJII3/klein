import type { DiscordNameReader, LocationStore, WebUiLogger } from "@klein/webui-api";

import type { SkillAudienceCapabilities } from "@shared/model/skills/skill-availability";

import type { ProactivityStoreReaderOptions } from "./proactivity-store-reader-options";
import type { SharedMemoryWebSource } from "./shared-memory-web-source";
import type { UserMemoryWebSource } from "./user-memory-web-source";

export interface WebUiSourceDependencies {
  readonly displayName: string;
  readonly agentDir: string;
  readonly logDirectory: string;
  readonly profile: string;
  readonly skillsDirectories: readonly string[];
  readonly skillCapabilities: SkillAudienceCapabilities;
  readonly channelNames: DiscordNameReader;
  readonly guildNames: DiscordNameReader;
  readonly sharedMemory?: SharedMemoryWebSource;
  readonly userMemory?: UserMemoryWebSource;
  readonly proactivity?: ProactivityStoreReaderOptions;
  readonly location?: LocationStore;
  readonly logger?: WebUiLogger;
}
