export interface ViewerPage<TItem> {
  readonly items: TItem[];
  readonly nextCursor: string | null;
}

export interface PinoViewerEvent {
  readonly source: "pino";
  readonly id: string;
  readonly timestamp: string;
  readonly level: number;
  readonly levelLabel: string;
  readonly kind: string;
  readonly summary: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

export type PiViewerEventKind =
  | "message"
  | "thinking_level_change"
  | "model_change"
  | "usage"
  | "compaction"
  | "branch_summary"
  | "custom"
  | "custom_message"
  | "context_edit"
  | "label"
  | "session_info";

export interface PiViewerEvent {
  readonly source: "pi";
  readonly id: string;
  readonly timestamp: string;
  readonly sessionId: string;
  readonly kind: PiViewerEventKind;
  readonly role?: string;
  readonly parentId: string | null;
  readonly summary?: string;
  readonly errorMessage?: string;
  readonly content?: unknown;
  readonly workerResultTranslation?: WorkerResultTranslationView;
  readonly surfaceTextRewrite?: SurfaceTextRewriteView;
}

export interface SurfaceTextRewriteView {
  readonly toolName: string;
  readonly model: { readonly provider: string; readonly modelId: string };
  readonly originalTexts: string[];
  readonly rewrittenTexts: string[];
}

export interface WorkerResultTranslationView {
  readonly workerId: string;
  readonly originalText: string;
  readonly translatedText: string;
  readonly model: { readonly provider: string; readonly modelId: string };
  readonly source?: "initiative";
}

export type ViewerEvent = PinoViewerEvent | PiViewerEvent;

export type ViewerSessionAgentRole = "conversation" | "worker";

export interface ViewerSessionSummary {
  readonly id: string;
  readonly agentRole: ViewerSessionAgentRole;
  readonly channelKey: string;
  readonly channelId?: string;
  readonly channelName?: string;
  readonly created: string;
  readonly modified: string;
  readonly messageCount: number;
  readonly firstMessage: string;
}

export interface ViewerLogQuery {
  readonly limit?: number;
  readonly cursor?: string;
  readonly level?: string;
  readonly q?: string;
  readonly channelId?: string;
  readonly event?: string;
}

export interface ViewerSessionQuery {
  readonly limit?: number;
  readonly cursor?: string;
}

export interface ViewerSessionDetail {
  readonly session: ViewerSessionSummary;
  readonly items: PiViewerEvent[];
  readonly nextCursor: string | null;
}
