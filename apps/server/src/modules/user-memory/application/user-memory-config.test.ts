import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveUserMemoryConfig,
  type UserMemoryConfigInput,
  type UserMemoryFeatureConfig,
} from "./user-memory-config";

const DEFAULT_LLM = { provider: "opencode-go", model: "main-model" } as const;

function createConfig(
  userMemory?: UserMemoryFeatureConfig,
  llm: UserMemoryConfigInput["llm"] = DEFAULT_LLM,
): UserMemoryConfigInput {
  return { userMemory, llm };
}

test("returns undefined when user memory is not configured", () => {
  assert.equal(resolveUserMemoryConfig(createConfig()), undefined);
});

test("keeps the configured directory and model", () => {
  const config = createConfig({
    enabled: true,
    directory: "custom/user-memory",
    llm: { provider: "google", model: "user-memory-model", thinkingLevel: "low" },
  });

  assert.deepEqual(resolveUserMemoryConfig(config), {
    enabled: true,
    directory: "custom/user-memory",
    llm: { provider: "google", model: "user-memory-model", thinkingLevel: "low" },
  });
});

test("falls back to the main model when user memory has no model of its own", () => {
  const config = createConfig(
    { enabled: true },
    { provider: "google", model: "main-model", thinkingLevel: "high" },
  );

  assert.deepEqual(resolveUserMemoryConfig(config)?.llm, {
    provider: "google",
    model: "main-model",
    thinkingLevel: "high",
  });
});
