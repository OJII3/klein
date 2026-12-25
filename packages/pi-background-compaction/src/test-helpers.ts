import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import {
  createExtensionRuntime,
  DefaultResourceLoader,
  ExtensionRunner,
  ModelRegistry,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type Extension,
  type ExtensionContext,
  type ExtensionFactory,
  type ExtensionUIContext,
  type SessionBeforeCompactEvent,
  type SessionEntry,
  type SessionShutdownEvent,
  type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";

import type { BackgroundCompactionLogger, BackgroundCompactionPreparation } from "./index";

async function createTestModelRuntime(): Promise<ModelRuntime> {
  return ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
}

const sharedTestModelRuntime = await createTestModelRuntime();

export function createTestModelRegistry(
  runtime: ModelRuntime = sharedTestModelRuntime,
): ModelRegistry {
  return new ModelRegistry(runtime);
}

export function createStubUsage(overrides: Partial<Usage> = {}): Usage {
  return {
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    ...overrides,
  };
}

export function createStubAssistantMessage(
  overrides: Partial<AssistantMessage> = {},
): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: "test",
    model: "test-model",
    usage: createStubUsage(),
    stopReason: "stop",
    timestamp: 1_794_000_000_000,
    ...overrides,
  };
}

export function createStubExtensionUIContext(): ExtensionUIContext {
  const runner = new ExtensionRunner(
    [],
    createExtensionRuntime(),
    "/tmp",
    SessionManager.inMemory(),
    createTestModelRegistry(),
  );
  return runner.getUIContext();
}

export function createStubExtensionContext(
  overrides: Partial<ExtensionContext> = {},
): ExtensionContext {
  return {
    ui: overrides.ui ?? createStubExtensionUIContext(),
    mode: overrides.mode ?? "print",
    hasUI: overrides.hasUI ?? false,
    cwd: overrides.cwd ?? "/tmp",
    sessionManager: overrides.sessionManager ?? SessionManager.inMemory(),
    modelRegistry: overrides.modelRegistry ?? createTestModelRegistry(),
    model: overrides.model,
    scopedModels: overrides.scopedModels ?? [],
    thinkingLevel: overrides.thinkingLevel,
    isIdle: overrides.isIdle ?? (() => true),
    isProjectTrusted: overrides.isProjectTrusted ?? (() => true),
    signal: overrides.signal,
    abort: overrides.abort ?? (() => undefined),
    hasPendingMessages: overrides.hasPendingMessages ?? (() => false),
    shutdown: overrides.shutdown ?? (() => undefined),
    getContextUsage: overrides.getContextUsage ?? (() => undefined),
    compact: overrides.compact ?? (() => undefined),
    getSystemPrompt: overrides.getSystemPrompt ?? (() => ""),
  };
}

export async function loadTestExtension(factory: ExtensionFactory): Promise<Extension> {
  const loader = new DefaultResourceLoader({
    cwd: "/tmp",
    agentDir: "/tmp",
    settingsManager: SettingsManager.inMemory(),
    extensionFactories: [factory],
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const ext = loader.getExtensions().extensions[0];
  if (!ext) {
    throw new Error("Failed to load test extension");
  }
  return ext;
}

export function createStubTurnEndEvent(overrides: Partial<TurnEndEvent> = {}): TurnEndEvent {
  return {
    type: "turn_end",
    turnIndex: overrides.turnIndex ?? 0,
    message: overrides.message ?? createStubAssistantMessage(),
    toolResults: overrides.toolResults ?? [],
    messageEntryId: overrides.messageEntryId ?? "msg-1",
    toolResultEntryIds: overrides.toolResultEntryIds ?? [],
    entries: overrides.entries ?? [],
    continue: overrides.continue ?? false,
    context: overrides.context ?? {
      contextEntries: [],
      contextMessages: [],
      llmMessages: [],
      pendingMessages: [],
      canContinue: false,
    },
    outcome: overrides.outcome ?? "completed",
  };
}

export function createStubCompactionPreparation(
  overrides: Partial<BackgroundCompactionPreparation> = {},
): BackgroundCompactionPreparation {
  return {
    firstKeptEntryId: overrides.firstKeptEntryId ?? "entry-1",
    messagesToSummarize: overrides.messagesToSummarize ?? [],
    turnPrefixMessages: overrides.turnPrefixMessages ?? [],
    isSplitTurn: overrides.isSplitTurn ?? false,
    tokensBefore: overrides.tokensBefore ?? 1000,
    previousSummary: overrides.previousSummary,
    fileOps: overrides.fileOps ?? {
      read: new Set<string>(),
      written: new Set<string>(),
      edited: new Set<string>(),
    },
    settings: overrides.settings ?? SettingsManager.inMemory().getCompactionSettings(),
  };
}

export function createStubSessionBeforeCompactEvent(
  overrides: Partial<SessionBeforeCompactEvent> & {
    readonly preparation: BackgroundCompactionPreparation;
    readonly branchEntries: SessionEntry[];
  },
): SessionBeforeCompactEvent {
  return {
    type: "session_before_compact",
    reason: overrides.reason ?? "threshold",
    willRetry: overrides.willRetry ?? false,
    signal: overrides.signal ?? new AbortController().signal,
    customInstructions: overrides.customInstructions,
    preparation: overrides.preparation,
    branchEntries: overrides.branchEntries,
  };
}

export function createStubSessionShutdownEvent(
  overrides: Partial<SessionShutdownEvent> = {},
): SessionShutdownEvent {
  return {
    type: "session_shutdown",
    reason: overrides.reason ?? "quit",
    targetSessionFile: overrides.targetSessionFile,
  };
}

export interface StubLoggerEntry {
  readonly meta: Record<string, unknown>;
  readonly message: string;
}

export function createStubLogger(entries: StubLoggerEntry[] = []): BackgroundCompactionLogger {
  return {
    child: () => createStubLogger(entries),
    error: (meta, message) => {
      entries.push({ meta, message });
    },
  };
}
