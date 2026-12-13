import type { SessionEntry, SessionInfo } from "@earendil-works/pi-coding-agent";

import { TURN_MARKER_CUSTOM_TYPE } from "@agents/core/agent-turn";
import { SURFACE_TEXT_REWRITE_CUSTOM_TYPE } from "@agents/core/surface-text-rewriter";
import { WORKER_RESULT_TRANSLATION_CUSTOM_TYPE } from "@shared/contracts/worker-result-translation";
import { TURN_CONTEXT_CUSTOM_TYPE } from "@runtime/pi/pi-turn-context";
import { parseDiscordChannelId } from "@shared/kernel/discord-channel-session-key";
import { isRecord } from "@shared/kernel/type-guards";
import type {
  PiViewerEvent,
  SurfaceTextRewriteView,
  ViewerSessionAgentRole,
  ViewerSessionSummary,
  WorkerResultTranslationView,
} from "@klein/webui-api";

const FIRST_MESSAGE_MAX_LENGTH = 240;
const EVENT_SUMMARY_MAX_LENGTH = 500;
const HIDDEN_CUSTOM_TYPES = new Set([TURN_MARKER_CUSTOM_TYPE, TURN_CONTEXT_CUSTOM_TYPE]);

export function isHiddenSessionEntry(entry: SessionEntry): boolean {
  return entry.type === "custom" && HIDDEN_CUSTOM_TYPES.has(entry.customType);
}

export function toViewerSessionSummary(
  info: SessionInfo,
  sessionKey: string,
  agentRole: ViewerSessionAgentRole,
  channelNames?: ReadonlyMap<string, string>,
): ViewerSessionSummary {
  const channelId = agentRole === "conversation" ? parseDiscordChannelId(sessionKey) : undefined;
  const channelName = channelId ? channelNames?.get(channelId) : undefined;
  return {
    id: info.id,
    agentRole,
    channelKey: sessionKey,
    ...(channelId ? { channelId } : {}),
    ...(channelName ? { channelName } : {}),
    created: info.created.toISOString(),
    modified: info.modified.toISOString(),
    messageCount: info.messageCount,
    firstMessage: truncate(info.firstMessage, FIRST_MESSAGE_MAX_LENGTH),
  };
}

export function toViewerEvent(entry: SessionEntry, sessionId: string): PiViewerEvent {
  const base = {
    source: "pi" as const,
    id: entry.id,
    timestamp: entry.timestamp,
    sessionId,
    kind: entry.type,
    parentId: entry.parentId,
  };

  switch (entry.type) {
    case "message": {
      const content = "content" in entry.message ? entry.message.content : undefined;
      const errorMessage =
        "errorMessage" in entry.message && typeof entry.message.errorMessage === "string"
          ? entry.message.errorMessage
          : undefined;
      return {
        ...base,
        role: entry.message.role,
        summary: truncate(
          errorMessage ? `Error: ${errorMessage}` : extractText(content),
          EVENT_SUMMARY_MAX_LENGTH,
        ),
        errorMessage,
        content: sanitizeContent(content),
      };
    }
    case "thinking_level_change":
      return { ...base, summary: entry.thinkingLevel, content: entry.thinkingLevel };
    case "model_change":
      return {
        ...base,
        summary: `${entry.provider}/${entry.modelId}`,
        content: { provider: entry.provider, modelId: entry.modelId },
      };
    case "usage":
      return {
        ...base,
        summary: entry.note ?? entry.kind,
        content: {
          kind: entry.kind,
          provider: entry.provider,
          model: entry.model,
          usage: entry.usage,
          note: entry.note,
        },
      };
    case "compaction":
      return {
        ...base,
        summary: truncate(entry.summary, EVENT_SUMMARY_MAX_LENGTH),
        content: entry.summary,
      };
    case "branch_summary":
      return {
        ...base,
        summary: truncate(entry.summary, EVENT_SUMMARY_MAX_LENGTH),
        content: entry.summary,
      };
    case "custom": {
      const translation =
        entry.customType === WORKER_RESULT_TRANSLATION_CUSTOM_TYPE
          ? toWorkerResultTranslationView(entry.data)
          : undefined;
      const surfaceRewrite =
        entry.customType === SURFACE_TEXT_REWRITE_CUSTOM_TYPE
          ? toSurfaceTextRewriteView(entry.data)
          : undefined;
      return {
        ...base,
        summary: entry.customType,
        content: { customType: entry.customType, data: sanitizeContent(entry.data) },
        ...(translation ? { workerResultTranslation: translation } : {}),
        ...(surfaceRewrite ? { surfaceTextRewrite: surfaceRewrite } : {}),
      };
    }
    case "custom_message":
      return {
        ...base,
        summary: entry.customType,
        content: sanitizeContent(entry.content),
      };
    case "context_edit":
      return {
        ...base,
        summary: entry.targetId,
        content: { targetId: entry.targetId, replacement: sanitizeContent(entry.replacement) },
      };
    case "label":
      return {
        ...base,
        summary: entry.label ?? "",
        content: { targetId: entry.targetId, label: entry.label },
      };
    case "session_info":
      return { ...base, summary: entry.name ?? "", content: entry.name };
    default: {
      const exhaustive: never = entry;
      throw new Error(`Unsupported session entry: ${String(exhaustive)}`);
    }
  }
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .filter((block) => isRecord(block))
    .filter((block) => block.type === "text" || block.type === "thinking")
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

function sanitizeContent(content: unknown): unknown {
  if (Array.isArray(content)) return content.map((item) => sanitizeContent(item));
  if (!isRecord(content)) return content;

  if (content.type === "image" && "data" in content) {
    const { data: _data, ...withoutImageData } = content;
    return { ...withoutImageData, omitted: true };
  }

  return Object.fromEntries(
    Object.entries(content).map(([key, value]) => [key, sanitizeContent(value)]),
  );
}

function toWorkerResultTranslationView(data: unknown): WorkerResultTranslationView | undefined {
  if (!isRecord(data)) return undefined;
  const { workerId, originalText, translatedText, model, source } = data;
  if (
    typeof workerId !== "string" ||
    typeof originalText !== "string" ||
    typeof translatedText !== "string" ||
    !isRecord(model) ||
    typeof model.provider !== "string" ||
    typeof model.modelId !== "string" ||
    (source !== undefined && source !== "initiative")
  ) {
    return undefined;
  }
  return {
    workerId,
    originalText,
    translatedText,
    model: { provider: model.provider, modelId: model.modelId },
    ...(source === "initiative" ? { source } : {}),
  };
}

function toSurfaceTextRewriteView(data: unknown): SurfaceTextRewriteView | undefined {
  if (!isRecord(data)) return undefined;
  const { toolName, model, originalTexts, rewrittenTexts } = data;
  if (
    typeof toolName !== "string" ||
    !isRecord(model) ||
    typeof model.provider !== "string" ||
    typeof model.modelId !== "string"
  ) {
    return undefined;
  }
  const originals = toTextArray(originalTexts);
  const rewrites = toTextArray(rewrittenTexts);
  if (!originals || !rewrites || originals.length !== rewrites.length) {
    return undefined;
  }
  return {
    toolName,
    model: { provider: model.provider, modelId: model.modelId },
    originalTexts: originals,
    rewrittenTexts: rewrites,
  };
}

function toTextArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const texts: string[] = [];
  for (const text of value) {
    if (typeof text !== "string") return undefined;
    texts.push(text);
  }
  return texts;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}
