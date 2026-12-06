import type { AssistantMessage, JsonObject, ToolResultMessage, Usage } from "@earendil-works/pi-ai";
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

export type SurfaceTextRewriteMode = "before-send" | "context-only";

export interface SurfaceTextRewriteExtensionOptions {
  readonly logger?: Logger;
  readonly mode?: SurfaceTextRewriteMode;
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
  const mode: SurfaceTextRewriteMode = options.mode ?? "before-send";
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
      if (mode === "context-only") return undefined;

      const tool = tools.get(event.toolName);
      if (!tool) return undefined;

      const input = event.input as Record<string, unknown>;
      const rewrite = await rewriteToolInput(
        tool,
        event.toolCallId,
        event.toolName,
        input,
        rewriter,
        mode,
        logger,
        event.parentToolCallId,
      );
      if (!rewrite) return undefined;

      pending.set(event.toolCallId, rewrite);
      for (const key of Object.keys(input)) delete input[key];
      Object.assign(input, rewrite.rewrittenInput);
      return undefined;
    });

    pi.on("turn_end", async (event) => {
      const records = [...pending.values()];
      pending.clear();

      if (event.message.role !== "assistant") return undefined;

      const toolResultsById = new Map(
        event.toolResults.map((result) => [result.toolCallId, result] as const),
      );
      const isSuccessful = (toolCallId: string | undefined): boolean => {
        if (!toolCallId) return false;
        const result = toolResultsById.get(toolCallId);
        return result !== undefined && !result.isError;
      };

      if (mode === "context-only") {
        const candidates = event.message.content.flatMap((block) => {
          if (block.type !== "toolCall") return [];
          const tool = tools.get(block.name);
          if (!tool || !isSuccessful(block.id) || !isJsonObject(block.arguments)) {
            return [];
          }
          return [{ tool, block }];
        });
        if (candidates.length === 0) return undefined;

        const rewritten = (
          await Promise.all(
            candidates.map(({ tool, block }) =>
              rewriteToolInput(tool, block.id, block.name, block.arguments, rewriter, mode, logger),
            ),
          )
        ).filter((record): record is PendingRewrite => record !== undefined);
        if (rewritten.length === 0) return undefined;

        const entries: SessionBoundaryDraft[] = rewritten.map((record) =>
          createAuditEntry(record, mode),
        );
        entries.push(createContextEdit(event.messageEntryId, event.message.content, rewritten));

        if (event.toolResultEntryIds.length === event.toolResults.length) {
          const toolResultEntriesById = new Map<
            string,
            { readonly entryId: string; readonly result: ToolResultMessage }
          >();
          for (let index = 0; index < event.toolResults.length; index += 1) {
            const result = event.toolResults[index];
            const entryId = event.toolResultEntryIds[index];
            if (result && entryId) {
              toolResultEntriesById.set(result.toolCallId, { entryId, result });
            }
          }
          for (const record of rewritten) {
            const toolResultEntry = toolResultEntriesById.get(record.toolCallId);
            if (!toolResultEntry) continue;
            const toolResultEdit = createToolResultContextEdit(
              toolResultEntry.entryId,
              toolResultEntry.result.content,
              record.originalTexts,
              record.rewrittenTexts,
            );
            if (toolResultEdit) {
              entries.push(toolResultEdit);
            }
          }
        }

        return { entries };
      }

      const messageToolCallIds = new Set(
        event.message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : [])),
      );
      const isTopLevel = (record: PendingRewrite): boolean =>
        record.parentToolCallId === undefined &&
        messageToolCallIds.has(record.toolCallId) &&
        isSuccessful(record.toolCallId);
      const isNested = (record: PendingRewrite): boolean =>
        record.parentToolCallId !== undefined && isSuccessful(record.parentToolCallId);
      const topLevel = records.filter((record) => isTopLevel(record));
      const audits = records.filter((record) => isTopLevel(record) || isNested(record));

      const entries: SessionBoundaryDraft[] = audits.map((record) =>
        createAuditEntry(record, mode),
      );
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

async function rewriteToolInput(
  tool: SurfaceTextTool,
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown>,
  rewriter: SurfaceTextRewriter,
  mode: SurfaceTextRewriteMode,
  logger: Logger | undefined,
  parentToolCallId?: string,
): Promise<PendingRewrite | undefined> {
  const texts = tool.adapter.extract(input);
  if (texts.every((text) => text.trim().length === 0)) {
    return undefined;
  }

  let result: SurfaceTextRewriteResult;
  try {
    result = await rewriter.rewrite({ toolName, texts });
  } catch (error: unknown) {
    logger?.warn(
      {
        err: error,
        event: "surface_text_rewrite_failed",
        mode,
        toolName,
        toolCallId,
      },
      mode === "before-send"
        ? "Surface text rewrite failed; sending the original text"
        : "Surface text rewrite failed; keeping the original text in context",
    );
    return undefined;
  }

  if (result.texts.length !== texts.length) {
    logger?.warn(
      {
        event: "surface_text_rewrite_invalid",
        mode,
        reason: "text_count",
        toolName,
        toolCallId,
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
        mode,
        reason: "schema",
        toolName,
        toolCallId,
      },
      "Surface text rewrite produced invalid tool arguments",
    );
    return undefined;
  }

  if (result.texts.every((text, index) => text === texts[index])) return undefined;

  return {
    toolCallId,
    toolName,
    ...(parentToolCallId ? { parentToolCallId } : {}),
    originalTexts: texts,
    rewrittenTexts: result.texts,
    rewrittenInput: nextInput,
    model: result.model,
    policyVersion: result.policyVersion,
    ...(result.usage ? { usage: result.usage } : {}),
  };
}

function createAuditEntry(
  record: PendingRewrite,
  mode: SurfaceTextRewriteMode,
): SessionBoundaryDraft {
  return {
    type: "custom",
    customType: SURFACE_TEXT_REWRITE_CUSTOM_TYPE,
    data: {
      version: 1,
      mode,
      policyVersion: record.policyVersion,
      toolCallId: record.toolCallId,
      toolName: record.toolName,
      ...(record.parentToolCallId ? { parentToolCallId: record.parentToolCallId } : {}),
      model: record.model,
      originalTexts: record.originalTexts,
      rewrittenTexts: record.rewrittenTexts,
      ...(record.usage ? { usage: record.usage } : {}),
    },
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

function createToolResultContextEdit(
  entryId: string,
  content: ToolResultMessage["content"],
  originalTexts: readonly string[],
  rewrittenTexts: readonly string[],
): ContextEditEntryDraft | undefined {
  const replacements = originalTexts.flatMap((original, index) => {
    const rewritten = rewrittenTexts[index];
    return rewritten !== undefined && original.length > 0 && original !== rewritten
      ? [{ original, rewritten }]
      : [];
  });
  if (replacements.length === 0) return undefined;

  let changed = false;
  const nextContent = content.map((block) => {
    if (block.type !== "text") return block;
    const pairs = new Map<string, string>();
    for (const { original, rewritten } of replacements) {
      if (block.text.includes(original)) {
        pairs.set(original, rewritten);
      } else if (original.includes("\\n")) {
        const unescapedOriginal = original.replaceAll("\\n", "\n");
        if (unescapedOriginal.length > 0 && block.text.includes(unescapedOriginal)) {
          pairs.set(unescapedOriginal, rewritten.replaceAll("\\n", "\n"));
        }
      }
    }
    if (pairs.size === 0) return block;

    const keys = [...pairs.keys()].toSorted((left, right) => right.length - left.length);
    const pattern = new RegExp(keys.map((key) => escapeRegExp(key)).join("|"), "gu");
    const text = block.text.replaceAll(pattern, (matched) => pairs.get(matched) ?? matched);
    if (text === block.text) return block;
    changed = true;
    return { ...block, text };
  });

  if (!changed) return undefined;
  return {
    type: "context_edit",
    targetId: entryId,
    replacement: { content: nextContent },
  };
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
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
