import pino from "pino";

import { DiscordAgent } from "@agents/discord/discord-agent";
import type { AgentFactory } from "@agents/core/agent-factory";
import type {
  AgentConversationMessage,
  AgentRuntime,
  AgentTurnProgress,
} from "@agents/core/agent-runtime";
import type { AgentEvent } from "@shared/contracts/agent-event";
import type { AgentTurn } from "@agents/core/agent-turn";
import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import type {
  WorkerControl,
  WorkerScope,
  WorkerStartInput,
} from "@shared/contracts/worker-control";
import { DiscordOperatingState } from "@modules/discord/domain/discord-operating-state";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { ScheduledTaskStore } from "@modules/scheduling/ports/scheduled-task-store";
import type { WatchCheckRunner } from "@modules/scheduling/ports/watch-check-runner";
import { parseAccessScope } from "@shared/kernel/access";
import { TaskCoordinator } from "@shared/contracts/task-coordinator";

import { AgentCoordinator, type AgentCoordinatorDependencies } from "./agent-coordinator";
import { MemoryInbox } from "../testing/memory-inbox";

export interface TestHarness {
  readonly agentCoordinator: AgentCoordinator;
  readonly inbox: MemoryInbox;
  readonly taskCoordinator: TaskCoordinator;
  readonly workerStarts: WorkerStartInput[];
  readonly workerSends: {
    readonly scope: WorkerScope;
    readonly workerId: string;
    readonly message: string;
  }[];
  readonly channelLocationCalls: string[];
  readonly createdSessionKeys: string[];
  readonly prompts: Map<string, AgentTurn[]>;
  readonly ownerFeaturesAllowed: boolean[];
  readonly interruptedNotes: string[];
}

type CreateHarnessOptions = Pick<
  AgentCoordinatorDependencies,
  | "channelSessionStateStore"
  | "accessPolicy"
  | "dmAccessMode"
  | "requestDmAccess"
  | "characterName"
  | "ownerUserId"
  | "sharedMemoryCoordinator"
  | "channelRuleStore"
  | "userMemoryCoordinator"
  | "userMemoryStore"
  | "proactive"
  | "initiative"
  | "workerResultTranslator"
  | "workerResultTranslateTargetLanguage"
> & {
  readonly agentCreationGate?: Promise<void>;
  readonly scheduledTaskStore?: ScheduledTaskStore;
  readonly inbox?: MemoryInbox;
  readonly operatingState?: DiscordOperatingState;
  readonly watchCheckRunner?: WatchCheckRunner;
  readonly workerSendResult?: boolean;
  readonly replyWithMessage?: boolean;
  readonly directMessage?: boolean;
  readonly runtime?: {
    readonly promptGate?: Promise<void>;
    readonly error?: Error;
    readonly turnProgress?:
      AgentTurnProgress | ((eventId: string, sessionKey: string) => AgentTurnProgress);
    readonly recentConversation?: readonly AgentConversationMessage[];
  };
};

export function createHarness(options: CreateHarnessOptions = {}): TestHarness {
  const {
    agentCreationGate,
    scheduledTaskStore,
    inbox: providedInbox,
    operatingState: providedOperatingState,
    watchCheckRunner,
    workerSendResult = false,
    replyWithMessage = false,
    directMessage = false,
    runtime = {},
    ...coordinatorOptions
  } = options;
  const resolvedWatchCheckRunner: WatchCheckRunner = watchCheckRunner ?? {
    async run() {
      throw new Error("Unexpected watch check");
    },
  };
  const inbox = providedInbox ?? new MemoryInbox();
  const operatingState = providedOperatingState ?? new DiscordOperatingState();
  const taskCoordinator = new TaskCoordinator();
  const channelLocationCalls: string[] = [];
  const createdSessionKeys: string[] = [];
  const prompts = new Map<string, AgentTurn[]>();
  const ownerFeaturesAllowedBySession: boolean[] = [];
  const interruptedNotes: string[] = [];
  const workerStarts: WorkerStartInput[] = [];
  const workerSends: { scope: WorkerScope; workerId: string; message: string }[] = [];
  const workers: WorkerControl = {
    async start(input) {
      workerStarts.push(input);
      return input.id ?? `worker-${workerStarts.length}`;
    },
    async send(scope, workerId, message) {
      workerSends.push({ scope, workerId, message });
      return workerSendResult;
    },
    async close() {
      return false;
    },
    list() {
      return [];
    },
    scopeOf() {
      return undefined;
    },
  };
  const sentHooks = new Map<string, () => void>();
  const agentFactory: AgentFactory = {
    async create(_definition, createTools, creationOptions): Promise<AgentRuntime> {
      createdSessionKeys.push(creationOptions.sessionKey);
      ownerFeaturesAllowedBySession.push(creationOptions.ownerFeaturesAllowed ?? false);
      if (agentCreationGate) await agentCreationGate;

      const channelId = creationOptions.sessionKey.slice("discord-channel:".length);
      const channelPrompts = prompts.get(channelId) ?? [];
      prompts.set(channelId, channelPrompts);
      createTools({ requesterId: () => undefined });

      return {
        async prompt(turn) {
          if (runtime.promptGate) await runtime.promptGate;
          if (runtime.error) throw runtime.error;
          channelPrompts.push(turn);
          if (replyWithMessage) sentHooks.get(creationOptions.sessionKey)?.();
        },
        getTurnProgress(eventId) {
          const progress = runtime.turnProgress;
          if (typeof progress === "function") return progress(eventId, creationOptions.sessionKey);
          return progress ?? "none";
        },
        async markInterrupted(eventId) {
          interruptedNotes.push(eventId);
        },
        getRecentConversation() {
          return runtime.recentConversation ?? [];
        },
        async compactForHandoff() {
          return "previous conversation summary";
        },
        dispose() {},
      };
    },
  };
  const message = createMessage("test-channel", "test-message", "テスト");
  const channelApi: DiscordChannelApi = {
    async sendTyping() {},
    async sendMessage() {},
    async sendChoices() {
      throw new Error("Unexpected choice send");
    },
    async sendAudio() {},
    async sendImage() {
      return [];
    },
    async readMessage() {
      return message;
    },
    async readMessages() {
      throw new Error("Unexpected message list read");
    },
    async getChannelLocation(channelId) {
      channelLocationCalls.push(channelId);
      return directMessage ? { channelId } : { guildId: "guild-123", channelId };
    },
    async getOrCreateDirectMessageChannel() {
      return undefined;
    },
  };

  return {
    agentCoordinator: new AgentCoordinator({
      ...coordinatorOptions,
      inbox,
      operatingState,
      workers,
      createDiscordAgent: (
        channelId,
        sessionKey,
        handoffContext,
        accessScope,
        ownerFeaturesAllowed,
      ) =>
        DiscordAgent.create(agentFactory, channelId, "system prompt", {
          accessScope: parseAccessScope(accessScope),
          sessionKey,
          handoffContext,
          ownerFeaturesAllowed,
          ownerUserId: coordinatorOptions.ownerUserId,
          tools: (_toolContext, hooks) => {
            sentHooks.set(sessionKey, hooks.onMessageSent);
            return [];
          },
        }),
      channelApi,
      logger: pino({ level: "silent" }),
      scheduledTaskStore,
      watchCheckRunner: resolvedWatchCheckRunner,
      taskCoordinator,
    }),
    inbox,
    taskCoordinator,
    workerStarts,
    workerSends,
    channelLocationCalls,
    createdSessionKeys,
    prompts,
    ownerFeaturesAllowed: ownerFeaturesAllowedBySession,
    interruptedNotes,
  };
}

export function createProactiveStub(
  overrides: Partial<NonNullable<AgentCoordinatorDependencies["proactive"]>> = {},
): NonNullable<AgentCoordinatorDependencies["proactive"]> {
  return {
    async getContext() {
      return {};
    },
    async markPendingSignalsSurfaced() {},
    async ingestWatchSignal() {
      throw new Error("Unexpected watch signal ingest");
    },
    async markSignalsSurfaced() {},
    async collectDueDigests() {
      return [];
    },
    async markWatcherCompleted() {},
    ...overrides,
  };
}

export function createMessage(
  channelId: string,
  id: string,
  content: string,
  options: Pick<
    DiscordMessage,
    "guildId" | "parentChannelId" | "threadId" | "mentionsSelf" | "replyTo"
  > & {
    readonly author?: DiscordMessage["author"];
    readonly images?: DiscordMessage["images"];
  } = {},
): DiscordMessage {
  return {
    author: {
      bot: false,
      id: "user-123",
      username: "user",
      displayName: "ユーザー",
    },
    channelId,
    content,
    id,
    occurredAt: "2026-10-14T09:30:42.123Z",
    ...options,
    images: options.images ?? [],
  };
}

export function eventText(event: AgentEvent | undefined): string {
  return (
    event?.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n\n") ?? ""
  );
}
