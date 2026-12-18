import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveSharedMemoryConfig,
  type SharedMemoryConfigInput,
  type SharedMemoryFeatureConfig,
} from "./shared-memory-config";

const DEFAULT_LLM = { provider: "opencode-go", model: "main-model" } as const;

function createConfig(
  sharedMemory?: SharedMemoryFeatureConfig,
  llm: SharedMemoryConfigInput["llm"] = DEFAULT_LLM,
): SharedMemoryConfigInput {
  return { sharedMemory: sharedMemory ?? { enabled: false }, llm };
}

test("applies the default memory settings", () => {
  assert.deepEqual(resolveSharedMemoryConfig(createConfig()), {
    enabled: false,
    directory: ".runtime/memory",
    idleSeconds: 180,
    maxBatchAgeSeconds: 1800,
    maxBatchMessages: 32,
    llm: { provider: "opencode-go", model: "main-model" },
  });
});

test("keeps configured values", () => {
  const config = createConfig({
    enabled: true,
    directory: "custom/memory",
    idleSeconds: 30,
    maxBatchAgeSeconds: 60,
    maxBatchMessages: 8,
    llm: { provider: "google", model: "memory-model", thinkingLevel: "low" },
  });

  assert.deepEqual(resolveSharedMemoryConfig(config), {
    enabled: true,
    directory: "custom/memory",
    idleSeconds: 30,
    maxBatchAgeSeconds: 60,
    maxBatchMessages: 8,
    llm: { provider: "google", model: "memory-model", thinkingLevel: "low" },
  });
});

test("applies the relevance defaults", () => {
  const config = createConfig({
    enabled: true,
    relevance: {
      mode: "on",
      provider: "cloudflare-workers-ai",
      model: "@cf/cloudflare/clef-flash",
    },
  });

  assert.deepEqual(resolveSharedMemoryConfig(config).relevance, {
    mode: "on",
    provider: "cloudflare-workers-ai",
    model: "@cf/cloudflare/clef-flash",
    threshold: 0.4,
    maxCandidates: 8,
    timeoutMs: 1200,
  });
});

test("keeps configured relevance values", () => {
  const config = createConfig({
    enabled: true,
    relevance: {
      mode: "shadow",
      provider: "cloudflare-workers-ai",
      model: "@cf/cloudflare/clef-flash",
      image: {
        provider: "cloudflare-workers-ai",
        model: "@cf/cloudflare/clef-2",
      },
      threshold: 0.7,
      maxCandidates: 3,
      timeoutMs: 500,
    },
  });

  assert.deepEqual(resolveSharedMemoryConfig(config).relevance, {
    mode: "shadow",
    provider: "cloudflare-workers-ai",
    model: "@cf/cloudflare/clef-flash",
    image: {
      provider: "cloudflare-workers-ai",
      model: "@cf/cloudflare/clef-2",
    },
    threshold: 0.7,
    maxCandidates: 3,
    timeoutMs: 500,
  });
});

test("disables relevance when its mode is off", () => {
  const config = createConfig({
    enabled: true,
    relevance: {
      mode: "off",
      provider: "cloudflare-workers-ai",
      model: "@cf/cloudflare/clef-flash",
    },
  });

  assert.equal(resolveSharedMemoryConfig(config).relevance, undefined);
});

test("falls back to the main model when memory has no model of its own", () => {
  const config = createConfig(
    { enabled: true },
    { provider: "google", model: "main-model", thinkingLevel: "high" },
  );

  assert.deepEqual(resolveSharedMemoryConfig(config).llm, {
    provider: "google",
    model: "main-model",
    thinkingLevel: "high",
  });
});
