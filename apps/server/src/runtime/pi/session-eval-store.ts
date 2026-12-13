import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import type { Message } from "@earendil-works/pi-ai";
import {
  parseSessionEntries,
  type AgentSession,
  type FileEntry,
  type SessionEntry,
  type SessionHeader,
} from "@earendil-works/pi-coding-agent";
import type { Logger } from "pino";

import type { DiscordAccessPolicy } from "@modules/discord/domain/discord-access-policy";
import type { DiscordReactionEvent } from "@modules/discord/domain/discord-reaction";
import { parseDiscordChannelId } from "@shared/kernel/discord-channel-session-key";
import { isRecord, parseJson } from "@shared/kernel/type-guards";
import { TURN_CONTEXT_CUSTOM_TYPE } from "./pi-turn-context";

export const DEFAULT_NEGATIVE_FEEDBACK_EMOJIS = ["👎"] as const;

function isDroppedSystemEntry(entry: SessionEntry): boolean {
  return entry.type === "message" && entry.message.role === "system";
}

export interface SentDiscordMessageRecord {
  readonly discordMessageId: string;
  readonly channelId: string;
  readonly sessionKey: string;
  readonly sessionId: string;
  readonly sessionFile?: string;
  readonly assistantEntryId: string;
  readonly toolResultEntryId: string;
  readonly toolCallId: string;
  readonly sentAt: string;
  readonly content: string;
  readonly originalContent?: string;
  readonly ownerFeaturesAllowed: boolean;
}

export interface EvalFeedbackCase {
  readonly version: 1;
  readonly caseId: string;
  readonly createdAt: string;
  readonly sessionFile: string;
  readonly reaction: {
    readonly emoji: string;
    readonly userId: string;
    readonly isOwner: boolean;
    readonly channelId: string;
    readonly guildId?: string;
    readonly messageId: string;
    readonly occurredAt: string;
  };
  readonly sourceSession: {
    readonly sessionId: string;
    readonly sessionKey: string;
    readonly ownerFeaturesAllowed: boolean;
    readonly originalSessionFile?: string;
  };
  readonly slice: {
    readonly upToEntryId: string | null;
    readonly targetAssistantEntryId: string;
    readonly targetToolResultEntryId: string;
    readonly turnStartEntryId?: string;
    readonly turnContextEntryId?: string;
    readonly entryCount: number;
  };
  readonly recordedResponse: {
    readonly content: string;
    readonly toolCallId: string;
    readonly assistantTextBeforeCall?: string;
  };
}

export interface LoadedEvalFeedbackCase {
  readonly caseMeta: EvalFeedbackCase;
  readonly entries: readonly FileEntry[];
  readonly caseFilePath: string;
  readonly sessionFilePath: string;
}

export function isMatchingReactionEmoji(
  emoji: string,
  allowedEmojis: readonly string[] = DEFAULT_NEGATIVE_FEEDBACK_EMOJIS,
): boolean {
  const normalized = emoji.trim();
  return allowedEmojis.some(
    (candidate) => normalized === candidate || normalized.startsWith(candidate),
  );
}

export function buildLinearBranchBeforeEntry(
  entries: readonly FileEntry[],
  targetEntryId: string,
  options: {
    readonly inclusive?: boolean;
    readonly dropSystemMessages?: boolean;
  } = {},
): {
  readonly header: SessionHeader;
  readonly branchEntries: readonly SessionEntry[];
  readonly fileEntries: readonly FileEntry[];
} {
  const header = entries.find((entry): entry is SessionHeader => entry.type === "session");
  if (!header) {
    throw new Error("Session entries are missing a session header");
  }

  const sessionEntries = entries.filter((entry): entry is SessionEntry => entry.type !== "session");
  const byId = new Map<string, SessionEntry>();
  for (const entry of sessionEntries) {
    byId.set(entry.id, entry);
  }

  const targetEntry = byId.get(targetEntryId);
  if (!targetEntry) {
    throw new Error(`Target entry not found in session: ${targetEntryId}`);
  }

  const startId = options.inclusive ? targetEntry.id : targetEntry.parentId;
  const collected: SessionEntry[] = [];
  const visited = new Set<string>();
  let cursorId = startId;

  while (cursorId) {
    if (visited.has(cursorId)) {
      throw new Error(`Cycle detected in session entries at: ${cursorId}`);
    }
    visited.add(cursorId);
    const entry = byId.get(cursorId);
    if (!entry) break;
    collected.push(entry);
    cursorId = entry.parentId;
  }

  collected.reverse();

  const filtered: SessionEntry[] = [];
  if (options.dropSystemMessages) {
    const collectedIndexById = new Map(collected.map((entry, index) => [entry.id, index]));

    for (const entry of collected) {
      if (isDroppedSystemEntry(entry)) continue;
      if (entry.type === "compaction") {
        let nextFirstKeptId = entry.firstKeptEntryId;
        const originalIdx = collectedIndexById.get(entry.firstKeptEntryId);
        const originalEntry = originalIdx === undefined ? undefined : collected[originalIdx];
        if (originalIdx !== undefined && originalEntry && isDroppedSystemEntry(originalEntry)) {
          const replacement = collected
            .slice(originalIdx + 1)
            .find((candidate) => !isDroppedSystemEntry(candidate));
          nextFirstKeptId = replacement?.id ?? entry.id;
        }
        const { systemMessage: _droppedSystemMessage, ...rest } = entry;
        filtered.push(
          nextFirstKeptId === entry.firstKeptEntryId
            ? rest
            : { ...rest, firstKeptEntryId: nextFirstKeptId },
        );
      } else {
        filtered.push(entry);
      }
    }
  } else {
    filtered.push(...collected);
  }

  const relinked: SessionEntry[] = [];
  for (let index = 0; index < filtered.length; index += 1) {
    const entry = filtered[index];
    if (!entry) continue;
    const previous = index === 0 ? undefined : filtered[index - 1];
    const parentId = previous ? previous.id : null;
    if (entry.parentId === parentId) {
      relinked.push(entry);
    } else {
      const updated = { ...entry };
      updated.parentId = parentId;
      relinked.push(updated);
    }
  }

  return {
    header,
    branchEntries: relinked,
    fileEntries: [header, ...relinked],
  };
}

export function findTurnBoundsForAssistantEntry(
  entries: readonly FileEntry[],
  assistantEntryId: string,
): {
  readonly turnStartEntryId?: string;
  readonly turnContextEntryId?: string;
  readonly assistantTextBeforeCall?: string;
  readonly discordSendContent?: string;
} {
  const { branchEntries } = buildLinearBranchBeforeEntry(entries, assistantEntryId, {
    inclusive: true,
  });

  const targetEntry = branchEntries.at(-1);
  let assistantTextBeforeCall: string | undefined;
  let discordSendContent: string | undefined;
  if (targetEntry?.type === "message" && targetEntry.message.role === "assistant") {
    const textBlocks: string[] = [];
    for (const block of targetEntry.message.content) {
      if (block.type === "text" && block.text.trim().length > 0) {
        textBlocks.push(block.text.trim());
      } else if (
        block.type === "toolCall" &&
        block.name === "discord_send" &&
        typeof block.arguments?.content === "string"
      ) {
        discordSendContent = block.arguments.content;
      }
    }
    if (textBlocks.length > 0) {
      assistantTextBeforeCall = textBlocks.join("\n");
    }
  }

  let turnStartEntryId: string | undefined;
  for (let i = branchEntries.length - 2; i >= 0; i -= 1) {
    const entry = branchEntries[i];
    if (entry?.type === "message" && entry.message.role === "user") {
      turnStartEntryId = entry.id;
      break;
    }
  }

  let turnContextEntryId: string | undefined;
  if (turnStartEntryId) {
    const userIndex = branchEntries.findIndex((entry) => entry.id === turnStartEntryId);
    for (let i = userIndex - 1; i >= 0; i -= 1) {
      const entry = branchEntries[i];
      if (entry?.type === "custom" && entry.customType === TURN_CONTEXT_CUSTOM_TYPE) {
        turnContextEntryId = entry.id;
        break;
      }
    }
  }

  return {
    turnStartEntryId,
    turnContextEntryId,
    assistantTextBeforeCall,
    discordSendContent,
  };
}

export function serializeSessionEntriesToJsonl(entries: readonly FileEntry[]): string {
  return `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
}

export class SentMessageSessionIndex {
  private readonly filePath: string;
  private readonly byMessageId = new Map<string, SentDiscordMessageRecord>();
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(agentDir: string, filePath?: string) {
    this.filePath = filePath ?? join(resolve(agentDir), "eval", "sent-messages.jsonl");
  }

  get path(): string {
    return this.filePath;
  }

  async record(entry: SentDiscordMessageRecord): Promise<void> {
    this.byMessageId.set(entry.discordMessageId, entry);
    const previous = this.writeQueue;
    const work = (async () => {
      await previous;
      await mkdir(dirname(this.filePath), { recursive: true });
      await appendFile(this.filePath, `${JSON.stringify(entry)}\n`, "utf8");
    })();
    this.writeQueue = work.catch(() => undefined);
    await work;
  }

  async findByDiscordMessageId(
    discordMessageId: string,
  ): Promise<SentDiscordMessageRecord | undefined> {
    await this.writeQueue;
    const cached = this.byMessageId.get(discordMessageId);
    if (cached) return cached;

    if (!this.loaded) {
      await this.loadFromDisk();
      return this.byMessageId.get(discordMessageId);
    }

    // Why: Re-read in case another process appended while running.
    await this.loadFromDisk();
    return this.byMessageId.get(discordMessageId);
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  private async loadFromDisk(): Promise<void> {
    this.loaded = true;
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch {
      return;
    }

    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = parseJson(trimmed);
        if (isSentDiscordMessageRecord(parsed)) {
          this.byMessageId.set(parsed.discordMessageId, parsed);
        }
      } catch {
        // Why: one malformed index line must not hide the other sent-message records.
      }
    }
  }
}

export class SessionEvalCaseStore {
  private readonly agentDir: string;
  private readonly casesDir: string;
  private readonly index: SentMessageSessionIndex;

  constructor(options: {
    readonly agentDir: string;
    readonly casesDir?: string;
    readonly index?: SentMessageSessionIndex;
  }) {
    this.agentDir = resolve(options.agentDir);
    this.casesDir = options.casesDir ?? join(this.agentDir, "eval", "cases");
    this.index = options.index ?? new SentMessageSessionIndex(this.agentDir);
  }

  get directory(): string {
    return this.casesDir;
  }

  async recordReactionFeedback(
    reaction: DiscordReactionEvent,
    options: {
      readonly ownerUserId?: string;
      readonly allowedEmojis?: readonly string[];
    } = {},
  ): Promise<EvalFeedbackCase | undefined> {
    if (!isMatchingReactionEmoji(reaction.emoji, options.allowedEmojis)) {
      return undefined;
    }

    const existing = await this.findExistingCase(reaction.messageId, reaction.emoji);
    if (existing) return existing;

    const record = await this.index.findByDiscordMessageId(reaction.messageId);
    if (!record) return undefined;

    const sessionFilePath = await this.resolveSessionFile(record);
    if (!sessionFilePath) return undefined;

    const rawSession = await readFile(sessionFilePath, "utf8");
    const entries = parseSessionEntries(rawSession);
    const { branchEntries, fileEntries } = buildLinearBranchBeforeEntry(
      entries,
      record.assistantEntryId,
      { inclusive: false },
    );
    const bounds = findTurnBoundsForAssistantEntry(entries, record.assistantEntryId);

    await mkdir(this.casesDir, { recursive: true });
    const safeTimestamp = reaction.occurredAt.replaceAll(/[:.]/g, "-");
    const caseId = `${safeTimestamp}_${reaction.messageId}`;
    const sessionFileName = `${caseId}.session.jsonl`;
    const caseFileName = `${caseId}.case.json`;

    const caseMeta: EvalFeedbackCase = {
      version: 1,
      caseId,
      createdAt: new Date().toISOString(),
      sessionFile: sessionFileName,
      reaction: {
        emoji: reaction.emoji,
        userId: reaction.userId,
        isOwner: Boolean(options.ownerUserId && reaction.userId === options.ownerUserId),
        channelId: reaction.channelId,
        ...(reaction.guildId ? { guildId: reaction.guildId } : {}),
        messageId: reaction.messageId,
        occurredAt: reaction.occurredAt,
      },
      sourceSession: {
        sessionId: record.sessionId,
        sessionKey: record.sessionKey,
        ownerFeaturesAllowed: record.ownerFeaturesAllowed,
        originalSessionFile: sessionFilePath,
      },
      slice: {
        upToEntryId: branchEntries.at(-1)?.id ?? null,
        targetAssistantEntryId: record.assistantEntryId,
        targetToolResultEntryId: record.toolResultEntryId,
        ...(bounds.turnStartEntryId ? { turnStartEntryId: bounds.turnStartEntryId } : {}),
        ...(bounds.turnContextEntryId ? { turnContextEntryId: bounds.turnContextEntryId } : {}),
        entryCount: branchEntries.length,
      },
      recordedResponse: {
        content: record.content || bounds.discordSendContent || reaction.messageContent || "",
        toolCallId: record.toolCallId,
        ...(bounds.assistantTextBeforeCall
          ? { assistantTextBeforeCall: bounds.assistantTextBeforeCall }
          : {}),
      },
    };

    await writeFile(
      join(this.casesDir, sessionFileName),
      serializeSessionEntriesToJsonl(fileEntries),
      "utf8",
    );
    await writeFile(
      join(this.casesDir, caseFileName),
      `${JSON.stringify(caseMeta, null, 2)}\n`,
      "utf8",
    );

    return caseMeta;
  }

  async listCases(): Promise<readonly EvalFeedbackCase[]> {
    let filenames: string[];
    try {
      filenames = await readdir(this.casesDir);
    } catch {
      return [];
    }

    const cases: EvalFeedbackCase[] = [];
    for (const filename of filenames) {
      if (!filename.endsWith(".case.json")) continue;
      try {
        const raw = await readFile(join(this.casesDir, filename), "utf8");
        const parsed = parseJson(raw);
        if (isEvalFeedbackCase(parsed)) {
          cases.push(parsed);
        }
      } catch {
        // Why: one malformed case file must not hide the other cases.
      }
    }

    return cases.toSorted(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.caseId.localeCompare(a.caseId),
    );
  }

  async loadCase(caseIdOrPath: string): Promise<LoadedEvalFeedbackCase | undefined> {
    const candidatePath =
      isAbsolute(caseIdOrPath) || caseIdOrPath.includes("/")
        ? resolve(caseIdOrPath)
        : join(
            this.casesDir,
            caseIdOrPath.endsWith(".case.json") ? caseIdOrPath : `${caseIdOrPath}.case.json`,
          );

    let caseFilePath = candidatePath;
    let raw: string | undefined;
    try {
      raw = await readFile(caseFilePath, "utf8");
    } catch {
      const all = await this.listCases();
      const matched = all.find(
        (entry) =>
          entry.caseId === caseIdOrPath ||
          entry.reaction.messageId === caseIdOrPath ||
          basename(entry.sessionFile, ".session.jsonl") === caseIdOrPath,
      );
      if (!matched) return undefined;
      caseFilePath = join(this.casesDir, `${matched.caseId}.case.json`);
      raw = await readFile(caseFilePath, "utf8");
    }

    const parsed = parseJson(raw);
    if (!isEvalFeedbackCase(parsed)) {
      throw new Error(`Invalid eval feedback case file: ${caseFilePath}`);
    }
    const caseMeta = parsed;
    const sessionFilePath = join(dirname(caseFilePath), caseMeta.sessionFile);
    const entries = parseSessionEntries(await readFile(sessionFilePath, "utf8"));
    return {
      caseMeta,
      entries,
      caseFilePath,
      sessionFilePath,
    };
  }

  private async findExistingCase(
    messageId: string,
    emoji: string,
  ): Promise<EvalFeedbackCase | undefined> {
    const existing = await this.listCases();
    return existing.find(
      (entry) => entry.reaction.messageId === messageId && entry.reaction.emoji === emoji,
    );
  }

  private async resolveSessionFile(record: SentDiscordMessageRecord): Promise<string | undefined> {
    if (record.sessionFile) {
      try {
        await readFile(record.sessionFile, "utf8");
        return record.sessionFile;
      } catch {
        // Why: fall through to the sessions-directory scan when the recorded file is gone.
      }
    }

    const sessionsRoot = join(this.agentDir, "sessions", "conversation");
    let dirs: string[];
    try {
      dirs = await readdir(sessionsRoot);
    } catch {
      return undefined;
    }

    for (const dir of dirs) {
      const dirPath = join(sessionsRoot, dir);
      let files: string[];
      try {
        files = await readdir(dirPath);
      } catch {
        continue;
      }
      for (const file of files) {
        if (!file.endsWith(".jsonl")) continue;
        if (file.includes(record.sessionId)) {
          return join(dirPath, file);
        }
      }
    }

    return undefined;
  }
}

export interface SessionSentMessageObserverContext {
  readonly sessionKey: string;
  readonly ownerFeaturesAllowed?: boolean;
  readonly logger?: Logger;
}

export interface ObservableEvalSession {
  subscribe: AgentSession["subscribe"];
  readonly sessionManager: Pick<
    AgentSession["sessionManager"],
    "getBranch" | "getSessionId" | "getSessionFile"
  >;
}

export function observeSessionSentMessages(
  index: SentMessageSessionIndex,
  session: ObservableEvalSession,
  context: SessionSentMessageObserverContext,
): () => void {
  return session.subscribe((event) => {
    if (event.type !== "turn_end") return;
    recordTurnEndDiscordMessages(index, session, event.toolResults, context);
  });
}

function recordTurnEndDiscordMessages(
  index: SentMessageSessionIndex,
  session: ObservableEvalSession,
  toolResults: readonly Message[],
  context: SessionSentMessageObserverContext,
): void {
  const sentToolResults = toolResults.filter((message) => {
    if (message.role !== "toolResult" || message.toolName !== "discord_send" || message.isError) {
      return false;
    }
    return extractMessageIds(message.details).length > 0;
  });
  if (sentToolResults.length === 0) return;

  const branch = session.sessionManager.getBranch();
  const byId = new Map(branch.map((entry) => [entry.id, entry]));
  const sessionId = session.sessionManager.getSessionId();
  const sessionFile = session.sessionManager.getSessionFile();
  const channelId = parseDiscordChannelId(context.sessionKey) ?? context.sessionKey;

  const records: SentDiscordMessageRecord[] = [];
  for (const toolResult of sentToolResults) {
    if (toolResult.role !== "toolResult") continue;
    const messageIds = extractMessageIds(toolResult.details);
    if (messageIds.length === 0) continue;

    const toolResultEntry = branch
      .toReversed()
      .find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolCallId === toolResult.toolCallId,
      );
    if (!toolResultEntry) continue;

    let cursorId = toolResultEntry.parentId;
    let assistantEntryId: string | undefined;
    let originalContent = "";
    while (cursorId) {
      const candidate = byId.get(cursorId);
      if (!candidate) break;
      if (candidate.type === "message" && candidate.message.role === "assistant") {
        const call = candidate.message.content.find(
          (block) => block.type === "toolCall" && block.id === toolResult.toolCallId,
        );
        if (call && call.type === "toolCall") {
          assistantEntryId = candidate.id;
          if (typeof call.arguments?.content === "string") {
            originalContent = call.arguments.content;
          }
          break;
        }
      }
      cursorId = candidate.parentId;
    }
    if (!assistantEntryId) continue;

    const sentContent = extractSentContent(toolResult.details) ?? originalContent;
    for (const discordMessageId of messageIds) {
      records.push({
        discordMessageId,
        channelId,
        sessionKey: context.sessionKey,
        sessionId,
        ...(sessionFile ? { sessionFile } : {}),
        assistantEntryId,
        toolResultEntryId: toolResultEntry.id,
        toolCallId: toolResult.toolCallId,
        sentAt: toolResultEntry.timestamp,
        content: sentContent,
        ...(sentContent !== originalContent ? { originalContent } : {}),
        ownerFeaturesAllowed: context.ownerFeaturesAllowed === true,
      });
    }
  }

  for (const record of records) {
    void index.record(record).catch((error: unknown) => {
      context.logger?.warn(
        { err: error, event: "eval_sent_message_index_failed" },
        "Failed to record sent Discord message ID for evaluation",
      );
    });
  }
}

export interface DiscordReactionFeedbackHandlerOptions {
  readonly store: Pick<SessionEvalCaseStore, "recordReactionFeedback">;
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly ownerUserId?: string;
  readonly negativeFeedbackEmojis?: readonly string[];
  readonly logger?: Logger;
  readonly runTask?: (work: () => Promise<void>) => Promise<void>;
}

export function createDiscordReactionFeedbackHandler(
  options: DiscordReactionFeedbackHandlerOptions,
): (reaction: DiscordReactionEvent) => Promise<void> {
  return (reaction) => {
    const target = {
      guildId: reaction.guildId,
      channelId: reaction.parentChannelId ?? reaction.channelId,
      threadId: reaction.threadId,
      userId: reaction.userId,
      userIsBot: reaction.userIsBot,
    };
    if (options.accessPolicy && !options.accessPolicy.canReceive(target)) {
      return Promise.resolve();
    }

    const execute = async (): Promise<void> => {
      try {
        const recorded = await options.store.recordReactionFeedback(reaction, {
          ownerUserId: options.ownerUserId,
          allowedEmojis: options.negativeFeedbackEmojis,
        });
        if (recorded) {
          options.logger?.info(
            {
              event: "eval_feedback_case_recorded",
              caseId: recorded.caseId,
              channelId: reaction.channelId,
              messageId: reaction.messageId,
              emoji: reaction.emoji,
              entryCount: recorded.slice.entryCount,
            },
            "Recorded session evaluation snapshot from Discord reaction",
          );
        }
      } catch (error) {
        options.logger?.warn(
          {
            err: error,
            event: "eval_feedback_case_record_failed",
            channelId: reaction.channelId,
            messageId: reaction.messageId,
            emoji: reaction.emoji,
          },
          "Failed to record session evaluation snapshot from Discord reaction",
        );
      }
    };

    return options.runTask ? options.runTask(execute) : execute();
  };
}

export interface EvalFeedbackObserver {
  readonly index: SentMessageSessionIndex;
  readonly store: SessionEvalCaseStore;
  observeSession(
    session: ObservableEvalSession,
    context: Pick<SessionSentMessageObserverContext, "sessionKey" | "ownerFeaturesAllowed">,
  ): () => void;
  handleReaction(reaction: DiscordReactionEvent): Promise<void>;
  flush(): Promise<void>;
}

export function createEvalFeedbackObserver(options: {
  readonly agentDir: string;
  readonly accessPolicy?: DiscordAccessPolicy;
  readonly ownerUserId?: string;
  readonly negativeFeedbackEmojis?: readonly string[];
  readonly logger?: Logger;
  readonly runTask?: (work: () => Promise<void>) => Promise<void>;
}): EvalFeedbackObserver {
  const index = new SentMessageSessionIndex(options.agentDir);
  const store = new SessionEvalCaseStore({ agentDir: options.agentDir, index });
  const handleReaction = createDiscordReactionFeedbackHandler({
    store,
    accessPolicy: options.accessPolicy,
    ownerUserId: options.ownerUserId,
    negativeFeedbackEmojis: options.negativeFeedbackEmojis,
    logger: options.logger,
    runTask: options.runTask,
  });

  return {
    index,
    store,
    observeSession(session, context) {
      return observeSessionSentMessages(index, session, {
        sessionKey: context.sessionKey,
        ownerFeaturesAllowed: context.ownerFeaturesAllowed,
        logger: options.logger,
      });
    },
    handleReaction,
    flush() {
      return index.flush();
    },
  };
}

function extractMessageIds(details: unknown): string[] {
  if (!isRecord(details) || !Array.isArray(details.messageIds)) return [];
  return details.messageIds.filter((id): id is string => typeof id === "string" && id.length > 0);
}

function extractSentContent(details: unknown): string | undefined {
  return isRecord(details) && typeof details.content === "string" ? details.content : undefined;
}

function isSentDiscordMessageRecord(value: unknown): value is SentDiscordMessageRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value.discordMessageId === "string" &&
    typeof value.channelId === "string" &&
    typeof value.sessionKey === "string" &&
    typeof value.sessionId === "string" &&
    (value.sessionFile === undefined || typeof value.sessionFile === "string") &&
    typeof value.assistantEntryId === "string" &&
    typeof value.toolResultEntryId === "string" &&
    typeof value.toolCallId === "string" &&
    typeof value.sentAt === "string" &&
    typeof value.content === "string" &&
    (value.originalContent === undefined || typeof value.originalContent === "string") &&
    typeof value.ownerFeaturesAllowed === "boolean"
  );
}

function isEvalFeedbackCase(value: unknown): value is EvalFeedbackCase {
  if (!isRecord(value)) return false;
  if (
    value.version !== 1 ||
    typeof value.caseId !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.sessionFile !== "string"
  ) {
    return false;
  }
  const { reaction, sourceSession, slice, recordedResponse } = value;
  if (
    !isRecord(reaction) ||
    !isRecord(sourceSession) ||
    !isRecord(slice) ||
    !isRecord(recordedResponse)
  ) {
    return false;
  }
  return (
    typeof reaction.emoji === "string" &&
    typeof reaction.userId === "string" &&
    typeof reaction.isOwner === "boolean" &&
    typeof reaction.channelId === "string" &&
    (reaction.guildId === undefined || typeof reaction.guildId === "string") &&
    typeof reaction.messageId === "string" &&
    typeof reaction.occurredAt === "string" &&
    typeof sourceSession.sessionId === "string" &&
    typeof sourceSession.sessionKey === "string" &&
    typeof sourceSession.ownerFeaturesAllowed === "boolean" &&
    (sourceSession.originalSessionFile === undefined ||
      typeof sourceSession.originalSessionFile === "string") &&
    (slice.upToEntryId === null || typeof slice.upToEntryId === "string") &&
    typeof slice.targetAssistantEntryId === "string" &&
    typeof slice.targetToolResultEntryId === "string" &&
    (slice.turnStartEntryId === undefined || typeof slice.turnStartEntryId === "string") &&
    (slice.turnContextEntryId === undefined || typeof slice.turnContextEntryId === "string") &&
    typeof slice.entryCount === "number" &&
    typeof recordedResponse.content === "string" &&
    typeof recordedResponse.toolCallId === "string" &&
    (recordedResponse.assistantTextBeforeCall === undefined ||
      typeof recordedResponse.assistantTextBeforeCall === "string")
  );
}
