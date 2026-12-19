import type {
  DiscordNameReader,
  LocationStore,
  MemoryScopeReader,
  ProactivityReader,
  SharedMemoryEditor,
  SkillReader,
  ToolUsageReader,
  UserMemoryEditor,
  UserMemoryReader,
  ViewerLogReader,
  ViewerSessionReader,
} from "./ports";

export interface WebUiLogger {
  error(object: unknown, message?: string): void;
}

export interface WebUiDependencies {
  readonly displayName: string;
  readonly channelNames?: DiscordNameReader;
  readonly guildNames?: DiscordNameReader;
  readonly memory?: MemoryScopeReader;
  readonly memoryEditor?: SharedMemoryEditor;
  readonly userMemory?: UserMemoryReader;
  readonly userMemoryEditor?: UserMemoryEditor;
  readonly pinoLogs: ViewerLogReader;
  readonly piSessions: ViewerSessionReader;
  readonly toolUsage: ToolUsageReader;
  readonly proactivity?: ProactivityReader;
  readonly location?: LocationStore;
  readonly skills?: SkillReader;
  readonly logger?: WebUiLogger;
}

export interface WebUiAppOptions {
  /**
   * External: When provided, every `/api/` request must pass this check.
   * The server composition supplies the Cloudflare Access check; leaving it
   * unset keeps the previous loopback-only deployment behaviour.
   */
  readonly authorizeRequest?: (request: Request) => boolean | Promise<boolean>;
}
