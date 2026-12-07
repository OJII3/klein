import assert from "node:assert/strict";
import test from "node:test";

import type {
  Api,
  AssistantMessage,
  Context,
  Model,
  ModelsSimpleStreamOptions,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import {
  buildPlamoRewriteSystemPrompt,
  PiPlamoSurfaceTextRewriter,
  resolvePlamoRewriteSurface,
  SURFACE_TEXT_REWRITE_PLAMO_POLICY_VERSION,
} from "./pi-plamo-surface-text-rewriter";
import { MAX_SURFACE_TEXT_REWRITE_TOKENS } from "./pi-surface-text-rewriter";
import { createStubAssistantMessage, createStubModel, createStubUsage } from "./pi-test-helpers";

function createResponse(text: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return createStubAssistantMessage({
    content: [{ type: "text", text }],
    ...overrides,
  });
}

test("resolvePlamoRewriteSurface maps tools and indices to chat, speech, or label", () => {
  assert.equal(resolvePlamoRewriteSurface("discord_send", 0), "chat");
  assert.equal(resolvePlamoRewriteSurface("discord_send_image", 0), "chat");
  assert.equal(resolvePlamoRewriteSurface("discord_speak", 0), "speech");
  assert.equal(resolvePlamoRewriteSurface("discord_voice", 0), "speech");
  assert.equal(resolvePlamoRewriteSurface("discord_ask", 0), "chat");
  assert.equal(resolvePlamoRewriteSurface("discord_ask", 1), "label");
  assert.equal(resolvePlamoRewriteSurface("discord_ask", 2), "label");
});

test("buildPlamoRewriteSystemPrompt formats the [plamo-rewrite] block", () => {
  assert.equal(buildPlamoRewriteSystemPrompt("chat"), "[plamo-rewrite]\nsurface=chat");
  assert.equal(buildPlamoRewriteSystemPrompt("speech"), "[plamo-rewrite]\nsurface=speech");
  assert.equal(buildPlamoRewriteSystemPrompt("label"), "[plamo-rewrite]\nsurface=label");
});

test("PiPlamoSurfaceTextRewriter sends [plamo-rewrite] prompts, forces reasoning off, and merges usage", async () => {
  const calls: {
    model: Model<Api>;
    context: Context;
    options: ModelsSimpleStreamOptions | undefined;
  }[] = [];
  const responses = [
    createResponse("  この設定はそのまま反映されるよ  ", {
      usage: createStubUsage({
        input: 20,
        output: 12,
        totalTokens: 32,
        cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, total: 3 },
      }),
    }),
    createResponse("そのまま残す", {
      usage: createStubUsage({
        input: 10,
        output: 6,
        totalTokens: 16,
        cost: { input: 0.5, output: 1, cacheRead: 0, cacheWrite: 0, total: 1.5 },
      }),
    }),
  ];

  const completeSimple: Pick<ModelRuntime, "completeSimple">["completeSimple"] = async (
    model,
    context,
    options,
  ) => {
    calls.push({ model, context, options });
    const next = responses.shift();
    if (!next) {
      throw new Error("Unexpected extra call");
    }
    return next;
  };

  const rewriter = new PiPlamoSurfaceTextRewriter(
    { completeSimple },
    createStubModel({
      provider: "local-plamo-rewrite",
      id: "plamo-3-rewrite-0.8b",
      reasoning: true,
      maxTokens: 8_192,
    }),
    { timeoutMs: 5_000, prefilter: "off" },
  );

  const result = await rewriter.rewrite({
    toolName: "discord_ask",
    texts: ["この設定はそのまま効くよ", "そのまま置いておく"],
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.model.reasoning, false);
  assert.equal(calls[0]?.context.systemPrompt, "[plamo-rewrite]\nsurface=chat");
  assert.equal(calls[0]?.context.messages[0]?.content, "この設定はそのまま効くよ");
  assert.equal(calls[0]?.options?.temperature, 0);
  assert.equal(calls[0]?.options?.cacheRetention, "none");
  assert.equal(calls[0]?.options?.maxTokens, MAX_SURFACE_TEXT_REWRITE_TOKENS);
  assert.ok(calls[0]?.options?.signal instanceof AbortSignal);

  assert.equal(calls[1]?.context.systemPrompt, "[plamo-rewrite]\nsurface=label");
  assert.equal(calls[1]?.context.messages[0]?.content, "そのまま置いておく");

  assert.deepEqual(result, {
    texts: ["この設定はそのまま反映されるよ", "そのまま残す"],
    model: { provider: "local-plamo-rewrite", modelId: "plamo-3-rewrite-0.8b" },
    policyVersion: SURFACE_TEXT_REWRITE_PLAMO_POLICY_VERSION,
    usage: createStubUsage({
      input: 30,
      output: 18,
      totalTokens: 48,
      cost: { input: 1.5, output: 3, cacheRead: 0, cacheWrite: 0, total: 4.5 },
    }),
  });
});

test("PiPlamoSurfaceTextRewriter passes texts containing reserved PFML tokens through without calling the model", async () => {
  let called = false;
  const rewriter = new PiPlamoSurfaceTextRewriter(
    {
      completeSimple: async () => {
        called = true;
        return createResponse("rewritten");
      },
    },
    createStubModel({ provider: "local-plamo-rewrite", id: "plamo-3-rewrite-0.8b" }),
    { timeoutMs: 2_500, prefilter: "off" },
  );

  const raw = "トークン `<|plamo:tag|>` の説明";
  const result = await rewriter.rewrite({ toolName: "discord_send", texts: [raw] });

  assert.equal(called, false);
  assert.deepEqual(result.texts, [raw]);
  assert.equal(result.usage, undefined);
});

test("PiPlamoSurfaceTextRewriter rejects non-stop responses, blank output, and multiline labels", async () => {
  for (const stopReason of ["error", "aborted"] as const) {
    const rewriter = new PiPlamoSurfaceTextRewriter(
      { completeSimple: async () => createResponse("失敗", { stopReason }) },
      createStubModel({ provider: "local-plamo-rewrite", id: "plamo-3-rewrite-0.8b" }),
      { timeoutMs: 2_500, prefilter: "off" },
    );
    await assert.rejects(
      rewriter.rewrite({ toolName: "discord_send", texts: ["設定が効かない"] }),
      new RegExp(`stop reason: ${stopReason}`, "u"),
    );
  }

  const blankRewriter = new PiPlamoSurfaceTextRewriter(
    { completeSimple: async () => createResponse("   ") },
    createStubModel({ provider: "local-plamo-rewrite", id: "plamo-3-rewrite-0.8b" }),
    { timeoutMs: 2_500, prefilter: "off" },
  );
  await assert.rejects(
    blankRewriter.rewrite({ toolName: "discord_send", texts: ["設定が効かない"] }),
    /blank/u,
  );

  let callIndex = 0;
  const multilineLabelRewriter = new PiPlamoSurfaceTextRewriter(
    {
      completeSimple: async () => {
        callIndex += 1;
        return createResponse(callIndex === 1 ? "どっちにする？" : "1行目\n2行目");
      },
    },
    createStubModel({ provider: "local-plamo-rewrite", id: "plamo-3-rewrite-0.8b" }),
    { timeoutMs: 2_500, prefilter: "off" },
  );
  await assert.rejects(
    multilineLabelRewriter.rewrite({
      toolName: "discord_ask",
      texts: ["どっちにする？", "そのまま置いておく"],
    }),
    /multiline label/u,
  );
});

test("PiPlamoSurfaceTextRewriter skips clean texts and keeps their original index", async () => {
  const calls: unknown[] = [];
  const rewriter = new PiPlamoSurfaceTextRewriter(
    {
      completeSimple: async (_model, context) => {
        calls.push(context.messages[0]?.content);
        return createResponse("この設定はそのまま反映されるよ");
      },
    },
    createStubModel({ provider: "local-plamo-rewrite", id: "plamo-3-rewrite-0.8b" }),
    { timeoutMs: 2_500 },
  );

  const result = await rewriter.rewrite({
    toolName: "discord_ask",
    texts: ["この設定はそのまま効くよ", "読んだ"],
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0], "この設定はそのまま効くよ");
  assert.deepEqual(result.texts, ["この設定はそのまま反映されるよ", "読んだ"]);
});

test("PiPlamoSurfaceTextRewriter rewrites every text when the prefilter is off", async () => {
  const calls: unknown[] = [];
  const responses = ["読んだよ", "その設定は残しておくよ"];
  const rewriter = new PiPlamoSurfaceTextRewriter(
    {
      completeSimple: async (_model, context) => {
        calls.push(context.messages[0]?.content);
        return createResponse(responses.shift() ?? "");
      },
    },
    createStubModel({ provider: "local-plamo-rewrite", id: "plamo-3-rewrite-0.8b" }),
    { timeoutMs: 2_500, prefilter: "off" },
  );

  const result = await rewriter.rewrite({
    toolName: "discord_send",
    texts: ["読んだ", "その設定は残しておくよ"],
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(result.texts, ["読んだよ", "その設定は残しておくよ"]);
});
