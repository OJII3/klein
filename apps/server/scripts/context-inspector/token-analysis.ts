import {
  getSystemMessageText,
  type Message,
  type SystemMessage,
  type Tool,
} from "@earendil-works/pi-ai";

import { isRecord } from "@shared/kernel/type-guards";
import { TURN_CONTEXT_CUSTOM_TYPE } from "@runtime/pi/pi-turn-context";

import { isUnknownArray } from "./json-helpers";
import type {
  AgentMessage,
  AnalyzedMessageSummary,
  AnalyzedSystemSection,
  AnalyzedToolSummary,
  CapturedAgentMessageEntry,
  CapturedLlmRequest,
  ContextTokenAnalysis,
  PrefixStabilityReport,
  ProviderPayloadView,
} from "./context-inspector-types";

export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let asciiChars = 0;
  let nonAsciiChars = 0;
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint !== undefined && codePoint <= 0x7f) asciiChars += 1;
    else nonAsciiChars += 1;
  }
  return Math.ceil(asciiChars / 4 + nonAsciiChars / 1.5);
}

export function analyzeCapturedRequest(request: CapturedLlmRequest): ContextTokenAnalysis {
  const systemSections = extractSystemSections(request.systemMessages);
  const tools = request.tools.map(summarizeTool);

  const messages: AnalyzedMessageSummary[] = [];
  for (const [index, message] of request.transcriptMessages.entries()) {
    if (message.role === "system") continue;
    const text = renderMessageTextForDisplay(message);
    const imageCount = countMessageImages(message);
    const matchedMeta = findMatchingContextMeta(request.contextWithSystem, message, index);
    const customType = matchedMeta?.customType;
    const kind = classifyMessageKind(message, customType);
    messages.push({
      index,
      role: message.role,
      kind,
      ...(customType ? { customType } : {}),
      chars: text.length,
      estimatedTokens: estimateTextTokens(text) + imageCount * 258,
      imageCount,
      preview: toPreview(text),
    });
  }

  const systemPromptChars = request.systemPrompt.length;
  const systemPromptTokens = estimateTextTokens(request.systemPrompt);
  const toolsTotalChars = tools.reduce((sum, tool) => sum + tool.totalChars, 0);
  const toolsTotalTokens = tools.reduce((sum, tool) => sum + tool.estimatedTokens, 0);
  const messagesTotalChars = messages.reduce((sum, message) => sum + message.chars, 0);
  const messagesTotalTokens = messages.reduce((sum, message) => sum + message.estimatedTokens, 0);
  const totalChars = systemPromptChars + toolsTotalChars + messagesTotalChars;
  const totalEstimatedTokens = systemPromptTokens + toolsTotalTokens + messagesTotalTokens;
  const providerView = extractProviderPayloadView(request.model.api, request.providerPayload);

  return {
    requestIndex: request.index,
    ...(request.label ? { label: request.label } : {}),
    model: request.model,
    systemPromptChars,
    systemPromptTokens,
    systemSections,
    tools,
    toolsTotalChars,
    toolsTotalTokens,
    messages,
    messagesTotalChars,
    messagesTotalTokens,
    totalChars,
    totalEstimatedTokens,
    ...(providerView ? { providerView } : {}),
  };
}

export function comparePrefixStability(
  previous: CapturedLlmRequest,
  current: CapturedLlmRequest,
): PrefixStabilityReport {
  const prevSerializedMessages = previous.transcriptMessages.map((message) =>
    JSON.stringify(stripTimestamps(message)),
  );
  const currSerializedMessages = current.transcriptMessages.map((message) =>
    JSON.stringify(stripTimestamps(message)),
  );

  let firstDiffIndex: number | undefined;
  const maxSharedMessages = Math.min(prevSerializedMessages.length, currSerializedMessages.length);
  for (let i = 0; i < maxSharedMessages; i += 1) {
    if (prevSerializedMessages[i] !== currSerializedMessages[i]) {
      firstDiffIndex = i;
      break;
    }
  }
  if (
    firstDiffIndex === undefined &&
    prevSerializedMessages.length !== currSerializedMessages.length
  ) {
    firstDiffIndex = maxSharedMessages;
  }

  const prevFull = prevSerializedMessages.join("\n");
  const currFull = currSerializedMessages.join("\n");
  const sharedTranscriptChars = commonPrefixLength(prevFull, currFull);
  const firstDiffMessage =
    firstDiffIndex !== undefined ? current.transcriptMessages[firstDiffIndex] : undefined;

  let providerStability: PrefixStabilityReport["providerPayload"];
  if (previous.providerPayload !== undefined && current.providerPayload !== undefined) {
    const prevNormalized = normalizeProviderPayloadForCache(
      previous.model.api,
      previous.providerPayload,
    );
    const currNormalized = normalizeProviderPayloadForCache(
      current.model.api,
      current.providerPayload,
    );
    const prevJson = JSON.stringify(prevNormalized);
    const currJson = JSON.stringify(currNormalized);
    const sharedChars = commonPrefixLength(prevJson, currJson);
    providerStability = {
      sharedPrefixChars: sharedChars,
      previousTotalChars: prevJson.length,
      currentTotalChars: currJson.length,
      ratio: prevJson.length > 0 ? sharedChars / prevJson.length : 1,
      firstDiffPath: findFirstJsonDiffPath(prevNormalized, currNormalized),
    };
  }

  return {
    previousIndex: previous.index,
    currentIndex: current.index,
    transcript: {
      sharedPrefixChars: sharedTranscriptChars,
      previousTotalChars: prevFull.length,
      currentTotalChars: currFull.length,
      ratio: prevFull.length > 0 ? sharedTranscriptChars / prevFull.length : 1,
      ...(firstDiffIndex !== undefined ? { firstDiffIndex } : {}),
      ...(firstDiffMessage
        ? {
            firstDiffLabel: `${firstDiffMessage.role}:${classifyMessageKind(firstDiffMessage)}`,
          }
        : {}),
    },
    ...(providerStability ? { providerPayload: providerStability } : {}),
  };
}

export function summarizeAgentMessage(
  message: AgentMessage,
  index: number,
): CapturedAgentMessageEntry {
  const role = message.role;
  const customType =
    "customType" in message && typeof message.customType === "string"
      ? message.customType
      : undefined;
  const toolName =
    "toolName" in message && typeof message.toolName === "string" ? message.toolName : undefined;
  const isError =
    "isError" in message && typeof message.isError === "boolean" ? message.isError : undefined;

  let text = "";
  let imageCount = 0;

  if ("content" in message) {
    if (typeof message.content === "string") {
      text = message.content;
    } else if (Array.isArray(message.content)) {
      const parts: string[] = [];
      for (const block of message.content) {
        if (!block || typeof block !== "object") continue;
        if (block.type === "text" && "text" in block && typeof block.text === "string") {
          parts.push(block.text);
        } else if (block.type === "image") {
          imageCount += 1;
          parts.push(`[image:${"mimeType" in block ? block.mimeType : "unknown"}]`);
        } else if (block.type === "toolCall" && "name" in block) {
          parts.push(
            `[toolCall ${block.name}(${JSON.stringify("arguments" in block ? block.arguments : {})})]`,
          );
        } else if (block.type === "thinking" && "thinking" in block) {
          parts.push(`[thinking: ${block.thinking}]`);
        }
      }
      text = parts.join("\n");
    }
  }

  return {
    index,
    role,
    ...(customType ? { customType } : {}),
    ...(toolName ? { toolName } : {}),
    ...(isError !== undefined ? { isError } : {}),
    text,
    imageCount,
  };
}

export function findMatchingContextMeta(
  contextWithSystem: readonly CapturedAgentMessageEntry[],
  message: Message,
  _transcriptIndex: number,
): CapturedAgentMessageEntry | undefined {
  const rendered = renderMessageTextForDisplay(message);
  return contextWithSystem.find(
    (entry) =>
      entry.role !== "system" &&
      (entry.text === rendered ||
        (entry.role === "custom" && message.role === "user" && entry.text === rendered)),
  );
}

export function renderMessageTextForDisplay(message: Message): string {
  if (message.role === "system") return getSystemMessageText(message);
  if (typeof message.content === "string") return message.content;

  const parts: string[] = [];
  for (const block of message.content) {
    if (block.type === "text") {
      parts.push(block.text);
    } else if (block.type === "image") {
      parts.push(`[image:${block.mimeType}]`);
    } else if (block.type === "toolCall") {
      parts.push(`[toolCall ${block.name}(${JSON.stringify(block.arguments)})]`);
    } else if (block.type === "thinking") {
      parts.push(`[thinking: ${block.thinking}]`);
    }
  }
  return parts.join("\n");
}

function extractSystemSections(systemMessages: readonly SystemMessage[]): AnalyzedSystemSection[] {
  const merged = new Map<string, string>();
  for (const message of systemMessages) {
    if (!message.sections) continue;
    for (const [name, value] of Object.entries(message.sections)) {
      if (value === null) merged.delete(name);
      else merged.set(name, value);
    }
  }
  return [...merged.entries()].map(([name, value]) => ({
    name,
    chars: value.length,
    tokens: estimateTextTokens(value),
  }));
}

function summarizeTool(tool: Tool): AnalyzedToolSummary {
  const description = tool.description ?? "";
  const schemaText = JSON.stringify(tool.parameters ?? {});
  const totalChars = tool.name.length + description.length + schemaText.length;
  return {
    name: tool.name,
    description,
    descriptionChars: description.length,
    schemaChars: schemaText.length,
    totalChars,
    estimatedTokens: estimateTextTokens(`${tool.name}\n${description}\n${schemaText}`),
  };
}

function classifyMessageKind(message: Message, customType?: string): string {
  if (customType === TURN_CONTEXT_CUSTOM_TYPE) return "turn-context";
  if (customType === "klein-context-handoff") return "context-handoff";
  if (customType === "klein-image-analysis") return "image-analysis";
  if (customType === "klein-image-analysis-error") return "image-analysis-error";
  if (customType) return `custom:${customType}`;
  if (message.role === "user") {
    const text = renderMessageTextForDisplay(message);
    if (text.includes("<event-metadata>")) return "event";
    if (text.includes("<previous-conversation-context>")) return "context-handoff";
    if (text.includes("<image-analysis")) return "image-analysis";
    if (
      text.includes("<user-memory>") ||
      text.includes("<shared-memory>") ||
      text.includes("<channel-rule>")
    ) {
      return "turn-context";
    }
    return "user";
  }
  if (message.role === "assistant") {
    return message.content.some((block) => block.type === "toolCall")
      ? "assistant-tool-call"
      : "assistant-text";
  }
  if (message.role === "toolResult") {
    return `tool-result:${message.toolName}`;
  }
  return message.role;
}

function countMessageImages(message: Message): number {
  if (message.role === "system" || typeof message.content === "string") return 0;
  return message.content.filter((block) => block.type === "image").length;
}

function extractProviderPayloadView(
  api: string,
  payload: unknown,
): ProviderPayloadView | undefined {
  if (!isRecord(payload)) return undefined;

  if (api === "google-generative-ai" || api === "google-vertex") {
    const config = isRecord(payload.config) ? payload.config : {};
    const systemInstruction =
      typeof config.systemInstruction === "string" ? config.systemInstruction : "";
    const toolsRaw = isUnknownArray(config.tools) ? config.tools : [];
    const toolNames: string[] = [];
    for (const toolEntry of toolsRaw) {
      if (!isRecord(toolEntry)) continue;
      const decls = toolEntry.functionDeclarations;
      if (isUnknownArray(decls)) {
        for (const decl of decls) {
          if (isRecord(decl) && typeof decl.name === "string") {
            toolNames.push(decl.name);
          }
        }
      }
    }
    const contents = isUnknownArray(payload.contents) ? payload.contents : [];
    const roles = contents.map((item) =>
      isRecord(item) && typeof item.role === "string" ? item.role : "unknown",
    );
    return {
      api,
      systemInstructionChars: systemInstruction.length,
      toolCount: toolNames.length,
      toolNames,
      messageCount: contents.length,
      messageRoles: roles,
    };
  }

  if (isUnknownArray(payload.messages)) {
    const messages = payload.messages;
    const roles = messages.map((item) =>
      isRecord(item) && typeof item.role === "string" ? item.role : "unknown",
    );
    const systemInstructionChars = messages
      .filter(
        (item): item is Record<string, unknown> =>
          isRecord(item) && (item.role === "system" || item.role === "developer"),
      )
      .reduce((sum, item) => sum + JSON.stringify(item.content ?? "").length, 0);

    const toolsRaw = isUnknownArray(payload.tools) ? payload.tools : [];
    const toolNames = toolsRaw
      .map((item) => {
        if (!isRecord(item)) return undefined;
        if (isRecord(item.function) && typeof item.function.name === "string") {
          return item.function.name;
        }
        if (typeof item.name === "string") return item.name;
        return undefined;
      })
      .filter((name): name is string => name !== undefined);

    return {
      api,
      systemInstructionChars,
      toolCount: toolNames.length,
      toolNames,
      messageCount: messages.length,
      messageRoles: roles,
    };
  }

  return undefined;
}

function normalizeProviderPayloadForCache(api: string, payload: unknown): unknown {
  if (!isRecord(payload)) return payload;

  if (api === "google-generative-ai" || api === "google-vertex") {
    const config = isRecord(payload.config) ? payload.config : {};
    const { systemInstruction, tools, ...restConfig } = config;
    return {
      model: payload.model,
      systemInstruction,
      tools,
      contents: payload.contents,
      config: restConfig,
    };
  }

  if (isUnknownArray(payload.messages)) {
    const messages = payload.messages;
    const systemMessages = messages.filter(
      (item) => isRecord(item) && (item.role === "system" || item.role === "developer"),
    );
    const nonSystemMessages = messages.filter(
      (item) => !isRecord(item) || (item.role !== "system" && item.role !== "developer"),
    );
    return {
      model: payload.model,
      systemMessages,
      tools: payload.tools,
      messages: nonSystemMessages,
    };
  }

  return payload;
}

function stripTimestamps(message: Message): unknown {
  const cloned = structuredClone(message);
  const stripped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cloned)) {
    if (key !== "timestamp") {
      stripped[key] = value;
    }
  }
  return stripped;
}

function commonPrefixLength(left: string, right: string): number {
  const max = Math.min(left.length, right.length);
  let i = 0;
  while (i < max && left.charCodeAt(i) === right.charCodeAt(i)) {
    i += 1;
  }
  return i;
}

function findFirstJsonDiffPath(left: unknown, right: unknown, path = "$"): string | undefined {
  if (Object.is(left, right)) return undefined;
  if (typeof left !== typeof right || left === null || right === null) return path;
  if (typeof left !== "object") return path;
  if (isUnknownArray(left) || isUnknownArray(right)) {
    if (!isUnknownArray(left) || !isUnknownArray(right)) return path;
    const min = Math.min(left.length, right.length);
    for (let i = 0; i < min; i += 1) {
      const diff = findFirstJsonDiffPath(left[i], right[i], `${path}[${i}]`);
      if (diff) return diff;
    }
    return left.length === right.length ? undefined : `${path}[${min}]`;
  }

  if (!isRecord(left) || !isRecord(right)) return path;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!(key in left) || !(key in right)) return `${path}.${key}`;
    const diff = findFirstJsonDiffPath(left[key], right[key], `${path}.${key}`);
    if (diff) return diff;
  }
  return undefined;
}

function toPreview(text: string, maxLength = 120): string {
  const singleLine = text.replaceAll(/\s+/gu, " ").trim();
  return singleLine.length <= maxLength ? singleLine : `${singleLine.slice(0, maxLength - 1)}…`;
}
