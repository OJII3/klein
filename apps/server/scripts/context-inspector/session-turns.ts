import type { ImageContent } from "@earendil-works/pi-ai";
import { SessionManager, type FileEntry, type SessionEntry } from "@earendil-works/pi-coding-agent";

import { isRecord } from "@shared/kernel/type-guards";
import { TURN_CONTEXT_CUSTOM_TYPE } from "@runtime/pi/pi-turn-context";
import { buildLinearBranchBeforeEntry } from "@runtime/pi/session-eval-store";

import { isUnknownArray } from "./json-helpers";
import type {
  AgentMessage,
  ExtractedSessionTurn,
  RecordedTurnStep,
  RecordedTurnTrace,
} from "./context-inspector-types";

export function extractSessionTurns(entries: readonly FileEntry[]): ExtractedSessionTurn[] {
  if (entries.length === 0) return [];
  const manager = SessionManager.inMemory(process.cwd(), undefined, [...entries]);
  const branch = manager.getBranch();
  const turns: ExtractedSessionTurn[] = [];
  let current:
    | {
        turnIndex: number;
        userEntryId: string;
        timestamp: string;
        userText: string;
        images: readonly ImageContent[];
        turnContextEntryId?: string;
        hasTurnContext: boolean;
        firstAssistantEntryId?: string;
        discordSendAssistantEntryId?: string;
        assistantEntryId?: string;
        assistantText?: string;
        discordSendContents: string[];
      }
    | undefined;
  let pendingTurnContextEntryId: string | undefined;

  for (const entry of branch) {
    if (entry.type === "custom" && entry.customType === TURN_CONTEXT_CUSTOM_TYPE) {
      pendingTurnContextEntryId = entry.id;
      continue;
    }

    if (entry.type !== "message") continue;
    const message = entry.message;

    if (message.role === "user") {
      if (current) {
        turns.push(current);
      }
      const { userText, images } = extractUserMessageParts(message.content);
      current = {
        turnIndex: turns.length,
        userEntryId: entry.id,
        timestamp: entry.timestamp,
        userText,
        images,
        turnContextEntryId: pendingTurnContextEntryId,
        hasTurnContext: pendingTurnContextEntryId !== undefined,
        discordSendContents: [],
      };
      pendingTurnContextEntryId = undefined;
      continue;
    }

    if (!current || message.role !== "assistant") continue;

    if (!current.firstAssistantEntryId) {
      current.firstAssistantEntryId = entry.id;
    }
    current.assistantEntryId = entry.id;

    const textParts: string[] = [];
    for (const block of message.content) {
      if (block.type === "text" && block.text.trim().length > 0) {
        textParts.push(block.text.trim());
      } else if (
        block.type === "toolCall" &&
        block.name === "discord_send" &&
        typeof block.arguments?.content === "string"
      ) {
        if (!current.discordSendAssistantEntryId) {
          current.discordSendAssistantEntryId = entry.id;
        }
        current.discordSendContents.push(block.arguments.content);
      }
    }
    if (textParts.length > 0) {
      current.assistantText = textParts.join("\n");
    }
  }

  if (current) {
    turns.push(current);
  }
  return turns;
}

export function extractTurnTraceFromEntries(
  entries: readonly FileEntry[],
  options: {
    readonly turnIndex?: number;
    readonly targetAssistantEntryId?: string;
    readonly recordedResponseContent?: string;
    readonly assistantTextBeforeCall?: string;
  } = {},
): RecordedTurnTrace | undefined {
  if (entries.length === 0) return undefined;

  const manager = SessionManager.inMemory(process.cwd(), undefined, [...entries]);
  const branch = options.targetAssistantEntryId
    ? (() => {
        try {
          return buildLinearBranchBeforeEntry(entries, options.targetAssistantEntryId, {
            inclusive: true,
          }).branchEntries;
        } catch {
          return manager.getBranch();
        }
      })()
    : manager.getBranch();

  let startUserIdx = -1;
  if (options.targetAssistantEntryId) {
    for (let i = branch.length - 1; i >= 0; i -= 1) {
      const entry = branch[i];
      if (entry && entry.type === "message" && entry.message.role === "user") {
        startUserIdx = i;
        break;
      }
    }
  } else {
    const turns = extractSessionTurns(entries);
    if (turns.length === 0) return undefined;
    const rawIdx = options.turnIndex ?? turns.length - 1;
    const normalizedIdx = rawIdx < 0 ? turns.length + rawIdx : rawIdx;
    const targetTurn = turns[normalizedIdx];
    if (!targetTurn) return undefined;
    startUserIdx = branch.findIndex((entry) => entry.id === targetTurn.userEntryId);
  }

  if (startUserIdx < 0) return undefined;

  let turnContextText: string | undefined;
  for (let i = startUserIdx - 1; i >= 0; i -= 1) {
    const prev = branch[i];
    if (!prev) continue;
    if (prev.type === "custom" && prev.customType === TURN_CONTEXT_CUSTOM_TYPE) {
      turnContextText = renderCustomContent(prev.data);
      break;
    }
    if (prev.type === "message") break;
  }

  const startEntry = branch[startUserIdx];
  if (!startEntry) return undefined;
  const userText =
    startEntry.type === "message" && startEntry.message.role === "user"
      ? extractUserMessageParts(startEntry.message.content).userText
      : undefined;

  const steps: RecordedTurnStep[] = [];
  for (let i = startUserIdx; i < branch.length; i += 1) {
    const entry = branch[i];
    if (!entry) continue;
    if (i > startUserIdx && entry.type === "message" && entry.message.role === "user") {
      break;
    }
    const step = sessionEntryToStep(entry);
    if (step) {
      steps.push(step);
    }
  }

  return {
    ...(options.turnIndex !== undefined ? { turnIndex: options.turnIndex } : {}),
    turnStartEntryId: startEntry.id,
    ...(turnContextText ? { turnContextText } : {}),
    ...(userText !== undefined ? { userText } : {}),
    steps,
    ...(options.recordedResponseContent !== undefined
      ? { recordedResponseContent: options.recordedResponseContent }
      : {}),
    ...(options.assistantTextBeforeCall !== undefined
      ? { assistantTextBeforeCall: options.assistantTextBeforeCall }
      : {}),
  };
}

function extractUserMessageParts(content: unknown): {
  readonly userText: string;
  readonly images: readonly ImageContent[];
} {
  if (typeof content === "string") {
    return { userText: content, images: [] };
  }
  if (!isUnknownArray(content)) {
    return { userText: "", images: [] };
  }

  const textParts: string[] = [];
  const images: ImageContent[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      textParts.push(block.text);
    } else if (
      block.type === "image" &&
      typeof block.data === "string" &&
      typeof block.mimeType === "string"
    ) {
      images.push({
        type: "image",
        data: block.data,
        mimeType: block.mimeType,
      });
    }
  }
  return { userText: textParts.join("\n"), images };
}

export function findLastMessageRole(entries: readonly FileEntry[]): string | undefined {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry?.type === "message") return entry.message.role;
  }
  return undefined;
}

function renderCustomContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (isUnknownArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (isRecord(block) && typeof block.text === "string" && block.text.length > 0) {
        parts.push(block.text);
      }
    }
    return parts.join("\n");
  }
  if (isRecord(content)) {
    if (typeof content.content === "string") return content.content;
    return JSON.stringify(content, null, 2);
  }
  return "";
}

function sessionEntryToStep(entry: SessionEntry): RecordedTurnStep | undefined {
  if (entry.type === "custom") {
    return {
      entryId: entry.id,
      timestamp: entry.timestamp,
      role: "custom",
      customType: entry.customType,
      text: renderCustomContent(entry.data),
      imageCount: 0,
    };
  }
  if (entry.type === "custom_message") {
    return {
      entryId: entry.id,
      timestamp: entry.timestamp,
      role: "custom",
      customType: entry.customType,
      text: renderCustomContent(entry.content),
      imageCount: 0,
    };
  }
  if (entry.type !== "message") return undefined;
  return agentMessageToStep(entry.message, entry.id, entry.timestamp);
}

export function agentMessageToStep(
  message: AgentMessage,
  entryId?: string,
  timestamp?: string,
): RecordedTurnStep {
  const customType =
    "customType" in message && typeof message.customType === "string"
      ? message.customType
      : undefined;
  const toolName =
    "toolName" in message && typeof message.toolName === "string" ? message.toolName : undefined;
  const isError =
    "isError" in message && typeof message.isError === "boolean" ? message.isError : undefined;

  const textParts: string[] = [];
  const thinkingParts: string[] = [];
  const toolCalls: Array<{ id: string; name: string; arguments: unknown }> = [];
  let imageCount = 0;

  if ("content" in message) {
    if (typeof message.content === "string") {
      textParts.push(message.content);
    } else if (Array.isArray(message.content)) {
      for (const block of message.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && "text" in block && typeof block.text === "string") {
          textParts.push(block.text);
        } else if (
          block.type === "thinking" &&
          "thinking" in block &&
          typeof block.thinking === "string"
        ) {
          thinkingParts.push(block.thinking);
        } else if (block.type === "toolCall" && "name" in block) {
          toolCalls.push({
            id: "id" in block ? block.id : "",
            name: block.name,
            arguments: "arguments" in block ? block.arguments : {},
          });
        } else if (block.type === "image") {
          imageCount += 1;
        }
      }
    }
  }

  return {
    ...(entryId ? { entryId } : {}),
    ...(timestamp ? { timestamp } : {}),
    role: message.role,
    ...(customType ? { customType } : {}),
    ...(toolName ? { toolName } : {}),
    ...(isError !== undefined ? { isError } : {}),
    ...(thinkingParts.length > 0 ? { thinking: thinkingParts.join("\n") } : {}),
    text: textParts.join("\n"),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    imageCount,
  };
}
