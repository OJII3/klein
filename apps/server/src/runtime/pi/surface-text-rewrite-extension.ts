import type { AssistantMessage, JsonObject, Usage } from "@earendil-works/pi-ai";
import type {
  ContextEditEntryDraft,
  ExtensionFactory,
  SessionBoundaryDraft,
} from "@earendil-works/pi-coding-agent";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import type { Logger } from "pino";

import type { AgentTool } from "@agents/core/agent-tool";
import type { SurfaceTextAdapter } from "@agents/core/surface-text-adapter";
import type {
  SurfaceTextRewriteResult,
  SurfaceTextRewriter,
} from "@agents/core/surface-text-rewriter";

export const SURFACE_TEXT_REWRITE_CUSTOM_TYPE = "klein-surface-text-rewrite";

export interface SurfaceTextRewriteExtensionOptions {
  readonly logger?: Logger;
}

interface SurfaceTextTool {
  readonly adapter: SurfaceTextAdapter;
  readonly parameters: TSchema;
}

interface PendingRewrite {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly parentToolCallId?: string;
  readonly originalTexts: readonly string[];
  readonly rewrittenTexts: readonly string[];
  readonly rewrittenInput: JsonObject;
  readonly model: SurfaceTextRewriteResult["model"];
  readonly policyVersion: string;
  readonly usage?: Usage;
}

export function createSurfaceTextRewriteExtension(
  surfaceTools: readonly AgentTool[],
  rewriter: SurfaceTextRewriter,
  options: SurfaceTextRewriteExtensionOptions = {},
): ExtensionFactory {
  const logger = options.logger?.child({ component: "pi-surface-text-rewrite" });
  const tools = new Map<string, SurfaceTextTool>(
    surfaceTools.flatMap((tool) =>
      tool.rewriteText && tool.parameters
        ? [[tool.name, { adapter: tool.rewriteText, parameters: tool.parameters }] as const]
        : [],
    ),
  );

  return (pi) => {
    const pending = new Map<string, PendingRewrite>();

    pi.on("tool_call", async (event) => {
      const tool = tools.get(event.toolName);
      if (!tool) return undefined;

      const input = event.input as Record<string, unknown>;
      const texts = tool.adapter.extract(input);
      if (texts.every((text) => text.trim().length === 0)) {
        return undefined;
      }

      let result: SurfaceTextRewriteResult;
      try {
        result = await rewriter.rewrite({ toolName: event.toolName, texts });
      } catch (error: unknown) {
        logger?.warn(
          {
            err: error,
            event: "surface_text_rewrite_failed",
            toolName: event.toolName,
            toolCallId: event.toolCallId,
          },
          "Surface text rewrite failed; sending the original text",
        );
        return undefined;
      }

      if (result.texts.length !== texts.length) {
        logger?.warn(
          {
            event: "surface_text_rewrite_invalid",
            reason: "text_count",
            toolName: event.toolName,
            toolCallId: event.toolCallId,
          },
          "Surface text rewrite returned the wrong number of texts",
        );
        return undefined;
      }

      const nextInput = tool.adapter.replace(input, result.texts);
      if (!Value.Check(tool.parameters, nextInput) || !isJsonObject(nextInput)) {
        logger?.warn(
          {
            event: "surface_text_rewrite_invalid",
            reason: "schema",
            toolName: event.toolName,
            toolCallId: event.toolCallId,
          },
          "Surface text rewrite produced invalid tool arguments",
        );
        return undefined;
      }

      if (result.texts.every((text, index) => text === texts[index])) return undefined;

      pending.set(event.toolCallId, {
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        ...(event.parentToolCallId ? { parentToolCallId: event.parentToolCallId } : {}),
        originalTexts: texts,
        rewrittenTexts: result.texts,
        rewrittenInput: nextInput,
        model: result.model,
        policyVersion: result.policyVersion,
        ...(result.usage ? { usage: result.usage } : {}),
      });

      for (const key of Object.keys(input)) delete input[key];
      Object.assign(input, nextInput);
      return undefined;
    });

    pi.on("turn_end", (event) => {
      const records = [...pending.values()];
      pending.clear();

      if (event.message.role !== "assistant") return undefined;

      const messageToolCallIds = new Set(
        event.message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : [])),
      );
      const successfulResults = new Map(
        event.toolResults.map((result) => [result.toolCallId, result] as const),
      );
      const isSuccessful = (toolCallId: string | undefined): boolean => {
        if (!toolCallId) return false;
        const result = successfulResults.get(toolCallId);
        return result !== undefined && !result.isError;
      };
      const isTopLevel = (record: PendingRewrite): boolean =>
        record.parentToolCallId === undefined &&
        messageToolCallIds.has(record.toolCallId) &&
        isSuccessful(record.toolCallId);
      const isNested = (record: PendingRewrite): boolean =>
        record.parentToolCallId !== undefined && isSuccessful(record.parentToolCallId);
      const topLevel = records.filter((record) => isTopLevel(record));
      const audits = records.filter((record) => isTopLevel(record) || isNested(record));

      const entries: SessionBoundaryDraft[] = audits.map((record) => ({
        type: "custom",
        customType: SURFACE_TEXT_REWRITE_CUSTOM_TYPE,
        data: {
          version: 1,
          policyVersion: record.policyVersion,
          toolCallId: record.toolCallId,
          toolName: record.toolName,
          ...(record.parentToolCallId ? { parentToolCallId: record.parentToolCallId } : {}),
          model: record.model,
          originalTexts: record.originalTexts,
          rewrittenTexts: record.rewrittenTexts,
          ...(record.usage ? { usage: record.usage } : {}),
        },
      }));

      if (topLevel.length > 0) {
        entries.push(createContextEdit(event.messageEntryId, event.message.content, topLevel));
      }
      return entries.length > 0 ? { entries } : undefined;
    });

    pi.on("session_shutdown", () => {
      pending.clear();
    });
  };
}

function createContextEdit(
  messageEntryId: string,
  content: AssistantMessage["content"],
  rewrites: readonly PendingRewrite[],
): ContextEditEntryDraft {
  const rewritesById = new Map(rewrites.map((rewrite) => [rewrite.toolCallId, rewrite] as const));
  return {
    type: "context_edit",
    targetId: messageEntryId,
    replacement: {
      content: content.map((block) => {
        if (block.type !== "toolCall") return block;
        const rewrite = rewritesById.get(block.id);
        if (!rewrite) return block;
        return { ...block, arguments: rewrite.rewrittenInput };
      }),
    },
  };
}

function isJsonObject(value: Record<string, unknown>): value is JsonObject {
  return Object.values(value).every((item) => isJsonValue(item));
}

function isJsonValue(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item) => isJsonValue(item));
  if (typeof value === "object") return Object.values(value).every((item) => isJsonValue(item));
  return false;
}
