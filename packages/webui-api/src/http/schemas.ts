import { t } from "elysia";
import type { Static, StaticDecode } from "typebox";

export const WebUiErrorCodeSchema = t.Union([
  t.Literal("bad_request"),
  t.Literal("validation_failed"),
  t.Literal("invalid_body"),
  t.Literal("unauthorized"),
  t.Literal("forbidden"),
  t.Literal("not_found"),
  t.Literal("method_not_allowed"),
  t.Literal("internal_error"),
]);
export type WebUiErrorCode = Static<typeof WebUiErrorCodeSchema>;

export const ErrorResponseSchema = t.Object({
  status: t.Integer({ minimum: 400, maximum: 599 }),
  code: WebUiErrorCodeSchema,
  message: t.String(),
});
export type ErrorResponse = Static<typeof ErrorResponseSchema>;

export const WebUiErrorResponseMap = {
  400: ErrorResponseSchema,
  401: ErrorResponseSchema,
  403: ErrorResponseSchema,
  404: ErrorResponseSchema,
  405: ErrorResponseSchema,
  422: ErrorResponseSchema,
  500: ErrorResponseSchema,
} satisfies Record<number, typeof ErrorResponseSchema>;

export const LogsQuerySchema = t.Object({
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
  cursor: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
  level: t.Optional(
    t.String({
      minLength: 1,
      maxLength: 16,
      pattern: "^(trace|debug|info|warn|error|fatal|[0-9]+)$",
    }),
  ),
  q: t.Optional(t.String({ maxLength: 200 })),
  channelId: t.Optional(t.String({ minLength: 1, maxLength: 32 })),
  event: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
});
export type ViewerLogQuery = StaticDecode<typeof LogsQuerySchema>;

export const SessionParamsSchema = t.Object({
  sessionId: t.String({ minLength: 1, maxLength: 100 }),
});

export const SessionQuerySchema = t.Object({
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
  cursor: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
});
export type ViewerSessionQuery = StaticDecode<typeof SessionQuerySchema>;

export const ToolUsageScopeSchema = t.Union([
  t.Literal("conversation"),
  t.Literal("worker"),
  t.Literal("coding"),
  t.Literal("standalone"),
  t.Literal("all"),
]);
export type ToolUsageScope = Static<typeof ToolUsageScopeSchema>;

export const ToolUsageQuerySchema = t.Object({
  days: t.Optional(t.Numeric({ minimum: 1, maximum: 365 })),
  tzOffsetMinutes: t.Optional(t.Numeric({ minimum: -720, maximum: 840 })),
  scope: t.Optional(ToolUsageScopeSchema),
});
export type ToolUsageQuery = StaticDecode<typeof ToolUsageQuerySchema>;

export const SkillParamsSchema = t.Object({
  name: t.String({ minLength: 1, maxLength: 200 }),
});

export const SkillFileQuerySchema = t.Object({
  path: t.String({ minLength: 1, maxLength: 4096 }),
});

export const MemoryGuildParamsSchema = t.Object({
  guildId: t.String({
    minLength: 1,
    maxLength: 100,
    pattern: "^[A-Za-z0-9_-]+$",
  }),
});

export const MemoryUserParamsSchema = t.Object({
  userId: t.String({
    minLength: 1,
    maxLength: 32,
    pattern: "^[0-9]+$",
  }),
});

export const SharedMemoryScopeSchema = t.Union([
  t.Object({ type: t.Literal("guild") }),
  t.Object({
    type: t.Literal("channel"),
    channelId: t.String({ minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$" }),
  }),
  t.Object({
    type: t.Literal("thread"),
    channelId: t.String({ minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$" }),
    threadId: t.String({ minLength: 1, maxLength: 100, pattern: "^[A-Za-z0-9_-]+$" }),
  }),
]);
export type SharedMemoryScope = Static<typeof SharedMemoryScopeSchema>;

export const MemoryGuildFileBodySchema = t.Object({
  scope: SharedMemoryScopeSchema,
  content: t.String({ maxLength: 200_000 }),
});

export const MemoryGuildDeleteBodySchema = t.Object({
  scope: SharedMemoryScopeSchema,
});

export const HealthResponseSchema = t.Object({ ok: t.Boolean() });
export type HealthResponse = Static<typeof HealthResponseSchema>;

export const MetaResponseSchema = t.Object({ displayName: t.String() });
export type MetaResponse = Static<typeof MetaResponseSchema>;

export const ChannelSummarySchema = t.Object({
  channelId: t.String(),
  name: t.String(),
});
export type ChannelSummary = Static<typeof ChannelSummarySchema>;

export const ChannelsResponseSchema = t.Object({
  items: t.Array(ChannelSummarySchema),
});
export type ChannelsResponse = Static<typeof ChannelsResponseSchema>;

export const GuildSummarySchema = t.Object({
  guildId: t.String(),
  name: t.String(),
});
export type GuildSummary = Static<typeof GuildSummarySchema>;

export const GuildsResponseSchema = t.Object({
  items: t.Array(GuildSummarySchema),
});
export type GuildsResponse = Static<typeof GuildsResponseSchema>;

const DailyToolCountSchema = t.Object({ calls: t.Number(), errors: t.Number() });
export type DailyToolCount = Static<typeof DailyToolCountSchema>;

const ToolUsageStatSchema = t.Object({
  name: t.String(),
  calls: t.Number(),
  errors: t.Number(),
  lastCalledAt: t.Union([t.String(), t.Null()]),
});
export type ToolUsageStat = Static<typeof ToolUsageStatSchema>;

const McpServerUsageStatSchema = t.Object({
  name: t.String(),
  calls: t.Number(),
  errors: t.Number(),
  toolCount: t.Number(),
  lastCalledAt: t.Union([t.String(), t.Null()]),
});
export type McpServerUsageStat = Static<typeof McpServerUsageStatSchema>;

const DailyToolUsagePointSchema = t.Object({
  date: t.String(),
  calls: t.Number(),
  errors: t.Number(),
  tools: t.Record(t.String(), DailyToolCountSchema),
});
export type DailyToolUsagePoint = Static<typeof DailyToolUsagePointSchema>;

export const ToolUsageReportSchema = t.Object({
  totalCalls: t.Number(),
  totalErrors: t.Number(),
  sessionCount: t.Number(),
  tools: t.Readonly(t.Array(ToolUsageStatSchema)),
  mcpServers: t.Readonly(t.Array(McpServerUsageStatSchema)),
  daily: t.Readonly(t.Array(DailyToolUsagePointSchema)),
});
export type ToolUsageReport = Static<typeof ToolUsageReportSchema>;

export const SkillRequirementSchema = t.Union([t.Literal("browser"), t.Literal("coding")]);
export type SkillRequirement = Static<typeof SkillRequirementSchema>;

const SkillFileSummarySchema = t.Object({ path: t.String(), size: t.Number() });
export type SkillFileSummary = Static<typeof SkillFileSummarySchema>;

const SkillAvailabilitySchema = t.Object({
  conversation: t.Boolean(),
  ownerWorker: t.Boolean(),
  linkedUserWorker: t.Boolean(),
});
export type SkillAvailability = Static<typeof SkillAvailabilitySchema>;

const SkillSummarySchema = t.Object({
  name: t.String(),
  description: t.String(),
  source: t.String(),
  files: t.Readonly(t.Array(SkillFileSummarySchema)),
  modelInvocable: t.Boolean(),
  requirements: t.Readonly(t.Array(SkillRequirementSchema)),
  availability: SkillAvailabilitySchema,
  promptEntry: t.Union([t.String(), t.Null()]),
});
export type SkillSummary = Static<typeof SkillSummarySchema>;

const SkillDiagnosticSchema = t.Object({
  type: t.Union([t.Literal("warning"), t.Literal("error")]),
  message: t.String(),
  path: t.Optional(t.String()),
});
export type SkillDiagnostic = Static<typeof SkillDiagnosticSchema>;

export const SkillsReportSchema = t.Object({
  profile: t.String(),
  directory: t.String(),
  directoryExists: t.Boolean(),
  skills: t.Readonly(t.Array(SkillSummarySchema)),
  diagnostics: t.Readonly(t.Array(SkillDiagnosticSchema)),
});
export type SkillsReport = Static<typeof SkillsReportSchema>;

export const SkillFileContentSchema = t.Object({ path: t.String(), content: t.String() });
export type SkillFileContent = Static<typeof SkillFileContentSchema>;

export const ProactiveDeliveryModeSchema = t.Union([
  t.Literal("interrupt"),
  t.Literal("attach"),
  t.Literal("digest"),
  t.Literal("silent"),
]);
export type ProactiveDeliveryMode = Static<typeof ProactiveDeliveryModeSchema>;

export const ProactiveTopicModeSchema = t.Union([
  t.Literal("allow"),
  t.Literal("mute"),
  t.Literal("urgent-only"),
]);
export type ProactiveTopicMode = Static<typeof ProactiveTopicModeSchema>;

export const ProactiveUrgencySchema = t.Union([
  t.Literal("now"),
  t.Literal("today"),
  t.Literal("digest"),
  t.Literal("silent"),
]);
export type ProactiveUrgency = Static<typeof ProactiveUrgencySchema>;

export const ProactiveSignalStatusSchema = t.Union([
  t.Literal("queued"),
  t.Literal("surfaced"),
  t.Literal("dismissed"),
  t.Literal("expired"),
]);
export type ProactiveSignalStatus = Static<typeof ProactiveSignalStatusSchema>;

export const FollowUpStatusSchema = t.Union([
  t.Literal("active"),
  t.Literal("notified"),
  t.Literal("done"),
  t.Literal("orphaned"),
  t.Literal("expired"),
  t.Literal("dismissed"),
]);
export type FollowUpStatus = Static<typeof FollowUpStatusSchema>;

export const FollowUpWatcherKindSchema = t.Union([
  t.Literal("watch"),
  t.Literal("reminder"),
  t.Literal("worker"),
]);
export type FollowUpWatcherKind = Static<typeof FollowUpWatcherKindSchema>;

const ProactiveSignalSchema = t.Object({
  id: t.String(),
  channelId: t.String(),
  accessScope: t.String(),
  audience: t.Union([t.Literal("owner"), t.Literal("public")]),
  source: t.Object({
    kind: t.Union([
      t.Literal("watch"),
      t.Literal("worker"),
      t.Literal("memory"),
      t.Literal("connector"),
      t.Literal("goal"),
    ]),
    ref: t.Optional(t.String()),
  }),
  topic: t.String(),
  title: t.String(),
  summary: t.String(),
  evidence: t.Optional(t.Object({ url: t.Optional(t.String()), text: t.Optional(t.String()) })),
  urgency: ProactiveUrgencySchema,
  observedAt: t.String(),
  expiresAt: t.Optional(t.String()),
  status: ProactiveSignalStatusSchema,
  deliveryMode: t.Optional(ProactiveDeliveryModeSchema),
  surfacedAt: t.Optional(t.String()),
});
export type ProactiveSignalView = Static<typeof ProactiveSignalSchema>;

const FollowUpSchema = t.Object({
  id: t.String(),
  channelId: t.String(),
  accessScope: t.String(),
  subject: t.String(),
  watcher: t.Object({
    kind: FollowUpWatcherKindSchema,
    id: t.String(),
  }),
  cadenceLabel: t.String(),
  status: FollowUpStatusSchema,
  createdAt: t.String(),
  updatedAt: t.String(),
  expiresAt: t.Optional(t.String()),
  lastNotifiedAt: t.Optional(t.String()),
});
export type FollowUpView = Static<typeof FollowUpSchema>;

export const InitiativeGoalStatusSchema = t.Union([
  t.Literal("scheduled"),
  t.Literal("running"),
  t.Literal("ready"),
  t.Literal("delivered"),
  t.Literal("dismissed"),
  t.Literal("expired"),
  t.Literal("failed"),
]);
export type InitiativeGoalStatus = Static<typeof InitiativeGoalStatusSchema>;

export const InitiativeGoalRiskSchema = t.Union([
  t.Literal("low"),
  t.Literal("medium"),
  t.Literal("high"),
]);
export type InitiativeGoalRisk = Static<typeof InitiativeGoalRiskSchema>;

export const InitiativeGoalDeliverySchema = t.Union([
  t.Literal("interrupt"),
  t.Literal("attach"),
  t.Literal("digest"),
  t.Literal("silent"),
]);
export type InitiativeGoalDelivery = Static<typeof InitiativeGoalDeliverySchema>;

const InitiativeGoalSchema = t.Object({
  id: t.String(),
  channelId: t.String(),
  accessScope: t.String(),
  title: t.String(),
  rationale: t.String(),
  plan: t.String(),
  dueAt: t.String(),
  expiresAt: t.String(),
  risk: InitiativeGoalRiskSchema,
  deliveryMode: t.Optional(InitiativeGoalDeliverySchema),
  status: InitiativeGoalStatusSchema,
  createdBy: t.Union([t.Literal("planner"), t.Literal("conversation")]),
  createdAt: t.String(),
  updatedAt: t.String(),
  workerId: t.Optional(t.String()),
  signalId: t.Optional(t.String()),
  lastError: t.Optional(t.String()),
});
export type InitiativeGoalView = Static<typeof InitiativeGoalSchema>;

const ProactivePreferenceSchema = t.Object({
  key: t.String(),
  scope: t.Union([t.Literal("user"), t.Literal("channel")]),
  userId: t.Optional(t.String()),
  channelId: t.Optional(t.String()),
  delivery: t.Object({
    defaultMode: t.Optional(ProactiveDeliveryModeSchema),
    quietHours: t.Optional(t.Object({ start: t.String(), end: t.String() })),
    digestAt: t.Optional(t.String()),
    maxPerDay: t.Optional(t.Number()),
  }),
  topics: t.Readonly(
    t.Array(
      t.Object({
        topic: t.String(),
        mode: ProactiveTopicModeSchema,
        until: t.Optional(t.String()),
      }),
    ),
  ),
  notes: t.Readonly(t.Array(t.String())),
});
export type ProactivePreferenceView = Static<typeof ProactivePreferenceSchema>;

const proactivitySnapshotProperties = {
  signals: t.Readonly(t.Array(ProactiveSignalSchema)),
  signalsTruncated: t.Boolean(),
  followUps: t.Readonly(t.Array(FollowUpSchema)),
  goals: t.Readonly(t.Array(InitiativeGoalSchema)),
  preferences: t.Readonly(t.Array(ProactivePreferenceSchema)),
};

export const ProactivitySnapshotSchema = t.Object(proactivitySnapshotProperties);
export type ProactivitySnapshot = Static<typeof ProactivitySnapshotSchema>;

export const ProactivityReportSchema = t.Object({
  enabled: t.Boolean(),
  ...proactivitySnapshotProperties,
});
export type ProactivityReport = Static<typeof ProactivityReportSchema>;

export const PinoViewerEventSchema = t.Object({
  source: t.Literal("pino"),
  id: t.String(),
  timestamp: t.String(),
  level: t.Number(),
  levelLabel: t.String(),
  kind: t.String(),
  summary: t.String(),
  attributes: t.Record(t.String(), t.Unknown()),
});
export type PinoViewerEvent = Static<typeof PinoViewerEventSchema>;

export const LogsResponseSchema = t.Object({
  items: t.Array(PinoViewerEventSchema),
  nextCursor: t.Union([t.String(), t.Null()]),
});

const ViewerSessionAgentRoleSchema = t.Union([t.Literal("conversation"), t.Literal("worker")]);
export type ViewerSessionAgentRole = Static<typeof ViewerSessionAgentRoleSchema>;

const ViewerSessionSummarySchema = t.Object({
  id: t.String(),
  agentRole: ViewerSessionAgentRoleSchema,
  channelKey: t.String(),
  channelId: t.Optional(t.String()),
  channelName: t.Optional(t.String()),
  created: t.String(),
  modified: t.String(),
  messageCount: t.Number(),
  firstMessage: t.String(),
});
export type ViewerSessionSummary = Static<typeof ViewerSessionSummarySchema>;

export const SessionsResponseSchema = t.Object({
  items: t.Array(ViewerSessionSummarySchema),
  nextCursor: t.Union([t.String(), t.Null()]),
});

export const PiViewerEventKindSchema = t.Union([
  t.Literal("message"),
  t.Literal("thinking_level_change"),
  t.Literal("model_change"),
  t.Literal("usage"),
  t.Literal("compaction"),
  t.Literal("branch_summary"),
  t.Literal("custom"),
  t.Literal("custom_message"),
  t.Literal("context_edit"),
  t.Literal("label"),
  t.Literal("session_info"),
]);
export type PiViewerEventKind = Static<typeof PiViewerEventKindSchema>;

const SurfaceTextRewriteViewSchema = t.Object({
  toolName: t.String(),
  model: t.Object({ provider: t.String(), modelId: t.String() }),
  originalTexts: t.Readonly(t.Array(t.String())),
  rewrittenTexts: t.Readonly(t.Array(t.String())),
});
export type SurfaceTextRewriteView = Static<typeof SurfaceTextRewriteViewSchema>;

const WorkerResultTranslationViewSchema = t.Object({
  workerId: t.String(),
  originalText: t.String(),
  translatedText: t.String(),
  model: t.Object({ provider: t.String(), modelId: t.String() }),
  source: t.Optional(t.Literal("initiative")),
});
export type WorkerResultTranslationView = Static<typeof WorkerResultTranslationViewSchema>;

const PiViewerEventSchema = t.Object({
  source: t.Literal("pi"),
  id: t.String(),
  timestamp: t.String(),
  sessionId: t.String(),
  kind: PiViewerEventKindSchema,
  role: t.Optional(t.String()),
  parentId: t.Union([t.String(), t.Null()]),
  summary: t.Optional(t.String()),
  errorMessage: t.Optional(t.String()),
  content: t.Optional(t.Unknown()),
  workerResultTranslation: t.Optional(WorkerResultTranslationViewSchema),
  surfaceTextRewrite: t.Optional(SurfaceTextRewriteViewSchema),
});
export type PiViewerEvent = Static<typeof PiViewerEventSchema>;

export const SessionDetailResponseSchema = t.Object({
  session: ViewerSessionSummarySchema,
  items: t.Array(PiViewerEventSchema),
  nextCursor: t.Union([t.String(), t.Null()]),
});
export type ViewerSessionDetail = Static<typeof SessionDetailResponseSchema>;

const UserMemorySummarySchema = t.Object({
  userId: t.String(),
  discordId: t.String(),
  displayName: t.String(),
  summary: t.String(),
  impression: t.Number(),
  updatedAt: t.String(),
});
export type UserMemorySummary = Static<typeof UserMemorySummarySchema>;

const UserMemorySchema = t.Object({
  discordId: t.String(),
  displayName: t.String(),
  nickname: t.Optional(t.String()),
  firstName: t.Optional(t.String()),
  lastName: t.Optional(t.String()),
  summary: t.String(),
  impression: t.Number(),
  updatedAt: t.String(),
  facts: t.String(),
  history: t.String(),
  inCommon: t.String(),
  strengthening: t.String(),
  recent: t.String(),
});
export type UserMemory = Static<typeof UserMemorySchema>;

export const UserMemoryResponseSchema = t.Object({
  memory: UserMemorySchema,
});
export type UserMemoryResponse = Static<typeof UserMemoryResponseSchema>;

export const MemoryScopeSchema = t.Object({
  type: t.Literal("guild"),
  guildId: t.String(),
});
export type MemoryScope = Static<typeof MemoryScopeSchema>;

const MemoryScopeSummarySchema = t.Object({
  scope: MemoryScopeSchema,
  entryCount: t.Number(),
  updatedAt: t.Union([t.String(), t.Null()]),
});
export type MemoryScopeSummary = Static<typeof MemoryScopeSummarySchema>;

export const MemoryScopesResponseSchema = t.Object({
  enabled: t.Boolean(),
  items: t.Readonly(t.Array(MemoryScopeSummarySchema)),
  userMemoryEnabled: t.Boolean(),
  users: t.Readonly(t.Array(UserMemorySummarySchema)),
});
export type MemoryScopesResponse = Static<typeof MemoryScopesResponseSchema>;

export const SharedMemoryFileSchema = t.Object({
  scope: SharedMemoryScopeSchema,
  content: t.String(),
  facts: t.Readonly(t.Array(t.String())),
  preferences: t.Readonly(t.Array(t.String())),
  updatedAt: t.String(),
});
export type SharedMemoryFile = Static<typeof SharedMemoryFileSchema>;

export const SharedMemoryGuildSchema = t.Object({
  guildId: t.String(),
  files: t.Readonly(t.Array(SharedMemoryFileSchema)),
});
export type SharedMemoryGuild = Static<typeof SharedMemoryGuildSchema>;

export const LocationFixInputSchema = t.Object(
  {
    latitude: t.Number({ minimum: -90, maximum: 90 }),
    longitude: t.Number({ minimum: -180, maximum: 180 }),
    accuracyMeters: t.Optional(t.Number({ minimum: 0 })),
    headingDegrees: t.Optional(t.Number({ minimum: 0, maximum: 360 })),
    speedMetersPerSecond: t.Optional(t.Number({ minimum: 0 })),
  },
  { additionalProperties: false },
);
export type LocationFixInput = Static<typeof LocationFixInputSchema>;

export const LocationFixSchema = t.Object(
  {
    latitude: t.Number({ minimum: -90, maximum: 90 }),
    longitude: t.Number({ minimum: -180, maximum: 180 }),
    accuracyMeters: t.Optional(t.Number({ minimum: 0 })),
    headingDegrees: t.Optional(t.Number({ minimum: 0, maximum: 360 })),
    speedMetersPerSecond: t.Optional(t.Number({ minimum: 0 })),
    receivedAt: t.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);
export type LocationFix = Static<typeof LocationFixSchema>;

export const LatestLocationResponseSchema = t.Union([LocationFixSchema, t.Null()]);

export const LocationTrailResponseSchema = t.Array(LocationFixSchema);

export const SavedResponseSchema = t.Object({ saved: t.Boolean() });
export type SavedResponse = Static<typeof SavedResponseSchema>;

export const DeletedResponseSchema = t.Object({ deleted: t.Boolean() });
export type DeletedResponse = Static<typeof DeletedResponseSchema>;
