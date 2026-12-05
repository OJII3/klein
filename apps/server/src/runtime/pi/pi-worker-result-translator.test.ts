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

import { shouldTranslateWorkerResultText } from "@agents/core/worker-result-translator";
import { createStubAssistantMessage, createStubModel, createStubUsage } from "./pi-test-helpers";
import {
  buildPlamoTranslateSystemPrompt,
  MAX_WORKER_RESULT_TRANSLATE_TOKENS,
  PiWorkerResultTranslator,
} from "./pi-worker-result-translator";

function createResponse(text: string, overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return createStubAssistantMessage({
    content: [{ type: "text", text }],
    ...overrides,
  });
}

test("buildPlamoTranslateSystemPrompt formats target_lang and form for Japanese", () => {
  assert.equal(
    buildPlamoTranslateSystemPrompt({ targetLanguage: "ja", form: "plain" }),
    "[plamo-translate]\ntarget_lang=ja\nform=plain",
  );
  assert.equal(
    buildPlamoTranslateSystemPrompt({ targetLanguage: "ja", form: "polite" }),
    "[plamo-translate]\ntarget_lang=ja\nform=polite",
  );
  assert.equal(
    buildPlamoTranslateSystemPrompt({ targetLanguage: "ja" }),
    "[plamo-translate]\ntarget_lang=ja",
  );
  assert.equal(
    buildPlamoTranslateSystemPrompt({ targetLanguage: "en", form: "plain" }),
    "[plamo-translate]\ntarget_lang=en",
  );
});

test("shouldTranslateWorkerResultText identifies English prose and skips pure Japanese or code-only outputs", () => {
  assert.equal(
    shouldTranslateWorkerResultText("Checked the build logs and fixed two failing tests."),
    true,
  );
  assert.equal(shouldTranslateWorkerResultText("Build succeeded."), true);
  assert.equal(
    shouldTranslateWorkerResultText(
      "Investigated the issue: the user wrote 「まだ直ってない」 in the thread.",
    ),
    true,
  );
  assert.equal(shouldTranslateWorkerResultText("確認したところ、設定は問題なかった。"), false);
  assert.equal(
    shouldTranslateWorkerResultText("`apps/server/src/app/config-schema.ts` を確認して修正した。"),
    false,
  );
  assert.equal(shouldTranslateWorkerResultText("https://example.com/status"), false);
  assert.equal(shouldTranslateWorkerResultText("(no text returned)"), false);
  assert.equal(shouldTranslateWorkerResultText("   \n  "), false);
});

test("PiWorkerResultTranslator sends PLaMo translate prompt, forces reasoning off, and returns trimmed text", async () => {
  let capturedModel: Model<Api> | undefined;
  let capturedContext: Context | undefined;
  let capturedOptions: ModelsSimpleStreamOptions | undefined;
  const usage = createStubUsage({ input: 24, output: 18, totalTokens: 42 });

  const completeSimple: Pick<ModelRuntime, "completeSimple">["completeSimple"] = async (
    model,
    context,
    options,
  ) => {
    capturedModel = model;
    capturedContext = context;
    capturedOptions = options;
    return createResponse("  ビルドは成功した。  \n", { usage });
  };

  const translator = new PiWorkerResultTranslator(
    { completeSimple },
    createStubModel({
      provider: "local-plamo",
      id: "plamo-3-translate-8b",
      reasoning: true,
      maxTokens: 16_384,
    }),
    { targetLanguage: "ja", form: "plain", timeoutMs: 7_500 },
  );

  const result = await translator.translate({
    workerId: "worker-1",
    text: "The build succeeded.",
  });

  assert.equal(capturedModel?.reasoning, false);
  assert.equal(capturedContext?.systemPrompt, "[plamo-translate]\ntarget_lang=ja\nform=plain");
  assert.equal(capturedContext?.messages[0]?.role, "user");
  assert.equal(capturedContext?.messages[0]?.content, "The build succeeded.");
  assert.equal(capturedOptions?.temperature, 0);
  assert.equal(capturedOptions?.cacheRetention, "none");
  assert.equal(capturedOptions?.maxTokens, MAX_WORKER_RESULT_TRANSLATE_TOKENS);
  assert.ok(capturedOptions?.signal instanceof AbortSignal);

  assert.deepEqual(result, {
    text: "ビルドは成功した。",
    model: { provider: "local-plamo", modelId: "plamo-3-translate-8b" },
    usage,
  });
});

test("PiWorkerResultTranslator rejects non-stop responses and empty text", async () => {
  for (const stopReason of ["error", "aborted"] as const) {
    const translator = new PiWorkerResultTranslator(
      {
        completeSimple: async () => createResponse("失敗", { stopReason }),
      },
      createStubModel({ provider: "local-plamo", id: "plamo-3-translate-8b" }),
    );

    await assert.rejects(
      translator.translate({ workerId: "worker-1", text: "Hello" }),
      new RegExp(`stop reason: ${stopReason}`, "u"),
    );
  }

  const emptyTranslator = new PiWorkerResultTranslator(
    {
      completeSimple: async () => createResponse("   "),
    },
    createStubModel({ provider: "local-plamo", id: "plamo-3-translate-8b" }),
  );
  await assert.rejects(
    emptyTranslator.translate({ workerId: "worker-1", text: "Hello" }),
    /returned no text/u,
  );
});
