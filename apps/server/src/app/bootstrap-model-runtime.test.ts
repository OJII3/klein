import assert from "node:assert/strict";
import test from "node:test";

import { getModelProviderDescriptor } from "@shared/contracts/model-provider-registry";
import { assertRuntimeProviderCredentials } from "./bootstrap-model-runtime";

const PROVIDERS = [
  "google",
  "opencode",
  "opencode-go",
  "openkodo",
  "fireworks-nexus",
  "anthropic",
] as const;

test("checks only runtime-auth providers scheduled before model resolution", async () => {
  const checked: string[] = [];

  await assertRuntimeProviderCredentials(
    PROVIDERS.map((provider) => getModelProviderDescriptor(provider)),
    "before-model-resolution",
    async (providerId) => {
      checked.push(providerId);
      return { ok: true };
    },
  );

  assert.deepEqual(checked, ["google"]);
});

test("checks only runtime-auth providers scheduled after model resolution", async () => {
  const checked: string[] = [];

  await assertRuntimeProviderCredentials(
    PROVIDERS.map((provider) => getModelProviderDescriptor(provider)),
    "after-model-resolution",
    async (providerId) => {
      checked.push(providerId);
      return { ok: true };
    },
  );

  assert.deepEqual(checked, ["opencode", "anthropic"]);
});

test("skips providers whose credentials are validated from the environment", async () => {
  let checks = 0;

  await assertRuntimeProviderCredentials(
    ["opencode-go", "openkodo", "fireworks-nexus"].map((provider) =>
      getModelProviderDescriptor(provider),
    ),
    "after-model-resolution",
    async () => {
      checks += 1;
      return { ok: true };
    },
  );

  assert.equal(checks, 0);
});

test("reports the provider-specific missing credential message", async () => {
  await assert.rejects(
    assertRuntimeProviderCredentials(
      [getModelProviderDescriptor("google")],
      "before-model-resolution",
      async () => undefined,
    ),
    /GEMINI_API_KEY is required/u,
  );
});

test("reports the generic missing credential message for other providers", async () => {
  await assert.rejects(
    assertRuntimeProviderCredentials(
      [getModelProviderDescriptor("anthropic")],
      "after-model-resolution",
      async () => undefined,
    ),
    /Configured Pi provider "anthropic" is missing credentials/u,
  );
});
