import assert from "node:assert/strict";
import test from "node:test";

import {
  hasApi,
  normalizeContext,
  type Api,
  type Model,
  type RefreshModelsContext,
} from "@earendil-works/pi-ai";

import { isRecord } from "@shared/kernel/type-guards";

import {
  FIREWORKS_NEXUS_API_KEY_ENV,
  FIREWORKS_NEXUS_BASE_URL,
  FIREWORKS_NEXUS_PROVIDER_ID,
  createFireworksNexusProvider,
  rewriteFireworksNexusPayload,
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
        candidate.api === "anthropic-messages",
    ),
  );
  const flash = models.find(
    (candidate) => candidate.id === "accounts/fireworks/models/deepseek-v4p1-flash",
  );
  assert.ok(flash);
  if (!hasApi(flash, "anthropic-messages")) {
    throw new Error("DeepSeek V4.1 Flash should use anthropic-messages");
  }
  assert.equal(flash.api, "anthropic-messages");
  const ember = models.find((candidate) => candidate.id === "accounts/fireworks/models/ember-1");
  assert.ok(ember);
  if (!hasApi(ember, "anthropic-messages")) {
    throw new Error("Ember 1 should use anthropic-messages");
  }
  assert.equal(ember.api, "anthropic-messages");

  assert.ok(auto);
  if (!hasApi(auto, "anthropic-messages")) {
    throw new Error("auto should use anthropic-messages");
  }
  assert.equal(auto.provider, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(auto.api, "anthropic-messages");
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
  assert.equal(auto.compat?.allowEmptySignature, true);
  assert.equal(auto.compat?.sendSessionAffinityHeaders, true);
  assert.equal(auto.compat?.supportsEagerToolInputStreaming, false);
  assert.equal(auto.compat?.supportsCacheControlOnTools, false);
  assert.equal(auto.compat?.supportsLongCacheRetention, false);
  assert.equal(auto.compat?.forceAdaptiveThinking, true);
  assert.equal(auto.compat?.supportsMidConvoSystemMessages, true);
  assert.equal(auto.compat?.supportsMidConvoToolChanges, true);

  assert.ok(deepseek);
  if (!hasApi(deepseek, "anthropic-messages")) {
    throw new Error("DeepSeek should use anthropic-messages");
  }
  assert.equal(deepseek.provider, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(deepseek.api, "anthropic-messages");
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
  assert.equal(deepseek.compat?.supportsMidConvoSystemMessages, true);
  assert.equal(deepseek.compat?.supportsMidConvoToolChanges, true);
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
  if (!hasApi(builtin, "anthropic-messages")) {
    throw new Error("GLM 5.3 should use anthropic-messages");
  }
  assert.equal(builtin.provider, FIREWORKS_NEXUS_PROVIDER_ID);
  assert.equal(builtin.api, "anthropic-messages");
  assert.equal(builtin.baseUrl, FIREWORKS_NEXUS_BASE_URL);
  assert.equal(builtin.name, "GLM 5.3");
  assert.equal(builtin.cost.input, 1.4);
  assert.equal(builtin.compat?.allowEmptySignature, true);
  assert.equal(builtin.compat?.supportsEagerToolInputStreaming, false);
  assert.equal(builtin.compat?.supportsCacheControlOnTools, false);
  assert.equal(builtin.compat?.supportsLongCacheRetention, false);
  assert.equal(builtin.compat?.forceAdaptiveThinking, true);
  assert.equal(builtin.compat?.supportsMidConvoSystemMessages, true);
  assert.equal(builtin.compat?.supportsMidConvoToolChanges, true);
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
    if (!hasApi(newModel, "anthropic-messages")) {
      throw new Error("New model should use anthropic-messages");
    }
    assert.equal(newModel.name, "New Model");
    assert.equal(newModel.provider, FIREWORKS_NEXUS_PROVIDER_ID);
    assert.equal(newModel.api, "anthropic-messages");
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
    assert.equal(newModel.compat?.allowEmptySignature, true);
    assert.equal(newModel.compat?.sendSessionAffinityHeaders, true);
    assert.equal(newModel.compat?.supportsEagerToolInputStreaming, false);
    assert.equal(newModel.compat?.supportsCacheControlOnTools, false);
    assert.equal(newModel.compat?.supportsLongCacheRetention, false);
    assert.equal(newModel.compat?.forceAdaptiveThinking, true);
    assert.equal(newModel.compat?.supportsMidConvoSystemMessages, true);
    assert.equal(newModel.compat?.supportsMidConvoToolChanges, true);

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

test("rewrites the deferred placeholder and inline-tools beta without tool changes", () => {
  const existingTool = {
    name: "existing_tool",
    description: "Existing tool",
    input_schema: { type: "object", properties: {} },
  };
  const payload = {
    model: "auto",
    tools: [
      existingTool,
      {
        name: "__pi_deferred_placeholder__",
        description: "Reserved placeholder. Never available. Never call this.",
        input_schema: { type: "object", properties: {}, required: [] },
        defer_loading: true,
      },
    ],
    messages: [{ role: "user", content: "hello" }],
    betas: ["fine-grained-tool-streaming-2025-05-14", "inline-tools-2026-09-15"],
  };

  const rewritten = rewriteFireworksNexusPayload(payload);
  assert.ok(isRecord(rewritten));
  assert.deepEqual(rewritten.tools, [existingTool]);
  assert.deepEqual(rewritten.messages, payload.messages);
  assert.deepEqual(rewritten.betas, [
    "fine-grained-tool-streaming-2025-05-14",
    "mid-conversation-tool-changes-2026-07-01",
  ]);
  assert.equal(payload.tools.length, 2);
  assert.deepEqual(payload.betas, [
    "fine-grained-tool-streaming-2025-05-14",
    "inline-tools-2026-09-15",
  ]);
});

test("moves inline tool additions to deferred declarations after existing tools", () => {
  const existingTool = {
    name: "existing_tool",
    description: "Existing tool",
    input_schema: { type: "object", properties: {} },
  };
  const addedTool = {
    name: "added_tool",
    description: "Added tool",
    input_schema: {
      type: "object",
      properties: { value: { type: "string" } },
      required: ["value"],
    },
  };
  const payload = {
    tools: [
      existingTool,
      {
        name: "__pi_deferred_placeholder__",
        description: "Reserved placeholder. Never available. Never call this.",
        input_schema: { type: "object", properties: {}, required: [] },
        defer_loading: true,
      },
    ],
    messages: [
      {
        role: "system",
        content: [
          { type: "text", text: "Tool update" },
          { type: "tool_addition", tool: { type: "tool_definition", definition: addedTool } },
          {
            type: "tool_addition",
            tool: {
              type: "tool_definition",
              definition: {
                name: "fallback_tool",
                description: "Fallback tool",
                input_schema: "invalid",
              },
            },
          },
          {
            type: "tool_addition",
            tool: {
              type: "tool_definition",
              definition: { ...addedTool, description: "Duplicate" },
            },
          },
        ],
      },
    ],
    betas: ["inline-tools-2026-09-15"],
  };

  const rewritten = rewriteFireworksNexusPayload(payload);
  assert.ok(isRecord(rewritten));
  assert.deepEqual(rewritten.tools, [
    existingTool,
    { ...addedTool, defer_loading: true },
    {
      name: "fallback_tool",
      description: "Fallback tool",
      input_schema: { type: "object", properties: {} },
      defer_loading: true,
    },
  ]);
  const messages: unknown[] = Array.isArray(rewritten.messages) ? rewritten.messages : [];
  const message = messages[0];
  assert.ok(isRecord(message));
  assert.deepEqual(message.content, [
    { type: "text", text: "Tool update" },
    { type: "tool_addition", tool: { type: "tool_reference", name: "added_tool" } },
    { type: "tool_addition", tool: { type: "tool_reference", name: "fallback_tool" } },
    { type: "tool_addition", tool: { type: "tool_reference", name: "added_tool" } },
  ]);
  assert.deepEqual(rewritten.betas, ["mid-conversation-tool-changes-2026-07-01"]);
});

test("rewriteFireworksNexusPayload is idempotent", () => {
  const payload = {
    tools: [
      {
        name: "__pi_deferred_placeholder__",
        description: "Reserved placeholder. Never available. Never call this.",
        input_schema: { type: "object", properties: {}, required: [] },
        defer_loading: true,
      },
    ],
    messages: [
      {
        role: "system",
        content: [
          {
            type: "tool_addition",
            tool: {
              type: "tool_definition",
              definition: {
                name: "added_tool",
                description: "Added tool",
                input_schema: { type: "object", properties: {} },
              },
            },
          },
        ],
      },
    ],
    betas: ["inline-tools-2026-09-15"],
  };

  const once = rewriteFireworksNexusPayload(payload);
  const twice = rewriteFireworksNexusPayload(once);
  assert.deepEqual(twice, once);
});

test("leaves tool_removal blocks, text blocks, and non-system messages untouched", () => {
  const removalBlock = {
    type: "tool_removal",
    tool: { type: "tool_reference", name: "removed_tool" },
  };
  const textBlock = { type: "text", text: "Tool removed" };
  const userMessage = { role: "user", content: [{ type: "text", text: "hello" }] };
  const payload = {
    messages: [{ role: "system", content: [textBlock, removalBlock] }, userMessage],
    betas: ["mid-conversation-tool-changes-2026-07-01"],
  };

  const rewritten = rewriteFireworksNexusPayload(payload);
  assert.ok(isRecord(rewritten));
  assert.deepEqual(rewritten.messages, payload.messages);
  assert.equal("tools" in rewritten, false);
  assert.deepEqual(rewritten.betas, ["mid-conversation-tool-changes-2026-07-01"]);
});

test("wires the payload rewrite into the provider streamSimple", async () => {
  const provider = createFireworksNexusProvider();
  const model = provider.getModels().find((candidate) => candidate.id === "auto");
  assert.ok(model);
  if (!hasApi(model, "anthropic-messages")) {
    throw new Error("auto should use anthropic-messages");
  }
  const context = normalizeContext({
    systemPrompt: "You are a test assistant.",
    tools: [
      {
        name: "initial_tool",
        description: "Initial tool",
        parameters: { type: "object", properties: {} },
      },
    ],
    messages: [
      { role: "user", content: "hello", timestamp: 1 },
      {
        role: "system",
        content: "",
        toolsAdded: [
          {
            name: "added_tool",
            description: "Added tool",
            parameters: {
              type: "object",
              properties: { value: { type: "string" } },
              required: ["value"],
            },
          },
        ],
        timestamp: 2,
      },
    ],
  });

  let captured: unknown;
  const sentinel = new Error("payload captured");
  const stream = provider.streamSimple(model, context, {
    apiKey: "test",
    onPayload: (payload) => {
      captured = payload;
      throw sentinel;
    },
  });
  const result = await stream.result();
  assert.equal(result.stopReason, "error");
  assert.match(result.errorMessage ?? "", /payload captured/);

  assert.ok(isRecord(captured));
  const tools: unknown[] = Array.isArray(captured.tools) ? captured.tools : [];
  assert.equal(
    tools.some((tool) => isRecord(tool) && tool.name === "__pi_deferred_placeholder__"),
    false,
  );
  const addedTool = tools.find((tool) => isRecord(tool) && tool.name === "added_tool");
  assert.ok(isRecord(addedTool));
  assert.equal(addedTool.defer_loading, true);
  assert.equal(addedTool.description, "Added tool");
  assert.deepEqual(addedTool.input_schema, {
    type: "object",
    properties: { value: { type: "string" } },
    required: ["value"],
  });
  const betas: unknown[] = Array.isArray(captured.betas) ? captured.betas : [];
  assert.equal(betas.includes("mid-conversation-tool-changes-2026-07-01"), true);
  assert.equal(betas.includes("inline-tools-2026-09-15"), false);
});

test("normalizes a legacy custom model baseUrl and api before requesting", async () => {
  const provider = createFireworksNexusProvider();
  const model = provider.getModels().find((candidate) => candidate.id === "auto");
  assert.ok(model);
  const legacyModel: Model<Api> = {
    ...model,
    api: "openai-completions",
    baseUrl: "https://api.fireworks.ai/inference/v1",
  };

  const originalFetch = globalThis.fetch;
  let requestedUrl: string | undefined;
  globalThis.fetch = async (input: string | URL | Request) => {
    requestedUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return new Response(JSON.stringify({ error: { message: "stop" } }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const context = normalizeContext({
      systemPrompt: "You are a test assistant.",
      messages: [{ role: "user", content: "hello", timestamp: 1 }],
    });
    const stream = provider.streamSimple(legacyModel, context, { apiKey: "test" });
    await stream.result();
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requestedUrl?.split("?")[0], "https://api.fireworks.ai/inference/v1/messages");
});
