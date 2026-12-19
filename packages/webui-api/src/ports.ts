import type { LocationFix, LocationFixInput } from "./contract/location";
import type {
  SharedMemoryGuild,
  SharedMemoryScope,
  MemoryScopeSummary,
  UserMemory,
  UserMemorySummary,
} from "./contract/memory";
import type { ProactivitySnapshot } from "./contract/proactivity";
import type { SkillFileContent, SkillsReport } from "./contract/skills";
import type { ToolUsageQuery, ToolUsageReport } from "./contract/tool-usage";
import type {
  PinoViewerEvent,
  ViewerLogQuery,
  ViewerPage,
  ViewerSessionDetail,
  ViewerSessionQuery,
  ViewerSessionSummary,
} from "./contract/viewer";

export interface ViewerLogReader {
  list(query?: ViewerLogQuery): Promise<ViewerPage<PinoViewerEvent>>;
}

export interface ViewerSessionReader {
  list(query?: ViewerSessionQuery): Promise<ViewerPage<ViewerSessionSummary>>;
  get(sessionId: string, query?: ViewerSessionQuery): Promise<ViewerSessionDetail | undefined>;
}

export interface DiscordNameReader {
  read(): Promise<ReadonlyMap<string, string>>;
}

export interface ToolUsageReader {
  read(query?: ToolUsageQuery): Promise<ToolUsageReport>;
}

export interface SkillReader {
  list(): Promise<SkillsReport>;
  readFile(skillName: string, path: string): Promise<SkillFileContent | undefined>;
}

export interface ProactivityReader {
  read(): Promise<ProactivitySnapshot>;
}

export interface MemoryScopeReader {
  listScopes(): Promise<MemoryScopeSummary[]>;
  readGuild(guildId: string): Promise<SharedMemoryGuild>;
}

export interface SharedMemoryEditor {
  writeFile(guildId: string, scope: SharedMemoryScope, content: string): Promise<void>;
  deleteFile(guildId: string, scope: SharedMemoryScope): Promise<void>;
}

export interface UserMemoryReader {
  list(): Promise<UserMemorySummary[]>;
  read(userId: string): Promise<UserMemory | undefined>;
}

export interface UserMemoryEditor {
  delete(userId: string): Promise<boolean>;
}

export interface LocationStore {
  record(input: LocationFixInput): Promise<LocationFix>;
  latest(): Promise<LocationFix | null>;
  recent(): Promise<readonly LocationFix[]>;
}
