import type {
  PinoViewerEvent,
  ViewerPage,
  ViewerSessionDetail,
  ViewerSessionSummary,
} from "./viewer-event";
import type { ToolUsageQuery, ToolUsageReport } from "./tool-usage";

export interface ViewerLogQuery {
  readonly limit?: number;
  readonly cursor?: string;
  readonly level?: string;
  readonly q?: string;
  readonly channelId?: string;
  readonly event?: string;
}

export interface ViewerLogReader {
  list(query?: ViewerLogQuery): Promise<ViewerPage<PinoViewerEvent>>;
}

export interface ViewerSessionQuery {
  readonly limit?: number;
  readonly cursor?: string;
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
