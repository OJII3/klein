import assert from "node:assert/strict";
import test from "node:test";

import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { isRecord } from "@shared/kernel/type-guards";
import type { AgentTool } from "@agents/core/agent-tool";
import { DISCORD_ASK_TEXT_ADAPTER } from "@agents/discord/tools/discord-ask";
import { singleTextField } from "@agents/core/surface-text-adapter";
import {
  SURFACE_TEXT_REWRITE_CUSTOM_TYPE,
  type SurfaceTextRewriteRequest,
  type SurfaceTextRewriteResult,
  type SurfaceTextRewriter,
} from "@agents/core/surface-text-rewriter";
import { createSurfaceTextRewriteExtension } from "./pi-surface-text-rewrite-extension";
import {
  createStubAssistantMessage,
  createStubExtensionContext,
  createStubTurnEndEvent,
  loadTestExtension,
} from "./pi-test-helpers";

const testContext = createStubExtensionContext();

const discordSendTool: AgentTool = {
  name: "discord_send",
  parameters: Type.Object({ content: Type.String({ minLength: 1 }) }),
  rewriteText: singleTextField("content"),
};

function createStubRewriter(
  rewrite: (request: SurfaceTextRewriteRequest) => Promise<SurfaceTextRewriteResult> = async (
    request,
  ) => createRewriteResult(request.texts.map((text) => `rewritten:${text}`)),
): SurfaceTextRewriter {
  return { rewrite };
}

function createRewriteResult(texts: readonly string[]): SurfaceTextRewriteResult {
  return {
    texts,
    model: { provider: "opencode-go", modelId: "qwen3.8-flash" },
    policyVersion: "surface-text-v2",
    usage: {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function createToolCallEvent(
  input: Record<string, unknown>,
  overrides: Partial<ToolCallEvent> & { readonly toolName?: string } = {},
): ToolCallEvent {
  return {
    type: "tool_call",
    toolName: overrides.toolName ?? "discord_send",
    toolCallId: overrides.toolCallId ?? "call-1",
    input,
    ...(overrides.parentToolCallId ? { parentToolCallId: overrides.parentToolCallId } : {}),
  };
}

function createToolResult(
  toolCallId: string,
  overrides: Partial<ToolResultMessage> = {},
): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId,
    toolName: "discord_send",
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: 1,
    ...overrides,
  };
}

function createAssistantMessage(toolCallIds: readonly string[]) {
  return createStubAssistantMessage({
    content: toolCallIds.flatMap((toolCallId) => [
      { type: "text" as const, text: `before ${toolCallId}` },
      {
        type: "toolCall" as const,
        id: toolCallId,
        name: "discord_send",
        arguments: { content: `original ${toolCallId}` },
      },
    ]),
  });
}

async function runToolCall(
  rewriter: SurfaceTextRewriter,
  input: Record<string, unknown>,
  eventOverrides: Partial<ToolCallEvent> & { readonly toolName?: string } = {},
): Promise<ToolCallEvent> {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], rewriter),
  );
  const handler = ext.handlers.get("tool_call")?.[0];
  assert.ok(handler);
  const event = createToolCallEvent(input, eventOverrides);
  await handler(event, testContext);
  return event;
}

test("rewrites the user-visible input inside the tool_call hook", async () => {
  const event = await runToolCall(createStubRewriter(), { content: "original" });

  assert.deepEqual(event.input, { content: "rewritten:original" });
});

test("keeps the original input when the rewriter throws", async () => {
  const event = await runToolCall(
    createStubRewriter(async () => {
      throw new Error("provider failed");
    }),
    { content: "original" },
  );

  assert.deepEqual(event.input, { content: "original" });
});

test("keeps the original input when the rewrite does not satisfy the tool schema", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordSendTool],
      createStubRewriter(async () => createRewriteResult([""])),
    ),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  const event = createToolCallEvent({ content: "original" });

  await toolCallHandler(event, testContext);
  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1"]),
      toolResults: [createToolResult("call-1")],
    }),
    testContext,
  );

  assert.deepEqual(event.input, { content: "original" });
  assert.equal(result, undefined);
});

test("appends an audit entry and a context edit for a successful surface call", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], createStubRewriter()),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  const message = createAssistantMessage(["call-1"]);
  await toolCallHandler(createToolCallEvent({ content: "original call-1" }), testContext);

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message,
      messageEntryId: "assistant-entry-1",
      toolResults: [createToolResult("call-1")],
    }),
    testContext,
  );

  const entries = readEntries(result);
  assert.ok(entries);
  const audit = entries[0];
  const contextEdit = entries[1];
  assert.ok(isRecord(audit) && isRecord(contextEdit));
  assert.equal(audit.type, "custom");
  assert.equal(audit.customType, SURFACE_TEXT_REWRITE_CUSTOM_TYPE);
  assert.deepEqual(audit.data, {
    version: 1,
    mode: "before-send",
    policyVersion: "surface-text-v2",
    toolCallId: "call-1",
    toolName: "discord_send",
    model: { provider: "opencode-go", modelId: "qwen3.8-flash" },
    originalTexts: ["original call-1"],
    rewrittenTexts: ["rewritten:original call-1"],
    usage: createRewriteResult(["rewritten:original call-1"]).usage,
  });
  assert.equal(contextEdit.type, "context_edit");
  assert.equal(contextEdit.targetId, "assistant-entry-1");
  assert.ok(isRecord(contextEdit.replacement));
  const content = isUnknownArray(contextEdit.replacement.content)
    ? contextEdit.replacement.content
    : undefined;
  assert.ok(content);
  assert.deepEqual(content[0], { type: "text", text: "before call-1" });
  assert.deepEqual(isRecord(content[1]) ? content[1].arguments : undefined, {
    content: "rewritten:original call-1",
  });
});

test("does not rewrite tools without a surface text adapter", async () => {
  let rewriteCalls = 0;
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [{ name: "discord_read" }],
      createStubRewriter(async (request) => {
        rewriteCalls += 1;
        return createRewriteResult(request.texts);
      }),
    ),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  const event = createToolCallEvent({ content: "original" }, { toolName: "discord_read" });

  await toolCallHandler(event, testContext);
  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1"]),
      toolResults: [createToolResult("call-1")],
    }),
    testContext,
  );

  assert.equal(rewriteCalls, 0);
  assert.deepEqual(event.input, { content: "original" });
  assert.equal(result, undefined);
});

test("rewrites a question and its options in one rewrite call", async () => {
  let captured: SurfaceTextRewriteRequest | undefined;
  const tool: AgentTool = {
    name: "discord_ask",
    parameters: Type.Object({
      question: Type.String({ minLength: 1 }),
      options: Type.Array(Type.String({ minLength: 1 })),
    }),
    rewriteText: DISCORD_ASK_TEXT_ADAPTER,
  };
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [tool],
      createStubRewriter(async (request) => {
        captured = request;
        return createRewriteResult(["書き換えた質問", "はい", "いいえ"]);
      }),
    ),
  );
  const handler = ext.handlers.get("tool_call")?.[0];
  assert.ok(handler);
  const event = createToolCallEvent(
    { question: "質問", options: ["A", "B"] },
    { toolName: "discord_ask" },
  );

  await handler(event, testContext);

  assert.deepEqual(captured?.texts, ["質問", "A", "B"]);
  assert.deepEqual(event.input, { question: "書き換えた質問", options: ["はい", "いいえ"] });
});

test("does not record a failed tool result", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], createStubRewriter()),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  await toolCallHandler(createToolCallEvent({ content: "original" }), testContext);

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1"]),
      toolResults: [createToolResult("call-1", { isError: true })],
    }),
    testContext,
  );

  assert.equal(result, undefined);
});

test("records a nested call for audit without a context edit", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], createStubRewriter()),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  await toolCallHandler(
    createToolCallEvent(
      { content: "nested" },
      { toolCallId: "parent-1/0", parentToolCallId: "parent-1" },
    ),
    testContext,
  );

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createStubAssistantMessage({
        content: [
          {
            type: "toolCall",
            id: "parent-1",
            name: "codemode",
            arguments: { code: "" },
          },
        ],
      }),
      toolResults: [createToolResult("parent-1")],
    }),
    testContext,
  );

  const entries = readEntries(result);
  assert.ok(entries);
  assert.equal(entries.length, 1);
  const audit = entries[0];
  assert.ok(isRecord(audit) && isRecord(audit.data));
  assert.equal(audit.type, "custom");
  assert.equal(audit.data.toolCallId, "parent-1/0");
  assert.equal(audit.data.parentToolCallId, "parent-1");
});

test("covers multiple successful calls with one context edit", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], createStubRewriter()),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  await toolCallHandler(
    createToolCallEvent({ content: "original call-1" }, { toolCallId: "call-1" }),
    testContext,
  );
  await toolCallHandler(
    createToolCallEvent({ content: "original call-2" }, { toolCallId: "call-2" }),
    testContext,
  );

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1", "call-2"]),
      messageEntryId: "assistant-entry-1",
      toolResults: [createToolResult("call-1"), createToolResult("call-2")],
    }),
    testContext,
  );

  const entries = readEntries(result);
  assert.ok(entries);
  assert.equal(entries.filter((entry) => isRecord(entry) && entry.type === "custom").length, 2);
  const contextEdits = entries.filter((entry) => isRecord(entry) && entry.type === "context_edit");
  assert.equal(contextEdits.length, 1);
  const edit = contextEdits[0];
  assert.ok(isRecord(edit) && isRecord(edit.replacement));
  const editContent = isUnknownArray(edit.replacement.content)
    ? edit.replacement.content
    : undefined;
  assert.ok(editContent);
  const argumentsList = editContent.flatMap((block) =>
    isRecord(block) && block.type === "toolCall" ? [block.arguments] : [],
  );
  assert.deepEqual(argumentsList, [
    { content: "rewritten:original call-1" },
    { content: "rewritten:original call-2" },
  ]);
});

test("clears pending rewrites after turn_end", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], createStubRewriter()),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);
  await toolCallHandler(createToolCallEvent({ content: "original" }), testContext);
  const event = createStubTurnEndEvent({
    message: createAssistantMessage(["call-1"]),
    toolResults: [createToolResult("call-1")],
  });

  assert.ok(isRecord(await turnEndHandler(event, testContext)));
  assert.equal(await turnEndHandler(event, testContext), undefined);
});

test("context-only mode leaves tool_call input untouched and edits assistant and toolResult context on turn_end", async () => {
  let rewriteCalls = 0;
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordSendTool],
      createStubRewriter(async (request) => {
        rewriteCalls += 1;
        return createRewriteResult(request.texts.map((text) => `rewritten:${text}`));
      }),
      { mode: "context-only" },
    ),
  );
  const toolCallHandler = ext.handlers.get("tool_call")?.[0];
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(toolCallHandler);
  assert.ok(turnEndHandler);

  const event = createToolCallEvent({ content: "original call-1" });
  await toolCallHandler(event, testContext);
  assert.equal(rewriteCalls, 0);
  assert.deepEqual(event.input, { content: "original call-1" });

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1"]),
      messageEntryId: "assistant-entry-1",
      toolResults: [
        createToolResult("call-1", {
          content: [
            {
              type: "text",
              text: "The message was sent to Discord.\nSent content:\noriginal call-1",
            },
          ],
        }),
      ],
      toolResultEntryIds: ["tool-result-entry-1"],
    }),
    testContext,
  );

  assert.equal(rewriteCalls, 1);
  const entries = readEntries(result);
  assert.ok(entries);
  assert.equal(entries.length, 3);
  const audit = entries[0];
  const assistantEdit = entries[1];
  const toolResultEdit = entries[2];
  assert.ok(isRecord(audit) && isRecord(assistantEdit) && isRecord(toolResultEdit));
  assert.equal(audit.type, "custom");
  assert.deepEqual(audit.data, {
    version: 1,
    mode: "context-only",
    policyVersion: "surface-text-v2",
    toolCallId: "call-1",
    toolName: "discord_send",
    model: { provider: "opencode-go", modelId: "qwen3.8-flash" },
    originalTexts: ["original call-1"],
    rewrittenTexts: ["rewritten:original call-1"],
    usage: createRewriteResult(["rewritten:original call-1"]).usage,
  });
  assert.equal(assistantEdit.type, "context_edit");
  assert.equal(assistantEdit.targetId, "assistant-entry-1");
  assert.ok(isRecord(assistantEdit.replacement));
  const assistantContent = isUnknownArray(assistantEdit.replacement.content)
    ? assistantEdit.replacement.content
    : undefined;
  assert.ok(assistantContent);
  assert.deepEqual(isRecord(assistantContent[1]) ? assistantContent[1].arguments : undefined, {
    content: "rewritten:original call-1",
  });

  assert.equal(toolResultEdit.type, "context_edit");
  assert.equal(toolResultEdit.targetId, "tool-result-entry-1");
  assert.deepEqual(toolResultEdit.replacement, {
    content: [
      {
        type: "text",
        text: "The message was sent to Discord.\nSent content:\nrewritten:original call-1",
      },
    ],
  });
});

test("context-only mode rewrites discord_ask arguments and toolResult options without length collision", async () => {
  const discordAskTool: AgentTool = {
    name: "discord_ask",
    parameters: Type.Object({
      question: Type.String({ minLength: 1 }),
      options: Type.Array(Type.String({ minLength: 1 })),
    }),
    rewriteText: DISCORD_ASK_TEXT_ADAPTER,
  };
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordAskTool],
      createStubRewriter(async () =>
        createRewriteResult(["やり直してもいいかな", "いいよ", "だめ"]),
      ),
      { mode: "context-only" },
    ),
  );
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEndHandler);

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createStubAssistantMessage({
        content: [
          {
            type: "toolCall",
            id: "ask-1",
            name: "discord_ask",
            arguments: { question: "やり直しを実行しますか", options: ["やり直し", "中止"] },
          },
        ],
      }),
      messageEntryId: "assistant-entry-1",
      toolResults: [
        createToolResult("ask-1", {
          toolName: "discord_ask",
          content: [
            {
              type: "text",
              text:
                "The question was posted to Discord with selectable buttons.\n" +
                "Question: やり直しを実行しますか\nOptions: やり直し, 中止",
            },
          ],
        }),
      ],
      toolResultEntryIds: ["tool-result-ask-1"],
    }),
    testContext,
  );

  const entries = readEntries(result);
  assert.ok(entries);
  const toolResultEdit = entries[2];
  assert.ok(isRecord(toolResultEdit));
  assert.deepEqual(toolResultEdit.replacement, {
    content: [
      {
        type: "text",
        text:
          "The question was posted to Discord with selectable buttons.\n" +
          "Question: やり直してもいいかな\nOptions: いいよ, だめ",
      },
    ],
  });
});

test("context-only mode rewrites toolResult when escaped newlines were unescaped on send", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordSendTool],
      createStubRewriter(async () => createRewriteResult(["一行目\\n二行目を直した"])),
      { mode: "context-only" },
    ),
  );
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEndHandler);

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createStubAssistantMessage({
        content: [
          {
            type: "toolCall",
            id: "call-1",
            name: "discord_send",
            arguments: { content: "一行目\\n二行目" },
          },
        ],
      }),
      messageEntryId: "assistant-entry-1",
      toolResults: [
        createToolResult("call-1", {
          content: [
            {
              type: "text",
              text: "The message was sent to Discord.\nSent content:\n一行目\n二行目",
            },
          ],
        }),
      ],
      toolResultEntryIds: ["tool-result-entry-1"],
    }),
    testContext,
  );

  const entries = readEntries(result);
  assert.ok(entries);
  const toolResultEdit = entries[2];
  assert.ok(isRecord(toolResultEdit));
  assert.deepEqual(toolResultEdit.replacement, {
    content: [
      {
        type: "text",
        text: "The message was sent to Discord.\nSent content:\n一行目\n二行目を直した",
      },
    ],
  });
});

test("context-only mode skips failed tool calls without calling the rewriter", async () => {
  let rewriteCalls = 0;
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordSendTool],
      createStubRewriter(async (request) => {
        rewriteCalls += 1;
        return createRewriteResult(request.texts);
      }),
      { mode: "context-only" },
    ),
  );
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEndHandler);

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1"]),
      toolResults: [createToolResult("call-1", { isError: true })],
      toolResultEntryIds: ["tool-result-entry-1"],
    }),
    testContext,
  );

  assert.equal(rewriteCalls, 0);
  assert.equal(result, undefined);
});

test("context-only mode fails open on rewriter error or schema mismatch", async () => {
  const failingExt = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordSendTool],
      createStubRewriter(async () => {
        throw new Error("timeout");
      }),
      { mode: "context-only" },
    ),
  );
  const failingTurnEnd = failingExt.handlers.get("turn_end")?.[0];
  assert.ok(failingTurnEnd);
  assert.equal(
    await failingTurnEnd(
      createStubTurnEndEvent({
        message: createAssistantMessage(["call-1"]),
        toolResults: [createToolResult("call-1")],
        toolResultEntryIds: ["tool-result-entry-1"],
      }),
      testContext,
    ),
    undefined,
  );

  const invalidExt = await loadTestExtension(
    createSurfaceTextRewriteExtension(
      [discordSendTool],
      createStubRewriter(async () => createRewriteResult([""])),
      { mode: "context-only" },
    ),
  );
  const invalidTurnEnd = invalidExt.handlers.get("turn_end")?.[0];
  assert.ok(invalidTurnEnd);
  assert.equal(
    await invalidTurnEnd(
      createStubTurnEndEvent({
        message: createAssistantMessage(["call-1"]),
        toolResults: [createToolResult("call-1")],
        toolResultEntryIds: ["tool-result-entry-1"],
      }),
      testContext,
    ),
    undefined,
  );
});

test("context-only mode omits toolResult context_edit when toolResultEntryIds length does not match toolResults", async () => {
  const ext = await loadTestExtension(
    createSurfaceTextRewriteExtension([discordSendTool], createStubRewriter(), {
      mode: "context-only",
    }),
  );
  const turnEndHandler = ext.handlers.get("turn_end")?.[0];
  assert.ok(turnEndHandler);

  const result = await turnEndHandler(
    createStubTurnEndEvent({
      message: createAssistantMessage(["call-1"]),
      messageEntryId: "assistant-entry-1",
      toolResults: [createToolResult("call-1")],
      toolResultEntryIds: [],
    }),
    testContext,
  );

  const entries = readEntries(result);
  assert.ok(entries);
  assert.equal(entries.length, 2);
  assert.equal(isRecord(entries[0]) ? entries[0].type : undefined, "custom");
  assert.equal(isRecord(entries[1]) ? entries[1].type : undefined, "context_edit");
  assert.equal(isRecord(entries[1]) ? entries[1].targetId : undefined, "assistant-entry-1");
});

function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function readEntries(result: unknown): readonly unknown[] | undefined {
  return isRecord(result) && isUnknownArray(result.entries) ? result.entries : undefined;
}
