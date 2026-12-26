import assert from "node:assert/strict";
import test from "node:test";

import { EstimatedUsageProvider } from "./estimated-usage-provider";
import { FireworksNexusUsageProvider } from "./fireworks-nexus-usage-provider";
import { OpenCodeGoUsageProvider } from "./opencode-go-usage-provider";
import { resolveUsageProvider, type ResolveUsageProviderInput } from "./resolve-usage-provider";

const AGENT_DIRECTORY = "/tmp/klein-agent";

function createInput(overrides: Partial<ResolveUsageProviderInput>): ResolveUsageProviderInput {
  return {
    agentDirectory: AGENT_DIRECTORY,
    provider: "google",
    providerApiKeys: new Map(),
    ...overrides,
  };
}

test("estimates Google spend from local session usage", () => {
  assert.ok(
    resolveUsageProvider(createInput({ provider: "google" })) instanceof EstimatedUsageProvider,
  );
});

test("reads OpenCode Go usage when the API key is available", () => {
  const provider = resolveUsageProvider(
    createInput({
      provider: "opencode-go",
      providerApiKeys: new Map([["opencode-go", "opencode-api-key"]]),
    }),
  );

  assert.ok(provider instanceof OpenCodeGoUsageProvider);
});

test("reports no usage when the OpenCode Go API key is missing", () => {
  assert.equal(resolveUsageProvider(createInput({ provider: "opencode-go" })), undefined);
});

test("reads Fireworks Nexus usage when the API key is available", () => {
  const provider = resolveUsageProvider(
    createInput({
      provider: "fireworks-nexus",
      providerApiKeys: new Map([["fireworks-nexus", "fireworks-api-key"]]),
    }),
  );

  assert.ok(provider instanceof FireworksNexusUsageProvider);
});

test("reports no usage when the Fireworks Nexus API key is missing", () => {
  assert.equal(resolveUsageProvider(createInput({ provider: "fireworks-nexus" })), undefined);
});

test("reports no usage for local providers", () => {
  assert.equal(resolveUsageProvider(createInput({ provider: "local-qwen" })), undefined);
});
