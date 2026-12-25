import assert from "node:assert/strict";
import test from "node:test";

import {
  ensureConfiguredModels,
  resolveConfiguredImageModel,
  resolveConfiguredModel,
  withOpenCodeSessionHeader,
} from "./pi-model-runtime";

test("resolves a configured built-in model", () => {
  const model = resolveConfiguredModel("opencode-go", "kimi-k3");

  assert.equal(model.provider, "opencode-go");
  assert.equal(model.id, "kimi-k3");
});

test("does not refresh the catalog when every configured model is present", async () => {
  let refreshes = 0;
  const catalog = {
    getModel: () => resolveConfiguredModel("opencode-go", "kimi-k3"),
    refresh: async () => {
      refreshes += 1;
    },
  };

  await ensureConfiguredModels(catalog, [{ provider: "opencode-go", model: "kimi-k3" }]);

  assert.equal(refreshes, 0);
});

test("refreshes the catalog once when a configured model is missing", async () => {
  const model = resolveConfiguredModel("opencode-go", "kimi-k3");
  let refreshed = false;
  const refreshes: { providers?: readonly string[]; force?: boolean }[] = [];
  const catalog = {
    getModel: (provider: string, modelId: string) =>
      refreshed && provider === "google" && modelId === "gemini-2.5-flash" ? model : undefined,
    refresh: async (options: { providers?: readonly string[]; force?: boolean }) => {
      refreshes.push(options);
      refreshed = true;
    },
  };

  await ensureConfiguredModels(catalog, [{ provider: "google", model: "gemini-2.5-flash" }]);

  assert.equal(refreshes.length, 1);
  assert.equal(refreshes[0]?.force, true);
  assert.deepEqual(refreshes[0]?.providers, ["google"]);
});

test("fails with the models still missing after refreshing the catalog", async () => {
  const catalog = {
    getModel: () => undefined,
    refresh: async () => {},
  };

  await assert.rejects(
    ensureConfiguredModels(catalog, [
      { provider: "google", model: "gemini-2.5-flash" },
      { provider: "google", model: "gemini-2.5-flash" },
      { provider: "opencode-go", model: "does-not-exist" },
    ]),
    /Configured Pi model was not found after refreshing the catalog: google\/gemini-2.5-flash, opencode-go\/does-not-exist$/,
  );
});

test("reports why the catalog refresh failed", async () => {
  const catalog = {
    getModel: () => undefined,
    refresh: async () => ({ errors: new Map([["google", new Error("404 Not Found")]]) }),
  };

  await assert.rejects(
    ensureConfiguredModels(catalog, [{ provider: "google", model: "gemini-2.5-flash" }]),
    /catalog refresh failed: google: 404 Not Found/,
  );
});

test("rejects a configured model that the catalog does not contain", () => {
  assert.throws(
    () => resolveConfiguredModel("opencode-go", "does-not-exist"),
    /Configured Pi model was not found: opencode-go\/does-not-exist/,
  );
});

test("adds the stable session header to OpenCode models", () => {
  const model = resolveConfiguredModel("opencode-go", "kimi-k3");
  const configured = withOpenCodeSessionHeader(model, "session-123");

  assert.equal(configured.headers?.["x-opencode-session"], "session-123");
  assert.equal(model.headers, undefined);
});

test("does not add a session header to other providers", () => {
  const model = resolveConfiguredModel("anthropic", "claude-sonnet-4-6");

  assert.equal(withOpenCodeSessionHeader(model, "session-123"), model);
});

test("rejects an image model without image input", () => {
  assert.throws(
    () => resolveConfiguredImageModel("opencode-go", "glm-5.3"),
    /Configured Pi image model does not support image input: opencode-go\/glm-5.3/,
  );
});

test("resolves a configured OpenKodo model from the built-in catalog", () => {
  const model = resolveConfiguredModel("openkodo", "deepseek-v4.1-flash-1214");

  assert.equal(model.provider, "openkodo");
  assert.equal(model.id, "deepseek-v4.1-flash-1214");
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.input, ["text", "image"]);
  assert.equal(model.contextWindow, 1_000_000);
  assert.equal(model.maxTokens, 65_536);
  assert.equal(model.thinkingLevelMap?.off, "none");
});

test("resolves configured Fireworks Nexus models from the built-in catalog", () => {
  const auto = resolveConfiguredModel("fireworks-nexus", "auto");

  assert.equal(auto.provider, "fireworks-nexus");
  assert.equal(auto.id, "auto");
  assert.equal(auto.name, "Nexus Auto");
  assert.equal(auto.reasoning, true);
  assert.deepEqual(auto.input, ["text", "image"]);
  assert.equal(auto.contextWindow, 1_048_575);
  assert.equal(auto.maxTokens, 131_072);
  assert.equal(auto.thinkingLevelMap?.off, null);
  assert.equal(auto.thinkingLevelMap?.low, "low");
  assert.equal(auto.thinkingLevelMap?.medium, null);

  const ultrafast = resolveConfiguredModel(
    "fireworks-nexus",
    "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast",
  );

  assert.equal(ultrafast.provider, "fireworks-nexus");
  assert.equal(ultrafast.id, "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast");
  assert.equal(ultrafast.reasoning, true);
  assert.equal(ultrafast.contextWindow, 1_048_576);
  assert.equal(ultrafast.maxTokens, 384_000);
  assert.equal(ultrafast.cost.input, 0.375);
  assert.equal(ultrafast.cost.output, 1.5);
});
