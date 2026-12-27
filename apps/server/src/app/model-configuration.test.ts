import assert from "node:assert/strict";
import test from "node:test";

import type { AppConfig } from "./config/config-schema";
import { collectModelsInUse } from "./model-configuration";

function createConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    version: 1,
    llm: { provider: "opencode-go", model: "main-model" },
    runtime: { agentDir: "/tmp/klein-agent" },
    discord: { access: { default: "deny", directMessages: "deny" } },
    features: { sharedMemory: { enabled: false }, minecraft: { enabled: false } },
    ...overrides,
  };
}

function describeModels(models: ReturnType<typeof collectModelsInUse>): string[] {
  return models.map((model) => `${model.provider}/${model.model}`);
}

test("collects the models used by the main agent, image, rewrite, worker translation, voice chat, memory, and user memory", () => {
  const config = createConfig({
    llm: {
      provider: "opencode-go",
      model: "main-model",
      image: { provider: "google", model: "image-model" },
      surfaceRewrite: { provider: "local-plamo", model: "plamo-instruct", mode: "context-only" },
      workerResultTranslate: { provider: "local-plamo", model: "plamo-3-translate-8b" },
    },
    features: {
      sharedMemory: { enabled: true, llm: { provider: "google", model: "memory-model" } },
      minecraft: { enabled: false },
      userMemory: { enabled: true, llm: { provider: "google", model: "user-memory-model" } },
      voiceChat: {
        enabled: true,
        asrServerUrl: "ws://asr.local",
        llm: { provider: "google", model: "voice-model" },
      },
    },
  });

  assert.deepEqual(describeModels(collectModelsInUse(config)), [
    "opencode-go/main-model",
    "google/image-model",
    "local-plamo/plamo-instruct",
    "local-plamo/plamo-3-translate-8b",
    "google/voice-model",
    "google/memory-model",
    "google/user-memory-model",
  ]);
});

test("collects the worker model when llm.worker is configured", () => {
  const config = createConfig({
    llm: {
      provider: "opencode-go",
      model: "main-model",
      worker: { provider: "opencode-go", model: "worker-model", thinkingLevel: "low" },
      workerResultTranslate: { provider: "local-plamo", model: "plamo-3-translate-8b" },
    },
  });

  assert.deepEqual(describeModels(collectModelsInUse(config)), [
    "opencode-go/main-model",
    "opencode-go/worker-model",
    "local-plamo/plamo-3-translate-8b",
  ]);
});

test("leaves out the worker model when llm.worker is not configured", () => {
  const config = createConfig();

  assert.deepEqual(describeModels(collectModelsInUse(config)), ["opencode-go/main-model"]);
});

test("leaves out models that disabled features would not use", () => {
  const config = createConfig({
    features: {
      sharedMemory: { enabled: false, llm: { provider: "google", model: "memory-model" } },
      minecraft: { enabled: false },
      userMemory: { enabled: false, llm: { provider: "google", model: "user-memory-model" } },
      voiceChat: {
        enabled: false,
        asrServerUrl: "ws://asr.local",
        llm: { provider: "google", model: "voice-model" },
      },
    },
  });

  assert.deepEqual(describeModels(collectModelsInUse(config)), ["opencode-go/main-model"]);
});
