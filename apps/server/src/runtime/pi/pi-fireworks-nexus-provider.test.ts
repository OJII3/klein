import assert from "node:assert/strict";
import test from "node:test";

import { hasApi, type RefreshModelsContext } from "@earendil-works/pi-ai";

import {
  FIREWORKS_NEXUS_API_KEY_ENV,
  FIREWORKS_NEXUS_BASE_URL,
  FIREWORKS_NEXUS_PROVIDER_ID,
  createFireworksNexusProvider,
} from "./pi-fireworks-nexus-provider";

function createRefreshContext(key: string): RefreshModelsContext {
  return {
    credential: { type: "api_key", key },
    allowNetwork: true,
    force: true,
    signal: new AbortController().signal,
    publish: async (publication) => {
      publication.update?.();
      return true;
    },
  };
}

test("provides the bundled Fireworks Nexus models", () => {
  const provider = createFireworksNexusProvider();
  const models = provider.getModels();
  const auto = models.find((candidate) => candidate.id === "auto");
  const deepseek = models.find(
    (candidate) => candidate.id === "accounts/fireworks/models/deepseek-v4p1-flash-1214",
  );
  const ultrafast = models.find(
    (candidate) => candidate.id === "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast",
  );
  const builtin = models.find((candidate) => candidate.id === "accounts/fireworks/models/glm-5p3");

  assert.equal(provider.id, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(provider.baseUrl, FIREWORKS_NEXUS_BASE_URL);
  assert.ok(
    models.every(
      (candidate) =>
        candidate.provider === FIREWORKS_NEXUS_PROVIDER_ID &&
        candidate.api === "openai-completions",
    ),
  );
  assert.equal(
    models.some((candidate) => candidate.id === "accounts/fireworks/models/deepseek-v4p1-flash"),
    false,
  );
  assert.equal(
    models.some((candidate) => candidate.id === "accounts/fireworks/models/ember-1"),
    false,
  );

  assert.ok(auto);
  if (!hasApi(auto, "openai-completions")) {
    throw new Error("auto should use openai-completions");
  }
  assert.equal(auto.provider, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(auto.api, "openai-completions");
  assert.equal(auto.baseUrl, FIREWORKS_NEXUS_BASE_URL);
  assert.equal(auto.name, "Nexus Auto");
  assert.equal(auto.reasoning, true);
  assert.deepEqual(auto.input, ["text", "image"]);
  assert.equal(auto.contextWindow, 1_048_575);
  assert.equal(auto.maxTokens, 131_072);
  assert.equal(auto.cost.input, 0);
  assert.equal(auto.cost.output, 0);
  assert.equal(auto.cost.cacheRead, 0);
  assert.equal(auto.cost.cacheWrite, 0);
  assert.equal(auto.thinkingLevelMap?.off, null);
  assert.equal(auto.thinkingLevelMap?.low, "low");
  assert.equal(auto.thinkingLevelMap?.medium, null);
  assert.equal(auto.thinkingLevelMap?.high, "high");
  assert.equal(auto.thinkingLevelMap?.max, "max");
  assert.equal(auto.compat?.sendSessionAffinityHeaders, true);

  assert.ok(deepseek);
  if (!hasApi(deepseek, "openai-completions")) {
    throw new Error("DeepSeek should use openai-completions");
  }
  assert.equal(deepseek.provider, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(deepseek.api, "openai-completions");
  assert.equal(deepseek.baseUrl, FIREWORKS_NEXUS_BASE_URL);
  assert.equal(deepseek.name, "DeepSeek V4.1 Flash 1214");
  assert.equal(deepseek.reasoning, true);
  assert.deepEqual(deepseek.input, ["text", "image"]);
  assert.equal(deepseek.contextWindow, 1_048_576);
  assert.equal(deepseek.maxTokens, 384_000);
  assert.equal(deepseek.cost.input, 0.15);
  assert.equal(deepseek.cost.output, 0.6);
  assert.equal(deepseek.cost.cacheRead, 0.003);
  assert.equal(deepseek.cost.cacheWrite, 0);
  assert.equal(deepseek.thinkingLevelMap?.off, null);
  assert.equal(deepseek.thinkingLevelMap?.low, "low");
  assert.equal(deepseek.thinkingLevelMap?.medium, null);
  assert.equal(deepseek.thinkingLevelMap?.high, "high");
  assert.equal(deepseek.thinkingLevelMap?.max, "max");
  assert.equal(deepseek.compat?.sendSessionAffinityHeaders, true);
  assert.deepEqual(deepseek.inputLimits?.images?.resize, {
    maxWidth: 2000,
    maxHeight: 2000,
    maxBytes: 4_718_592,
    jpegQuality: 80,
  });

  assert.ok(ultrafast);
  assert.equal(ultrafast.name, "DeepSeek V4.1 Flash 1214 Ultra-fast");
  assert.equal(ultrafast.cost.input, 0.375);
  assert.equal(ultrafast.cost.output, 1.5);
  assert.equal(ultrafast.cost.cacheRead, 0.0075);
  assert.equal(ultrafast.cost.cacheWrite, 0);

  assert.ok(builtin);
  assert.equal(builtin.provider, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(builtin.api, "openai-completions");
  assert.equal(builtin.baseUrl, FIREWORKS_NEXUS_BASE_URL);
  assert.equal(builtin.name, "GLM 5.3");
  assert.equal(builtin.cost.input, 1.4);
});

test("resolves the Fireworks Nexus API key from the provider env vars in order", async () => {
  const provider = createFireworksNexusProvider();
  const auth = provider.auth.apiKey;
  assert.ok(auth);
  assert.equal(auth.name, "Fireworks Nexus API key");
  const resolve = (environment: Readonly<Record<string, string>>) =>
    auth.resolve({
      ctx: {
        env: async (name) => environment[name],
        fileExists: async () => false,
      },
      signal: new AbortController().signal,
    });

  const primary = await resolve({
    FIREWORKS_NEXUS_API_KEY: "nexus-key",
    FIREWORKS_API_KEY: "fallback-key",
  });
  assert.equal(primary?.auth.apiKey, "nexus-key");
  assert.equal(primary?.source, FIREWORKS_NEXUS_API_KEY_ENV);

  const fallback = await resolve({ FIREWORKS_API_KEY: "fallback-key" });
  assert.equal(fallback?.auth.apiKey, "fallback-key");
  assert.equal(fallback?.source, "FIREWORKS_API_KEY");

  assert.equal(await resolve({}), undefined);
});

test("refreshes the Fireworks Nexus catalog and merges it with the bundled models", async () => {
  const originalFetch = globalThis.fetch;
  const requested: { url: string; authorization: string | null; accept: string | null }[] = [];
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requested.push({
      url: request.url,
      authorization: request.headers.get("authorization"),
      accept: request.headers.get("accept"),
    });
    return Response.json({
      object: "list",
      data: [
        {
          id: "accounts/fireworks/models/new-model",
          display_name: "New Model",
          context_length: 524_288,
          max_completion_tokens: 65_536,
          input_modalities: ["text", "image"],
          aliases: ["accounts/fireworks/routers/new-latest"],
          pricing: [
            { sku: "LLM input tokens (cached)", amount: "0.01", unit: "1M tokens" },
            { sku: "LLM input tokens (uncached)", amount: "0.5", unit: "1M tokens" },
            { sku: "LLM output tokens", amount: "1.0", unit: "1M tokens" },
          ],
        },
        {
          id: "accounts/fireworks/models/route-source",
          display_name: "Route Ultra-fast",
          usage_identifier: "accounts/fireworks/routers/route-source-ultrafast",
          aliases: ["accounts/fireworks/routers/route-source-fast-latest"],
          context_length: 1_048_576,
          max_output_tokens: 384_000,
          input_modalities: ["text", "image"],
          pricing: [
            { sku: "LLM input tokens (cached)", amount: "0.0075", unit: "1M tokens" },
            { sku: "LLM input tokens (uncached)", amount: "0.375", unit: "1M tokens" },
            { sku: "LLM output tokens", amount: "1.5", unit: "1M tokens" },
          ],
        },
        {
          id: "firerouter/auto",
          display_name: "Nexus Auto API",
          usage_identifier: "auto",
          aliases: ["firerouter/auto"],
          context_length: 2_000_000,
          max_completion_tokens: 8_192,
          input_modalities: ["text"],
          pricing: [
            { sku: "LLM input tokens (uncached)", amount: "9", unit: "1M tokens" },
            { sku: "LLM output tokens", amount: "18", unit: "1M tokens" },
          ],
        },
        {
          id: "accounts/fireworks/models/glm-5p3",
          display_name: "GLM 5.3 API",
          context_length: 4_096,
          max_completion_tokens: 1_024,
          input_modalities: ["text"],
          pricing: [{ sku: "LLM input tokens (uncached)", amount: "99", unit: "1M tokens" }],
        },
        {
          id: "accounts/fireworks/models/text-only",
          input_modalities: ["text"],
        },
        {
          id: "accounts/fireworks/models/mode-duplicate",
          display_name: "Priority Duplicate",
          serverless_mode: "priority",
          context_length: 1_000,
          max_completion_tokens: 100,
          input_modalities: ["text"],
          pricing: [{ sku: "LLM input tokens (uncached)", amount: "9", unit: "1M tokens" }],
        },
        {
          id: "accounts/fireworks/models/mode-duplicate",
          display_name: "Standard Duplicate",
          serverless_mode: "standard",
          context_length: 2_000,
          max_completion_tokens: 200,
          input_modalities: ["text"],
          pricing: [{ sku: "LLM input tokens (uncached)", amount: "1", unit: "1M tokens" }],
        },
        {
          id: "accounts/fireworks/models/no-mode-duplicate",
          display_name: "Service Tier Priority Duplicate",
          service_tier: "priority",
          context_length: 3_000,
          max_completion_tokens: 300,
          input_modalities: ["text"],
          pricing: [{ sku: "LLM input tokens (uncached)", amount: "7", unit: "1M tokens" }],
        },
        {
          id: "accounts/fireworks/models/no-mode-duplicate",
          display_name: "No-mode Duplicate",
          context_length: 4_000,
          max_completion_tokens: 400,
          input_modalities: ["text"],
          pricing: [{ sku: "LLM input tokens (uncached)", amount: "2", unit: "1M tokens" }],
        },
        {
          id: "accounts/fireworks/models/blank-numbers",
          display_name: "Blank Numbers",
          context_length: "   ",
          max_completion_tokens: 0,
          max_output_tokens: -1,
          input_modalities: ["text"],
          pricing: [
            { sku: "LLM input tokens (uncached)", amount: "   ", unit: "1M tokens" },
            { sku: "LLM output tokens", amount: "0", unit: "1M tokens" },
          ],
        },
      ],
    });
  };

  try {
    const provider = createFireworksNexusProvider();
    await provider.refreshModels?.(createRefreshContext("fw_live_test"));

    const models = provider.getModels();
    const newModel = models.find(
      (candidate) => candidate.id === "accounts/fireworks/models/new-model",
    );
    assert.ok(newModel);
    if (!hasApi(newModel, "openai-completions")) {
      throw new Error("New model should use openai-completions");
    }
    assert.equal(newModel.name, "New Model");
    assert.equal(newModel.provider, FIREWORKS_NEXUS_PROVIDER_ID);
    assert.equal(newModel.api, "openai-completions");
    assert.equal(newModel.baseUrl, FIREWORKS_NEXUS_BASE_URL);
    assert.equal(newModel.reasoning, true);
    assert.deepEqual(newModel.input, ["text", "image"]);
    assert.equal(newModel.contextWindow, 524_288);
    assert.equal(newModel.maxTokens, 65_536);
    assert.equal(newModel.cost.input, 0.5);
    assert.equal(newModel.cost.output, 1);
    assert.equal(newModel.cost.cacheRead, 0.01);
    assert.equal(newModel.cost.cacheWrite, 0);
    assert.equal(newModel.thinkingLevelMap?.low, "low");
    assert.equal(newModel.thinkingLevelMap?.medium, null);
    assert.equal(newModel.compat?.supportsStore, false);
    assert.equal(newModel.compat?.supportsStrictMode, true);
    assert.equal(newModel.compat?.sendSessionAffinityHeaders, true);
    assert.equal(newModel.compat?.supportsLongCacheRetention, false);

    const aliasModel = models.find(
      (candidate) => candidate.id === "accounts/fireworks/routers/new-latest",
    );
    assert.ok(aliasModel);
    assert.equal(aliasModel.name, "New Model");
    assert.equal(aliasModel.cost.input, 0.5);

    const routeModel = models.find(
      (candidate) => candidate.id === "accounts/fireworks/routers/route-source-ultrafast",
    );
    assert.ok(routeModel);
    assert.equal(routeModel.name, "Route Ultra-fast");
    assert.equal(routeModel.maxTokens, 384_000);
    assert.equal(routeModel.cost.input, 0.375);
    assert.equal(routeModel.cost.output, 1.5);
    assert.equal(routeModel.cost.cacheRead, 0.0075);
    const routeAlias = models.find(
      (candidate) => candidate.id === "accounts/fireworks/routers/route-source-fast-latest",
    );
    assert.ok(routeAlias);
    assert.equal(routeAlias.name, "Route Ultra-fast");
    assert.equal(routeAlias.cost.input, 0.375);
    assert.equal(
      models.some((candidate) => candidate.id === "accounts/fireworks/models/route-source"),
      false,
    );

    const auto = models.find((candidate) => candidate.id === "auto");
    assert.ok(auto);
    assert.equal(auto.name, "Nexus Auto");
    assert.equal(auto.contextWindow, 1_048_575);
    assert.equal(auto.maxTokens, 131_072);
    assert.equal(auto.cost.input, 0);
    assert.equal(models.filter((candidate) => candidate.id === "auto").length, 1);
    assert.equal(
      models.some((candidate) => candidate.id === "firerouter/auto"),
      false,
    );

    const builtin = models.find(
      (candidate) => candidate.id === "accounts/fireworks/models/glm-5p3",
    );
    assert.ok(builtin);
    assert.equal(builtin.name, "GLM 5.3");
    assert.equal(builtin.cost.input, 1.4);

    const textOnly = models.find(
      (candidate) => candidate.id === "accounts/fireworks/models/text-only",
    );
    assert.ok(textOnly);
    assert.equal(textOnly.name, "accounts/fireworks/models/text-only");
    assert.deepEqual(textOnly.input, ["text"]);
    assert.equal(textOnly.contextWindow, 1_048_576);
    assert.equal(textOnly.maxTokens, 131_072);
    assert.equal(textOnly.cost.input, 0);
    assert.equal(textOnly.cost.output, 0);

    const modeDuplicate = models.find(
      (candidate) => candidate.id === "accounts/fireworks/models/mode-duplicate",
    );
    assert.ok(modeDuplicate);
    assert.equal(modeDuplicate.name, "Standard Duplicate");
    assert.equal(modeDuplicate.cost.input, 1);
    assert.equal(modeDuplicate.contextWindow, 2_000);
    assert.equal(modeDuplicate.maxTokens, 200);

    const noModeDuplicate = models.find(
      (candidate) => candidate.id === "accounts/fireworks/models/no-mode-duplicate",
    );
    assert.ok(noModeDuplicate);
    assert.equal(noModeDuplicate.name, "No-mode Duplicate");
    assert.equal(noModeDuplicate.cost.input, 2);
    assert.equal(noModeDuplicate.contextWindow, 4_000);
    assert.equal(noModeDuplicate.maxTokens, 400);

    const blankNumbers = models.find(
      (candidate) => candidate.id === "accounts/fireworks/models/blank-numbers",
    );
    assert.ok(blankNumbers);
    assert.equal(blankNumbers.contextWindow, 1_048_576);
    assert.equal(blankNumbers.maxTokens, 131_072);
    assert.equal(blankNumbers.cost.input, 0);
    assert.equal(blankNumbers.cost.output, 0);

    const deepseek = models.find(
      (candidate) =>
        candidate.id === "accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast",
    );
    assert.ok(deepseek);
    assert.equal(deepseek.name, "DeepSeek V4.1 Flash 1214 Ultra-fast");

    assert.equal(requested.length, 1);
    const request = requested[0];
    assert.ok(request);
    const url = new URL(request.url);
    assert.equal(url.origin, "https://api.fireworks.ai");
    assert.equal(url.pathname, "/v1/serverless/models");
    assert.equal(url.searchParams.get("use_cases"), "coding");
    assert.equal(request.authorization, "Bearer fw_live_test");
    assert.equal(request.accept, "application/json");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fails the catalog refresh when the Fireworks Nexus endpoint fails", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });

  try {
    const provider = createFireworksNexusProvider();
    await assert.rejects(
      provider.refreshModels?.(createRefreshContext("fw_live_test")) ?? Promise.resolve(),
      /Fireworks Nexus model catalog was empty or unavailable: .*503/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fails the catalog refresh when the Fireworks Nexus catalog is empty", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ object: "list", data: [] });

  try {
    const provider = createFireworksNexusProvider();
    await assert.rejects(
      provider.refreshModels?.(createRefreshContext("fw_live_test")) ?? Promise.resolve(),
      /Fireworks Nexus model catalog was empty or unavailable: Fireworks Nexus model catalog response contained no models/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
