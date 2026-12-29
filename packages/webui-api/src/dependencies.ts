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

export interface WebUiAfterHandleContext {
  readonly request: Request;
  readonly set: {
    readonly headers: Record<string, string | number | string[]>;
    status?: number | string;
  };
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
   * Security: When provided, every `/api/` request must pass this check.
   * The server composition supplies the owner authorizer; leaving it unset
   * keeps the loopback-only deployment behaviour.
   */
  readonly authorizeRequest?: (request: Request) => boolean | Promise<boolean>;
  /**
   * Security: Extra hostnames accepted for `/api/` requests and same-origin
   * checks. Loopback hostnames are always accepted; the Cloudflare tunnel
   * public hostname must be listed so state-changing requests from the browser
   * pass the Origin allowlist.
   */
  readonly allowedHosts?: readonly string[];
  /**
   * Why: Elysia hooks only apply to routes added after registration, so the
   * server passes its response hook in before the API routes are registered.
   */
  readonly afterHandle?: (context: WebUiAfterHandleContext) => void;
}
