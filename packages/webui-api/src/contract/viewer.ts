import type { PiViewerEvent, PinoViewerEvent } from "../http/schemas";

export type {
  PiViewerEvent,
  PiViewerEventKind,
  PinoViewerEvent,
  SurfaceTextRewriteView,
  ViewerLogQuery,
  ViewerSessionAgentRole,
  ViewerSessionDetail,
  ViewerSessionQuery,
  ViewerSessionSummary,
  WorkerResultTranslationView,
} from "../http/schemas";

export interface ViewerPage<TItem> {
  readonly items: TItem[];
  readonly nextCursor: string | null;
}

export type ViewerEvent = PinoViewerEvent | PiViewerEvent;
