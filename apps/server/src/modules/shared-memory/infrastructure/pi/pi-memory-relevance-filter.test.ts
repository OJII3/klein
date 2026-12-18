import assert from "node:assert/strict";
import test from "node:test";

import type {
  ClassifierAnswer,
  ClassifierApi,
  ClassifierContext,
  ClassifierModel,
  ClassifierResult,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

import {
  MEMORY_RELEVANCE_INSTRUCTIONS,
  PiMemoryRelevanceFilter,
} from "./pi-memory-relevance-filter";
import { createStubClassifierModel } from "@runtime/pi/pi-test-helpers";

test("asks one bool question per candidate and applies the threshold", async () => {
  const contexts: ClassifierContext[] = [];
  const filter = new PiMemoryRelevanceFilter(
    createRuntime(contexts, () => createResult({ a: 0.39, b: 0.4 })),
    createStubClassifierModel(),
    { threshold: 0.4, timeoutMs: 1_000 },
  );

  const result = await filter.filter({
    query: "猫の話",
    candidates: [
      { id: "a", text: "猫の話が好き" },
      { id: "b", text: "猫の話は面白い" },
    ],
  });

  assert.deepEqual(result, {
    verdicts: [
      { id: "a", keep: false, probability: 0.39 },
      { id: "b", keep: true, probability: 0.4 },
    ],
  });
  assert.equal(contexts.length, 1);
  assert.deepEqual(contexts[0]?.state, {
    message: "猫の話",
    facts: [
      { id: "a", text: "猫の話が好き" },
      { id: "b", text: "猫の話は面白い" },
    ],
  });
  assert.deepEqual(Object.keys(contexts[0]?.questions ?? {}), ["a", "b"]);
  for (const question of Object.values(contexts[0]?.questions ?? {})) {
    assert.equal(question.type, "bool");
  }
  assert.match(MEMORY_RELEVANCE_INSTRUCTIONS, /no substantive topic/u);
  assert.match(MEMORY_RELEVANCE_INSTRUCTIONS, /recentConversation/u);
});

test("passes recent conversation and images to the image classifier model", async () => {
  const contexts: ClassifierContext[] = [];
  const models: ClassifierModel<ClassifierApi>[] = [];
  const runtime: Pick<ModelRuntime, "classify"> = {
    async classify(model, context) {
      models.push(model);
      contexts.push(context);
      return createResult({ a: 0.8 });
    },
  };
  const textModel = createStubClassifierModel({ id: "text-model" });
  const imageModel = createStubClassifierModel({
    id: "image-model",
    input: ["text", "image"],
  });
  const filter = new PiMemoryRelevanceFilter(runtime, textModel, {
    threshold: 0.4,
    timeoutMs: 1_000,
    imageModel,
  });

  await filter.filter({
    query: "画像の内容について",
    recentConversation: [{ role: "user", text: "前の話題" }],
    images: [{ data: "c2VjcmV0", mimeType: "image/png" }],
    candidates: [{ id: "a", text: "猫の話が好き" }],
  });
  await filter.filter({
    query: "テキストだけ",
    candidates: [{ id: "a", text: "猫の話が好き" }],
  });

  assert.deepEqual(
    models.map((model) => model.id),
    ["image-model", "text-model"],
  );
  assert.deepEqual(contexts[0]?.state, {
    facts: [{ id: "a", text: "猫の話が好き" }],
    recentConversation: [{ role: "user", text: "前の話題" }],
    message: "画像の内容について",
  });
  assert.deepEqual(contexts[0]?.images, [
    { type: "image", data: "c2VjcmV0", mimeType: "image/png" },
  ]);
  assert.deepEqual(contexts[1]?.state, {
    facts: [{ id: "a", text: "猫の話が好き" }],
    message: "テキストだけ",
  });
  assert.equal(contexts[1]?.images, undefined);
});

test("limits recent conversation and images sent to the classifier", async () => {
  const contexts: ClassifierContext[] = [];
  const imageModel = createStubClassifierModel({
    id: "image-model",
    input: ["text", "image"],
  });
  const filter = new PiMemoryRelevanceFilter(
    createRuntime(contexts, () => createResult({ a: 0.8 })),
    imageModel,
    { threshold: 0.4, timeoutMs: 1_000 },
  );

  await filter.filter({
    query: "最新の話",
    recentConversation: Array.from({ length: 8 }, (_, index) => ({
      role: "user" as const,
      text: `話題${String(index)}`,
    })),
    images: Array.from({ length: 6 }, (_, index) => ({
      data: `image-${String(index)}`,
      mimeType: "image/png",
    })),
    candidates: [{ id: "a", text: "猫の話が好き" }],
  });

  assert.deepEqual(
    contexts[0]?.state.recentConversation,
    Array.from({ length: 6 }, (_, index) => ({
      role: "user",
      text: `話題${String(index + 2)}`,
    })),
  );
  assert.equal(contexts[0]?.images?.length, 4);
  assert.equal(contexts[0]?.images?.[0]?.data, "image-0");
});

test("returns the classifier error cause", async () => {
  const filter = new PiMemoryRelevanceFilter(
    createRuntime([], () => createResult({ a: 0.9 }, "error", "missing credential")),
    createStubClassifierModel(),
    { threshold: 0.4, timeoutMs: 1_000 },
  );

  assert.deepEqual(
    await filter.filter({ query: "猫の話", candidates: [{ id: "a", text: "猫の話" }] }),
    { verdicts: [], error: "missing credential" },
  );
});

test("returns the timeout cause when classification exceeds the timeout", async () => {
  const runtime: Pick<ModelRuntime, "classify"> = {
    async classify() {
      return await new Promise<ClassifierResult>(() => {});
    },
  };
  const filter = new PiMemoryRelevanceFilter(runtime, createStubClassifierModel(), {
    threshold: 0.4,
    timeoutMs: 10,
  });

  assert.deepEqual(
    await filter.filter({ query: "猫の話", candidates: [{ id: "a", text: "猫の話" }] }),
    { verdicts: [], error: "timeout" },
  );
});

test("truncates oversized facts before classification", async () => {
  const contexts: ClassifierContext[] = [];
  const filter = new PiMemoryRelevanceFilter(
    createRuntime(contexts, () => createResult({ a: 0.9 })),
    createStubClassifierModel(),
    { threshold: 0.4, timeoutMs: 1_000 },
  );
  const text = "猫".repeat(500);

  await filter.filter({ query: "猫の話", candidates: [{ id: "a", text }] });

  assert.deepEqual(contexts[0]?.state, {
    message: "猫の話",
    facts: [{ id: "a", text: "猫".repeat(400) }],
  });
});

function createRuntime(
  contexts: ClassifierContext[],
  answer: () => ClassifierResult,
): Pick<ModelRuntime, "classify"> {
  return {
    async classify(_model, context) {
      contexts.push(context);
      return answer();
    },
  };
}

function createResult(
  probabilities: Readonly<Record<string, number>>,
  stopReason: ClassifierResult["stopReason"] = "stop",
  errorMessage?: string,
): ClassifierResult {
  const answers: Record<string, ClassifierAnswer> = {};
  for (const [id, probability] of Object.entries(probabilities)) {
    answers[id] = { type: "bool", probability };
  }

  return {
    answers,
    api: "typesafe-system-one",
    model: "jev",
    provider: "test",
    stopReason,
    timestamp: 1_794_000_000_000,
    ...(errorMessage ? { errorMessage } : {}),
  };
}
