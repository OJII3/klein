import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pino from "pino";

import {
  createInitialSystemMessage,
  toToolDeclaration,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import type { FileEntry, ModelRuntime } from "@earendil-works/pi-coding-agent";

import { DiscordAgent } from "@agents/discord/discord-agent";
import { createDiscordAgentTools } from "@agents/discord/discord-tools";
import { loadProfile } from "@app/profile";
import { loadPromptFile } from "@app/prompt";
import { DiscordUserDirectory } from "@modules/discord/application/discord-user-directory";
import type { DiscordMessage } from "@modules/discord/domain/discord-message";
import { FileDiscordUserStore } from "@modules/discord/infrastructure/file-discord-user-store";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import { PathHostCommandProbe } from "@modules/host-tooling/infrastructure/path-host-command-probe";
import { FileScheduledTaskStore } from "@modules/scheduling/infrastructure/file-scheduled-task-store";
import { QuickJsWatchCheckRunner } from "@modules/scheduling/infrastructure/quickjs-watch-check-runner";
import { MarkdownUserMemoryStore } from "@modules/user-memory/infrastructure/markdown-user-memory-store";
import { parseDiscordChannelId } from "@shared/kernel/discord-channel-session-key";
import {
  createPiAgentFactory,
  createPiModelRuntime,
  ensureConfiguredModels,
  resolveConfiguredModel,
} from "@runtime/pi/pi-agent-runtime";
import { hostHomeDirectory, hostShellEnvironment } from "@runtime/pi/worker-shell";
import {
  buildLinearBranchBeforeEntry,
  serializeSessionEntriesToJsonl,
  type LoadedEvalFeedbackCase,
} from "@runtime/pi/session-eval-store";
import { createWatchFetchTool } from "@runtime/pi/watch-fetch-tool";

import {
  attachLiveRequestCapture,
  createOfflineContextCapture,
  resolveSafeOfflineModel,
} from "./capture";
import {
  agentMessageToStep,
  extractSessionTurns,
  extractTurnTraceFromEntries,
  findLastMessageRole,
} from "./session-turns";
import type {
  CapturedLlmRequest,
  ExtractedSessionTurn,
  InspectSessionOptions,
  InspectSessionResult,
  RecordedTurnStep,
  RecordedTurnTrace,
  ReplaySessionOptions,
  ReplaySessionResult,
  SessionReplayMode,
} from "./context-inspector-types";

export async function inspectSessionEntries(
  options: InspectSessionOptions,
): Promise<InspectSessionResult> {
  if (options.allTurns && !options.preSliced) {
    const turns = extractSessionTurns(options.entries);
    if (turns.length === 0) {
      const header = options.entries.find((entry) => entry.type === "session");
      return {
        sessionId: header?.id ?? "unknown",
        mode: options.mode ?? "turn-start",
        turns: [],
        requests: [],
      };
    }

    const selected =
      options.maxTurns !== undefined && options.maxTurns > 0
        ? turns.slice(-options.maxTurns)
        : turns;

    let sessionId = "unknown";
    const allRequests: CapturedLlmRequest[] = [];
    let lastTrace: RecordedTurnTrace | undefined;

    for (const turn of selected) {
      const res = await executeSessionSlice(
        {
          ...options,
          turnIndex: turn.turnIndex,
          allTurns: false,
          label: options.label
            ? `${options.label}:turn-${turn.turnIndex}`
            : `turn-${turn.turnIndex}`,
        },
        { liveReplay: false },
      );
      sessionId = res.sessionId;
      if (res.trace) lastTrace = res.trace;
      for (const req of res.requests) {
        allRequests.push({
          ...req,
          index: allRequests.length,
        });
      }
    }

    return {
      sessionId,
      mode: options.mode ?? "turn-start",
      turns,
      ...(lastTrace ? { trace: lastTrace } : {}),
      requests: allRequests,
    };
  }

  const executed = await executeSessionSlice(options, {
    liveReplay: false,
  });
  return {
    sessionId: executed.sessionId,
    mode: executed.mode,
    turns: executed.turns,
    ...(executed.trace ? { trace: executed.trace } : {}),
    requests: executed.requests,
  };
}

export async function inspectFeedbackCase(
  loadedCase: LoadedEvalFeedbackCase,
  options: Omit<
    InspectSessionOptions,
    | "entries"
    | "preSliced"
    | "turnIndex"
    | "allTurns"
    | "maxTurns"
    | "traceSourceEntries"
    | "targetAssistantEntryId"
    | "recordedResponseContent"
    | "assistantTextBeforeCall"
  > = {},
): Promise<InspectSessionResult> {
  const mode = inferFeedbackCaseMode(loadedCase, options.mode);
  const traceSourceEntries = await loadFeedbackTraceEntries(loadedCase);

  return inspectSessionEntries({
    ...options,
    entries: loadedCase.entries,
    mode,
    preSliced: mode === "pre-message",
    ownerFeaturesAllowed:
      options.ownerFeaturesAllowed ?? loadedCase.caseMeta.sourceSession.ownerFeaturesAllowed,
    sessionKey: options.sessionKey ?? loadedCase.caseMeta.sourceSession.sessionKey,
    label: options.label ?? `case:${loadedCase.caseMeta.caseId}`,
    traceSourceEntries,
    targetAssistantEntryId: loadedCase.caseMeta.slice.targetAssistantEntryId,
    recordedResponseContent: loadedCase.caseMeta.recordedResponse.content,
    assistantTextBeforeCall: loadedCase.caseMeta.recordedResponse.assistantTextBeforeCall,
  });
}

export async function replaySessionEntries(
  options: ReplaySessionOptions,
): Promise<ReplaySessionResult> {
  const executed = await executeSessionSlice(options, {
    liveReplay: true,
    modelRuntime: options.modelRuntime,
  });
  return {
    sessionId: executed.sessionId,
    mode: executed.mode,
    turns: executed.turns,
    ...(executed.trace ? { trace: executed.trace } : {}),
    sentMessages: executed.sentMessages,
    ...(executed.finalAssistantText ? { finalAssistantText: executed.finalAssistantText } : {}),
    replaySteps: executed.replaySteps,
    requests: executed.requests,
  };
}

export async function replayFeedbackCase(
  loadedCase: LoadedEvalFeedbackCase,
  options: Omit<
    ReplaySessionOptions,
    | "entries"
    | "preSliced"
    | "turnIndex"
    | "allTurns"
    | "maxTurns"
    | "traceSourceEntries"
    | "targetAssistantEntryId"
    | "recordedResponseContent"
    | "assistantTextBeforeCall"
  > = {},
): Promise<ReplaySessionResult> {
  const mode = inferFeedbackCaseMode(loadedCase, options.mode);
  const traceSourceEntries = await loadFeedbackTraceEntries(loadedCase);

  return replaySessionEntries({
    ...options,
    entries: loadedCase.entries,
    mode,
    preSliced: mode === "pre-message",
    ownerFeaturesAllowed:
      options.ownerFeaturesAllowed ?? loadedCase.caseMeta.sourceSession.ownerFeaturesAllowed,
    sessionKey: options.sessionKey ?? loadedCase.caseMeta.sourceSession.sessionKey,
    label: options.label ?? `case:${loadedCase.caseMeta.caseId}`,
    traceSourceEntries,
    targetAssistantEntryId: loadedCase.caseMeta.slice.targetAssistantEntryId,
    recordedResponseContent: loadedCase.caseMeta.recordedResponse.content,
    assistantTextBeforeCall: loadedCase.caseMeta.recordedResponse.assistantTextBeforeCall,
  });
}

function inferFeedbackCaseMode(
  loadedCase: LoadedEvalFeedbackCase,
  explicitMode?: SessionReplayMode,
): SessionReplayMode {
  if (explicitMode) return explicitMode;
  const lastRole = findLastMessageRole(loadedCase.entries);
  return loadedCase.caseMeta.slice.turnStartEntryId && lastRole === "user"
    ? "turn-start"
    : "pre-message";
}

async function loadFeedbackTraceEntries(
  loadedCase: LoadedEvalFeedbackCase,
): Promise<readonly FileEntry[]> {
  const originalPath = loadedCase.caseMeta.sourceSession.originalSessionFile;
  if (originalPath) {
    try {
      const raw = await readFile(originalPath, "utf8");
      const { parseSessionEntries } = await import("@earendil-works/pi-coding-agent");
      const parsed = parseSessionEntries(raw);
      if (parsed.length > 0) {
        return parsed;
      }
    } catch {}
  }
  return loadedCase.entries;
}

async function executeSessionSlice(
  options: InspectSessionOptions,
  exec: {
    readonly liveReplay: boolean;
    readonly modelRuntime?: ModelRuntime;
  },
): Promise<{
  readonly sessionId: string;
  readonly mode: SessionReplayMode;
  readonly turns: readonly ExtractedSessionTurn[];
  readonly trace?: RecordedTurnTrace;
  readonly sentMessages: readonly string[];
  readonly finalAssistantText?: string;
  readonly replaySteps: readonly RecordedTurnStep[];
  readonly requests: readonly CapturedLlmRequest[];
}> {
  const header = options.entries.find((entry) => entry.type === "session");
  if (!header) {
    throw new Error("Session entries are missing a session header");
  }

  const profileName = options.profile ?? "klein";
  const profileConfig = await loadProfile(profileName);
  const systemPrompt =
    options.systemPromptOverride ??
    (await loadPromptFile(options.systemPromptFile ?? profileConfig.systemPromptFile));
  const skillsDirectories = options.skillsDirectories ?? profileConfig.skillsDirectories;

  const sessionKey = options.sessionKey ?? "discord-channel:inspect";
  const channelId = parseDiscordChannelId(sessionKey) ?? "ch-inspect";
  const ownerFeaturesAllowed = options.ownerFeaturesAllowed ?? false;
  const ownerUserId = options.ownerUserId ?? "owner-inspect";
  const mode: SessionReplayMode = options.mode ?? "turn-start";

  const turns = extractSessionTurns(options.entries);
  const tempRoot = await mkdtemp(join(tmpdir(), "klein-context-inspect-"));
  const previousAgentDirEnv = process.env.PI_CODING_AGENT_DIR;

  const offlineCapture = !exec.liveReplay
    ? await createOfflineContextCapture({
        runtimeAgentDir: options.runtimeAgentDir,
        captureProviderPayload: options.captureProviderPayload ?? true,
      })
    : undefined;
  const liveCapture = exec.liveReplay
    ? attachLiveRequestCapture(
        exec.modelRuntime ??
          (await createPiModelRuntime(resolve(options.runtimeAgentDir ?? ".runtime/pi"))),
      )
    : undefined;

  const activeCapture = liveCapture ?? offlineCapture;
  if (!activeCapture) {
    throw new Error("Failed to initialize context capture");
  }
  const activeRuntime = activeCapture.modelRuntime;
  const captureExtension = activeCapture.captureExtension;
  const capturedRequests = activeCapture.requests;
  const setNextLabel = (label: string | undefined): void => {
    activeCapture.setNextLabel(label);
  };

  try {
    const provider = options.provider ?? "opencode-go";
    const modelId = options.model ?? "deepseek-v4.1-flash";
    if (exec.liveReplay) {
      await ensureConfiguredModels(activeRuntime, [{ provider, model: modelId }]);
    }
    const resolvedModel = exec.liveReplay
      ? resolveConfiguredModel(provider, modelId, activeRuntime)
      : resolveSafeOfflineModel(provider, modelId, activeRuntime);

    let sliceEntries: readonly FileEntry[];
    let targetTurn: ExtractedSessionTurn | undefined;
    let trace: RecordedTurnTrace | undefined;

    if (options.preSliced) {
      sliceEntries = options.entries;
      trace = extractTurnTraceFromEntries(options.traceSourceEntries ?? options.entries, {
        targetAssistantEntryId: options.targetAssistantEntryId,
        recordedResponseContent: options.recordedResponseContent,
        assistantTextBeforeCall: options.assistantTextBeforeCall,
      });
    } else {
      if (turns.length === 0) {
        return {
          sessionId: header.id,
          mode,
          turns,
          sentMessages: [],
          replaySteps: [],
          requests: [],
        };
      }
      const rawIndex = options.turnIndex ?? turns.length - 1;
      const normalizedIndex = rawIndex < 0 ? turns.length + rawIndex : rawIndex;
      targetTurn = turns[normalizedIndex];
      if (!targetTurn) {
        throw new Error(
          `Turn index ${rawIndex} is out of range for session with ${turns.length} turns`,
        );
      }

      if (mode === "turn-start") {
        sliceEntries = buildLinearBranchBeforeEntry(options.entries, targetTurn.userEntryId, {
          inclusive: false,
          dropSystemMessages: true,
        }).fileEntries;
      } else {
        const targetAssistantId =
          options.targetAssistantEntryId ??
          targetTurn.discordSendAssistantEntryId ??
          targetTurn.firstAssistantEntryId;
        sliceEntries = targetAssistantId
          ? buildLinearBranchBeforeEntry(options.entries, targetAssistantId, {
              inclusive: false,
              dropSystemMessages: false,
            }).fileEntries
          : buildLinearBranchBeforeEntry(options.entries, targetTurn.userEntryId, {
              inclusive: true,
              dropSystemMessages: false,
            }).fileEntries;
      }

      trace = extractTurnTraceFromEntries(options.traceSourceEntries ?? options.entries, {
        turnIndex: options.targetAssistantEntryId ? undefined : targetTurn.turnIndex,
        targetAssistantEntryId: options.targetAssistantEntryId,
        recordedResponseContent:
          options.recordedResponseContent ?? targetTurn.discordSendContents.at(-1),
        assistantTextBeforeCall: options.assistantTextBeforeCall,
      });
    }

    const sliceRoot = join(tempRoot, "slice");
    const agentDir = join(sliceRoot, "pi");
    const sessionDir = join(agentDir, "sessions", "conversation", encodeURIComponent(sessionKey));
    await mkdir(sessionDir, { recursive: true });
    await writeFile(
      join(agentDir, "settings.json"),
      JSON.stringify({ cacheWarming: "off" }),
      "utf8",
    );

    if (options.runtimeAgentDir) {
      await copyOptionalDir(
        join(resolve(options.runtimeAgentDir), "user-memory"),
        join(sliceRoot, "user-memory"),
      );
    }

    const normalizedEntries = normalizeSessionCwd(sliceEntries, process.cwd());
    const safeTimestamp = header.timestamp.replaceAll(/[:.]/g, "-");
    const sessionFilePath = join(sessionDir, `${safeTimestamp}_${header.id}.jsonl`);
    await writeFile(sessionFilePath, serializeSessionEntriesToJsonl(normalizedEntries), "utf8");

    const sentMessages: string[] = [];
    const channelApi: Pick<
      DiscordChannelApi,
      | "readMessage"
      | "readMessages"
      | "sendMessage"
      | "sendChoices"
      | "sendTyping"
      | "sendAudio"
      | "sendImage"
    > = {
      async readMessage(target) {
        return createFallbackSampleDiscordMessage(target.channelId, target.messageId);
      },
      async readMessages(target) {
        const message = createFallbackSampleDiscordMessage(target.channelId, "replay-message");
        return [
          {
            id: message.id,
            channelId: message.channelId,
            occurredAt: message.occurredAt,
            author: message.author,
            content: message.content,
            attachments: [],
          },
        ];
      },
      async sendMessage(_channelId, content) {
        sentMessages.push(content);
        return [`replay-sent-${sentMessages.length}`];
      },
      async sendChoices() {
        throw new Error("Unexpected choice send");
      },
      async sendTyping() {},
      async sendAudio() {},
      async sendImage() {
        return [];
      },
    };

    const watchToolCatalog = { tools: [createWatchFetchTool({ agentDir })] };
    const watchCheckRunner = new QuickJsWatchCheckRunner({ tools: watchToolCatalog.tools });
    const scheduledTaskStore = new FileScheduledTaskStore(join(sliceRoot, "schedules"));
    const userMemoryStore = new MarkdownUserMemoryStore(join(sliceRoot, "user-memory"));
    const discordUserDirectory = new DiscordUserDirectory(
      new FileDiscordUserStore(join(sliceRoot, "discord-users.json")),
      pino({ level: "silent" }),
    );

    let createdSession:
      | Parameters<NonNullable<Parameters<typeof createPiAgentFactory>[0]["onSessionCreated"]>>[0]
      | undefined;

    const factory = createPiAgentFactory({
      agentDir,
      characterName: profileConfig.characterName,
      llm: {
        provider: resolvedModel.provider,
        model: resolvedModel.id,
        thinkingLevel: options.thinkingLevel ?? "low",
      },
      skillsDirectories,
      logger: pino({ level: "silent" }),
      modelRuntime: activeRuntime,
      sessionMode: "resume",
      watchToolCatalog,
      extraExtensions: [captureExtension],
      onSessionCreated: (session) => {
        createdSession = session;
      },
    });

    const agent = await DiscordAgent.create(factory, channelId, systemPrompt, {
      sessionKey,
      ownerFeaturesAllowed,
      ownerUserId,
      tools: (toolContext) =>
        createDiscordAgentTools({
          analyzeImage: toolContext.analyzeImage,
          channelApi,
          channelId,
          hostCommandProbe: ownerFeaturesAllowed
            ? new PathHostCommandProbe(hostShellEnvironment(process.env, hostHomeDirectory()).PATH)
            : undefined,
          ownerFeaturesAllowed,
          ownerUserId,
          requesterUserId: toolContext.requesterId,
          scheduledTaskStore,
          watchCheckRunner,
          userMemoryStore,
          discordUserDirectory,
        }),
    });

    setNextLabel(options.label ?? `${header.id}:${mode}`);

    try {
      if (!createdSession) {
        throw new Error("Failed to capture underlying Pi AgentSession");
      }

      const initialMessageCount = createdSession.messages.length;

      if (mode === "turn-start") {
        const turn = targetTurn ?? turns.at(-1);
        if (!turn) {
          throw new Error("No user turn found to execute in turn-start mode");
        }
        await createdSession.prompt(turn.userText, {
          images: turn.images.length > 0 ? [...turn.images] : undefined,
          source: "rpc",
        });
      } else {
        if (createdSession.agent.state.messages.length === 0) {
          throw new Error("Cannot inspect/replay pre-message snapshot with empty messages");
        }
        if (createdSession.agent.state.messages.at(-1)?.role === "assistant") {
          throw new Error(
            "Cannot inspect/replay pre-message snapshot when the last message is already an assistant message",
          );
        }
        if (!createdSession.agent.state.messages.some((message) => message.role === "system")) {
          const initialSystem = createInitialSystemMessage(
            createdSession.systemPrompt,
            createdSession.agent.state.tools.map(toToolDeclaration),
          );
          if (initialSystem) {
            createdSession.agent.state.messages = [
              initialSystem,
              ...createdSession.agent.state.messages,
            ];
          }
        }
        await createdSession.agent.continue();
      }

      const newMessages = createdSession.messages.slice(initialMessageCount);
      const replaySteps = exec.liveReplay
        ? newMessages.map((message) => agentMessageToStep(message))
        : [];
      const lastMessage = createdSession.messages.at(-1);
      const finalAssistantText =
        exec.liveReplay && lastMessage && lastMessage.role === "assistant"
          ? extractAssistantText(lastMessage)
          : undefined;

      return {
        sessionId: header.id,
        mode,
        turns,
        ...(trace ? { trace } : {}),
        sentMessages,
        ...(finalAssistantText ? { finalAssistantText } : {}),
        replaySteps,
        requests: [...capturedRequests],
      };
    } finally {
      agent.dispose();
    }
  } finally {
    offlineCapture?.dispose();
    if (previousAgentDirEnv === undefined) {
      delete process.env.PI_CODING_AGENT_DIR;
    } else {
      process.env.PI_CODING_AGENT_DIR = previousAgentDirEnv;
    }
    await rm(tempRoot, { recursive: true, force: true });
  }
}

async function copyOptionalDir(src: string, dest: string): Promise<void> {
  try {
    const { cp } = await import("node:fs/promises");
    await cp(src, dest, { recursive: true });
  } catch {}
}

function extractAssistantText(message: AssistantMessage): string | undefined {
  const parts = message.content
    .filter((block) => block.type === "text" && block.text.trim().length > 0)
    .map((block) => (block.type === "text" ? block.text.trim() : ""));
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function normalizeSessionCwd(entries: readonly FileEntry[], cwd: string): FileEntry[] {
  return entries.map((entry) => (entry.type === "session" ? { ...entry, cwd } : entry));
}

function createFallbackSampleDiscordMessage(channelId: string, messageId: string): DiscordMessage {
  return {
    id: messageId,
    channelId,
    guildId: "guild-inspect",
    channelName: "inspect",
    occurredAt: "2026-10-14T09:30:00.000Z",
    author: {
      id: "user-inspect",
      username: "user",
      displayName: "User",
      bot: false,
    },
    content: "Placeholder message fetched during local session replay.",
    images: [],
  };
}
