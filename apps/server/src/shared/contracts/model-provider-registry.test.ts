import assert from "node:assert/strict";
import test from "node:test";

import {
  getModelProviderDescriptor,
  listModelProviderDescriptors,
} from "./model-provider-registry";

test("describes every provider with special behavior", () => {
  const descriptors = new Map(
    listModelProviderDescriptors().map((descriptor) => [descriptor.id, descriptor]),
  );

  assert.deepEqual(descriptors.get("google"), {
    id: "google",
    auth: {
      kind: "runtime",
      timing: "before-model-resolution",
      missingMessage: "GEMINI_API_KEY is required",
    },
    usage: { kind: "estimated", monthlyBudgetUsd: 10 },
  });

  assert.deepEqual(descriptors.get("opencode"), {
    id: "opencode",
    auth: { kind: "runtime", timing: "after-model-resolution" },
    usage: { kind: "none" },
    sessionHeader: "x-opencode-session",
  });

  assert.deepEqual(descriptors.get("opencode-go"), {
    id: "opencode-go",
    auth: {
      kind: "environment",
      environmentVariables: ["OPENCODE_API_KEY"],
      missingMessage: "OPENCODE_API_KEY is required",
    },
    usage: { kind: "opencode-go" },
    sessionHeader: "x-opencode-session",
  });

  assert.deepEqual(descriptors.get("openkodo"), {
    id: "openkodo",
    auth: {
      kind: "environment",
      environmentVariables: ["OPENKODO_API_KEY", "OPENKODO_KEY"],
      missingMessage: "OPENKODO_API_KEY is required",
    },
    usage: { kind: "openkodo" },
  });

  assert.deepEqual(descriptors.get("fireworks-nexus"), {
    id: "fireworks-nexus",
    auth: {
      kind: "environment",
      environmentVariables: ["FIREWORKS_NEXUS_API_KEY", "FIREWORKS_API_KEY"],
      missingMessage: "FIREWORKS_NEXUS_API_KEY or FIREWORKS_API_KEY is required",
    },
    usage: { kind: "none" },
  });
});

test("registers each known provider once", () => {
  assert.deepEqual(
    listModelProviderDescriptors().map((descriptor) => descriptor.id),
    ["google", "opencode", "opencode-go", "openkodo", "fireworks-nexus"],
  );
});

test("falls back to runtime credentials and no usage for unknown providers", () => {
  assert.deepEqual(getModelProviderDescriptor("local-qwen"), {
    id: "local-qwen",
    auth: { kind: "runtime", timing: "after-model-resolution" },
    usage: { kind: "none" },
  });
});

test("keeps registry metadata immutable at runtime", () => {
  const descriptors = listModelProviderDescriptors();

  assert.equal(Object.isFrozen(descriptors), true);
  for (const descriptor of descriptors) {
    assert.equal(Object.isFrozen(descriptor), true);
    assert.equal(Object.isFrozen(descriptor.auth), true);
    assert.equal(Object.isFrozen(descriptor.usage), true);
    if (descriptor.auth.kind === "environment") {
      assert.equal(Object.isFrozen(descriptor.auth.environmentVariables), true);
    }
  }
  assert.equal(Object.isFrozen(getModelProviderDescriptor("local-qwen")), true);
});
