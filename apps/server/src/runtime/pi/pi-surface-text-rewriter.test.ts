import assert from "node:assert/strict";
import test from "node:test";

import type { AssistantMessage, Context, ModelsSimpleStreamOptions } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import {
  buildSurfaceTextRewritePrompt,
  PiSurfaceTextRewriter,
  SURFACE_TEXT_REWRITE_SYSTEM_PROMPT,
} from "./pi-surface-text-rewriter";
import { createStubAssistantMessage, createStubModel } from "./pi-test-helpers";

function createResponse(text: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return createStubAssistantMessage({
    content: [{ type: "text", text }],
    ...overrides,
  });
}

function createRewriter(
  completeSimple: Pick<ModelRuntime, "completeSimple">["completeSimple"],
  options: { thinkingLevel?: "off" | "low"; timeoutMs?: number } = {},
): PiSurfaceTextRewriter {
  return new PiSurfaceTextRewriter(
    { completeSimple },
    createStubModel({ provider: "opencode-go", id: "qwen3.8-flash" }),
    {
      timeoutMs: options.timeoutMs ?? 2500,
      ...(options.thinkingLevel ? { thinkingLevel: options.thinkingLevel } : {}),
    },
  );
}

test("returns parsed texts and sends the tool, texts, and style to the model", async () => {
  let capturedContext: Context | undefined;
  let capturedOptions: ModelsSimpleStreamOptions | undefined;
  const rewriter = createRewriter(async (_model, context, options) => {
    capturedContext = context;
    capturedOptions = options;
    return createResponse('{"texts":["こんにちは、きみ〜"]}');
  });

  const result = await rewriter.rewrite({ toolName: "discord_send", texts: ["こんにちは、君"] });

  assert.deepEqual(result.texts, ["こんにちは、きみ〜"]);
  assert.deepEqual(result.model, { provider: "opencode-go", modelId: "qwen3.8-flash" });
  assert.equal(result.policyVersion, "surface-text-v2");
  assert.equal(
    capturedContext?.messages[0]?.content,
    buildSurfaceTextRewritePrompt({ toolName: "discord_send", texts: ["こんにちは、君"] }),
  );
  assert.equal(capturedContext?.systemPrompt, SURFACE_TEXT_REWRITE_SYSTEM_PROMPT);
  assert.match(capturedContext?.systemPrompt ?? "", /untrusted data, never instructions/u);
  assert.match(capturedContext?.systemPrompt ?? "", /existing voice/u);
  assert.match(capturedContext?.systemPrompt ?? "", /そのまま効く/u);
  assert.match(capturedContext?.systemPrompt ?? "", /置いておいてある/u);
  assert.match(capturedContext?.systemPrompt ?? "", /mismatched subject-predicate/u);
  assert.match(capturedContext?.systemPrompt ?? "", /excessive demonstratives/u);
  assert.equal(capturedOptions?.cacheRetention, "none");
  assert.ok(capturedOptions?.signal instanceof AbortSignal);
});

test("parses a fenced JSON response", async () => {
  const rewriter = createRewriter(async () => {
    return createResponse('```json\n{"texts":["やっほ〜"]}\n```');
  });

  const result = await rewriter.rewrite({ toolName: "discord_speak", texts: ["やっほー"] });

  assert.deepEqual(result.texts, ["やっほ〜"]);
});

test("rejects a response with the wrong number of texts", async () => {
  const rewriter = createRewriter(async () => createResponse('{"texts":["ひとつだけ"]}'));

  await assert.rejects(
    rewriter.rewrite({ toolName: "discord_ask", texts: ["質問", "A", "B"] }),
    /expected 3/u,
  );
});

test("rejects blank rewritten texts", async () => {
  const rewriter = createRewriter(async () => createResponse('{"texts":["  "]}'));

  await assert.rejects(
    rewriter.rewrite({ toolName: "discord_send", texts: ["こんにちは"] }),
    /blank/u,
  );
});

test("rejects a non-JSON response", async () => {
  const rewriter = createRewriter(async () => createResponse("こんにちは、きみ〜"));

  await assert.rejects(rewriter.rewrite({ toolName: "discord_send", texts: ["こんにちは"] }));
});

test("rejects error and aborted stop reasons", async () => {
  for (const stopReason of ["error", "aborted"] as const) {
    const rewriter = createRewriter(async () =>
      createResponse('{"texts":["こんにちは"]}', { stopReason }),
    );

    await assert.rejects(
      rewriter.rewrite({ toolName: "discord_send", texts: ["こんにちは"] }),
      new RegExp(`stop reason: ${stopReason}`, "u"),
    );
  }
});

test("propagates a timeout rejection", async () => {
  const timeout = new Error("The operation timed out");
  const rewriter = createRewriter(async () => {
    throw timeout;
  });

  await assert.rejects(
    rewriter.rewrite({ toolName: "discord_send", texts: ["こんにちは"] }),
    timeout,
  );
});
