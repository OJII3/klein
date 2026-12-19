import { t } from "elysia";

export const ErrorBodySchema = t.Object({
  error: t.String(),
});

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

export const SessionParamsSchema = t.Object({
  sessionId: t.String({ minLength: 1, maxLength: 100 }),
});

export const SessionQuerySchema = t.Object({
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 200 })),
  cursor: t.Optional(t.String({ minLength: 1, maxLength: 4096 })),
});

export const ToolUsageQuerySchema = t.Object({
  days: t.Optional(t.Numeric({ minimum: 1, maximum: 365 })),
  tzOffsetMinutes: t.Optional(t.Numeric({ minimum: -720, maximum: 840 })),
  scope: t.Optional(
    t.Union([
      t.Literal("conversation"),
      t.Literal("worker"),
      t.Literal("coding"),
      t.Literal("standalone"),
      t.Literal("all"),
    ]),
  ),
});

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

const MemoryScopeSchema = t.Union([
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

export const MemoryGuildFileBodySchema = t.Object({
  scope: MemoryScopeSchema,
  content: t.String({ maxLength: 200_000 }),
});

export const MemoryGuildDeleteBodySchema = t.Object({
  scope: MemoryScopeSchema,
});

export const HealthResponseSchema = t.Object({ ok: t.Boolean() });

export const MetaResponseSchema = t.Object({ displayName: t.String() });

export const ChannelsResponseSchema = t.Object({
  items: t.Array(t.Object({ channelId: t.String(), name: t.String() })),
});

export const GuildsResponseSchema = t.Object({
  items: t.Array(t.Object({ guildId: t.String(), name: t.String() })),
});

const DailyToolCountSchema = t.Object({ calls: t.Number(), errors: t.Number() });

export const ToolUsageReportSchema = t.Object({
  totalCalls: t.Number(),
  totalErrors: t.Number(),
  sessionCount: t.Number(),
  tools: t.Readonly(
    t.Array(
      t.Object({
        name: t.String(),
        calls: t.Number(),
        errors: t.Number(),
        lastCalledAt: t.Union([t.String(), t.Null()]),
      }),
    ),
  ),
  mcpServers: t.Readonly(
    t.Array(
      t.Object({
        name: t.String(),
        calls: t.Number(),
        errors: t.Number(),
        toolCount: t.Number(),
        lastCalledAt: t.Union([t.String(), t.Null()]),
      }),
    ),
  ),
  daily: t.Readonly(
    t.Array(
      t.Object({
        date: t.String(),
        calls: t.Number(),
        errors: t.Number(),
        tools: t.Record(t.String(), DailyToolCountSchema),
      }),
    ),
  ),
});

export const SkillsReportSchema = t.Object({
  profile: t.String(),
  directory: t.String(),
  directoryExists: t.Boolean(),
  skills: t.Readonly(
    t.Array(
      t.Object({
        name: t.String(),
        description: t.String(),
        source: t.String(),
        files: t.Readonly(t.Array(t.Object({ path: t.String(), size: t.Number() }))),
        modelInvocable: t.Boolean(),
        requirements: t.Readonly(t.Array(t.Union([t.Literal("browser"), t.Literal("coding")]))),
        availability: t.Object({
          conversation: t.Boolean(),
          ownerWorker: t.Boolean(),
          linkedUserWorker: t.Boolean(),
        }),
        promptEntry: t.Union([t.String(), t.Null()]),
      }),
    ),
  ),
  diagnostics: t.Readonly(
    t.Array(
      t.Object({
        type: t.Union([t.Literal("warning"), t.Literal("error")]),
        message: t.String(),
        path: t.Optional(t.String()),
      }),
    ),
  ),
});

export const SkillFileContentSchema = t.Object({ path: t.String(), content: t.String() });

const ProactiveSignalSchema = t.Object(
  {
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
    urgency: t.Union([
      t.Literal("now"),
      t.Literal("today"),
      t.Literal("digest"),
      t.Literal("silent"),
    ]),
    observedAt: t.String(),
    expiresAt: t.Optional(t.String()),
    status: t.Union([
      t.Literal("queued"),
      t.Literal("surfaced"),
      t.Literal("dismissed"),
      t.Literal("expired"),
    ]),
    deliveryMode: t.Optional(
      t.Union([
        t.Literal("interrupt"),
        t.Literal("attach"),
        t.Literal("digest"),
        t.Literal("silent"),
      ]),
    ),
    surfacedAt: t.Optional(t.String()),
  },
  { additionalProperties: true },
);

const FollowUpSchema = t.Object(
  {
    id: t.String(),
    channelId: t.String(),
    accessScope: t.String(),
    subject: t.String(),
    watcher: t.Object({
      kind: t.Union([t.Literal("watch"), t.Literal("reminder"), t.Literal("worker")]),
      id: t.String(),
    }),
    cadenceLabel: t.String(),
    status: t.Union([
      t.Literal("active"),
      t.Literal("notified"),
      t.Literal("done"),
      t.Literal("orphaned"),
      t.Literal("expired"),
      t.Literal("dismissed"),
    ]),
    createdAt: t.String(),
    updatedAt: t.String(),
    expiresAt: t.Optional(t.String()),
    lastNotifiedAt: t.Optional(t.String()),
  },
  { additionalProperties: true },
);

const InitiativeGoalSchema = t.Object(
  {
    id: t.String(),
    channelId: t.String(),
    accessScope: t.String(),
    title: t.String(),
    rationale: t.String(),
    plan: t.String(),
    dueAt: t.String(),
    expiresAt: t.String(),
    risk: t.Union([t.Literal("low"), t.Literal("medium"), t.Literal("high")]),
    deliveryMode: t.Optional(
      t.Union([
        t.Literal("interrupt"),
        t.Literal("attach"),
        t.Literal("digest"),
        t.Literal("silent"),
      ]),
    ),
    status: t.Union([
      t.Literal("scheduled"),
      t.Literal("running"),
      t.Literal("ready"),
      t.Literal("delivered"),
      t.Literal("dismissed"),
      t.Literal("expired"),
      t.Literal("failed"),
    ]),
    createdBy: t.Union([t.Literal("planner"), t.Literal("conversation")]),
    createdAt: t.String(),
    updatedAt: t.String(),
    workerId: t.Optional(t.String()),
    signalId: t.Optional(t.String()),
    lastError: t.Optional(t.String()),
  },
  { additionalProperties: true },
);

const ProactivePreferenceSchema = t.Object(
  {
    key: t.String(),
    scope: t.Union([t.Literal("user"), t.Literal("channel")]),
    userId: t.Optional(t.String()),
    channelId: t.Optional(t.String()),
    delivery: t.Object({
      defaultMode: t.Optional(
        t.Union([
          t.Literal("interrupt"),
          t.Literal("attach"),
          t.Literal("digest"),
          t.Literal("silent"),
        ]),
      ),
      quietHours: t.Optional(t.Object({ start: t.String(), end: t.String() })),
      digestAt: t.Optional(t.String()),
      maxPerDay: t.Optional(t.Number()),
    }),
    topics: t.Readonly(
      t.Array(
        t.Object({
          topic: t.String(),
          mode: t.Union([t.Literal("allow"), t.Literal("mute"), t.Literal("urgent-only")]),
          until: t.Optional(t.String()),
        }),
      ),
    ),
    notes: t.Readonly(t.Array(t.String())),
  },
  { additionalProperties: true },
);

export const ProactivityReportSchema = t.Object({
  enabled: t.Boolean(),
  signals: t.Readonly(t.Array(ProactiveSignalSchema)),
  signalsTruncated: t.Boolean(),
  followUps: t.Readonly(t.Array(FollowUpSchema)),
  goals: t.Readonly(t.Array(InitiativeGoalSchema)),
  preferences: t.Readonly(t.Array(ProactivePreferenceSchema)),
});

export const PinoViewerEventSchema = t.Object(
  {
    source: t.Literal("pino"),
    id: t.String(),
    timestamp: t.String(),
    level: t.Number(),
    levelLabel: t.String(),
    kind: t.String(),
    summary: t.String(),
    attributes: t.Record(t.String(), t.Unknown()),
  },
  { additionalProperties: true },
);

export const LogsResponseSchema = t.Object({
  items: t.Array(PinoViewerEventSchema),
  nextCursor: t.Union([t.String(), t.Null()]),
});

const ViewerSessionSummarySchema = t.Object(
  {
    id: t.String(),
    agentRole: t.Union([t.Literal("conversation"), t.Literal("worker")]),
    channelKey: t.String(),
    channelId: t.Optional(t.String()),
    channelName: t.Optional(t.String()),
    created: t.String(),
    modified: t.String(),
    messageCount: t.Number(),
    firstMessage: t.String(),
  },
  { additionalProperties: true },
);

export const SessionsResponseSchema = t.Object({
  items: t.Array(ViewerSessionSummarySchema),
  nextCursor: t.Union([t.String(), t.Null()]),
});

const PiViewerEventSchema = t.Object(
  {
    source: t.Literal("pi"),
    id: t.String(),
    timestamp: t.String(),
    sessionId: t.String(),
    kind: t.Union([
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
    ]),
    role: t.Optional(t.String()),
    parentId: t.Union([t.String(), t.Null()]),
    summary: t.Optional(t.String()),
    errorMessage: t.Optional(t.String()),
    content: t.Optional(t.Unknown()),
    workerResultTranslation: t.Optional(
      t.Object({
        workerId: t.String(),
        originalText: t.String(),
        translatedText: t.String(),
        model: t.Object({ provider: t.String(), modelId: t.String() }),
        source: t.Optional(t.Literal("initiative")),
      }),
    ),
    surfaceTextRewrite: t.Optional(
      t.Object({
        toolName: t.String(),
        model: t.Object({ provider: t.String(), modelId: t.String() }),
        originalTexts: t.Readonly(t.Array(t.String())),
        rewrittenTexts: t.Readonly(t.Array(t.String())),
      }),
    ),
  },
  { additionalProperties: true },
);

export const SessionDetailResponseSchema = t.Object({
  session: ViewerSessionSummarySchema,
  items: t.Array(PiViewerEventSchema),
  nextCursor: t.Union([t.String(), t.Null()]),
});

const UserMemorySummarySchema = t.Object({
  userId: t.String(),
  discordId: t.String(),
  displayName: t.String(),
  summary: t.String(),
  impression: t.Number(),
  updatedAt: t.String(),
});

export const MemoryScopesResponseSchema = t.Object({
  enabled: t.Boolean(),
  items: t.Readonly(
    t.Array(
      t.Object({
        scope: t.Object({ type: t.Literal("guild"), guildId: t.String() }),
        entryCount: t.Number(),
        updatedAt: t.Union([t.String(), t.Null()]),
      }),
    ),
  ),
  userMemoryEnabled: t.Boolean(),
  users: t.Readonly(t.Array(UserMemorySummarySchema)),
});

export const UserMemoryResponseSchema = t.Object({
  memory: t.Object(
    {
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
    },
    { additionalProperties: true },
  ),
});

export const SharedMemoryGuildSchema = t.Object({
  guildId: t.String(),
  files: t.Readonly(
    t.Array(
      t.Object({
        scope: MemoryScopeSchema,
        content: t.String(),
        facts: t.Readonly(t.Array(t.String())),
        preferences: t.Readonly(t.Array(t.String())),
        updatedAt: t.String(),
      }),
    ),
  ),
});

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

export const LatestLocationResponseSchema = t.Union([LocationFixSchema, t.Null()]);

export const LocationTrailResponseSchema = t.Array(LocationFixSchema);

export const SavedResponseSchema = t.Object({ saved: t.Boolean() });

export const DeletedResponseSchema = t.Object({ deleted: t.Boolean() });
