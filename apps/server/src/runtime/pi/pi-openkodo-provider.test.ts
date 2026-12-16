import assert from "node:assert/strict";
import test from "node:test";

import { hasApi, type RefreshModelsContext } from "@earendil-works/pi-ai";

import {
  OPENKODO_BASE_URL,
  OPENKODO_PROVIDER_ID,
  createOpenKodoProvider,
} from "./pi-openkodo-provider";

test("provides the bundled OpenKodo models", () => {
  const provider = createOpenKodoProvider();
  const model = provider
    .getModels()
    .find((candidate) => candidate.id === "deepseek-v4.1-flash-1214");

  assert.equal(provider.id, OPENKODO_PROVIDER_ID);
  assert.ok(model);
  assert.equal(model.provider, OPENKODO_PROVIDER_ID);
  assert.equal(model.api, "openai-completions");
  assert.equal(model.baseUrl, OPENKODO_BASE_URL);
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.input, ["text", "image"]);
  assert.equal(model.contextWindow, 1_000_000);
  assert.equal(model.maxTokens, 65_536);
  assert.equal(model.cost.input, 0.15);
  assert.equal(model.cost.output, 0.6);
  assert.equal(model.thinkingLevelMap?.off, "none");
  assert.equal(model.thinkingLevelMap?.medium, null);
  assert.ok(hasApi(model, "openai-completions"));
  assert.equal(model.compat?.supportsStore, false);
});

test("refreshes the OpenKodo catalog from the public and account endpoints", async () => {
  const originalFetch = globalThis.fetch;
  const requested: { url: string; authorization: string | null }[] = [];
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requested.push({ url: request.url, authorization: request.headers.get("authorization") });
    if (request.url === "https://api.openkodo.ai/api/public/models") {
      return Response.json({
        models: [
          {
            code: "future-chat",
            name: "Future Chat",
            kind: "chat",
            is_active: true,
            context_window: 500_000,
            max_output: 32_000,
            architecture: { input_modalities: ["text", "image"] },
            reasoning_efforts: ["low", "high"],
            input_price_micros_per_mtok: 1_000_000,
            output_price_micros_per_mtok: 2_000_000,
            cached_input_price_micros_per_mtok: 50_000,
            cache_write_price_micros_per_mtok: 0,
          },
          {
            code: "future-video",
            name: "Future Video",
            kind: "video",
            is_active: true,
          },
        ],
      });
    }
    if (request.url === "https://api.openkodo.ai/v1/models") {
      return Response.json({
        data: [
          {
            id: "future-chat",
            name: "Future Chat",
            context_length: 500_000,
            max_output_tokens: 32_000,
            architecture: { input_modalities: ["text", "image"] },
            reasoning: { supported: true, efforts: ["low", "high"] },
          },
        ],
      });
    }
    throw new Error(`Unexpected request: ${request.url}`);
  };

  try {
    const provider = createOpenKodoProvider();
    const controller = new AbortController();
    const context: RefreshModelsContext = {
      credential: { type: "api_key", key: "ok_live_test" },
      allowNetwork: true,
      force: true,
      signal: controller.signal,
      publish: async (publication) => {
        publication.update?.();
        return true;
      },
    };

    await provider.refreshModels?.(context);

    const models = provider.getModels();
    const model = models.find((candidate) => candidate.id === "future-chat");
    assert.ok(model);
    assert.equal(model.name, "Future Chat");
    assert.equal(model.reasoning, true);
    assert.deepEqual(model.input, ["text", "image"]);
    assert.equal(model.contextWindow, 500_000);
    assert.equal(model.maxTokens, 32_000);
    assert.equal(model.cost.input, 1);
    assert.equal(model.cost.output, 2);
    assert.equal(model.cost.cacheRead, 0.05);
    assert.equal(model.thinkingLevelMap?.low, "low");
    assert.equal(model.thinkingLevelMap?.medium, null);
    assert.equal(
      models.some((candidate) => candidate.id === "future-video"),
      false,
    );
    assert.equal(
      requested.find((request) => request.url.endsWith("/v1/models"))?.authorization,
      "Bearer ok_live_test",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fails the catalog refresh when both OpenKodo endpoints fail", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });

  try {
    const provider = createOpenKodoProvider();
    const context: RefreshModelsContext = {
      credential: { type: "api_key", key: "ok_live_test" },
      allowNetwork: true,
      force: true,
      signal: new AbortController().signal,
      publish: async (publication) => {
        publication.update?.();
        return true;
      },
    };

    await assert.rejects(
      provider.refreshModels?.(context) ?? Promise.resolve(),
      /OpenKodo model catalog was empty or unavailable: .*503/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
