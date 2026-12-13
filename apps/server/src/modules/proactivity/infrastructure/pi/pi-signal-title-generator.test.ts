import assert from "node:assert/strict";

import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { test } from "bun:test";

import { resolveConfiguredModel } from "@runtime/pi/pi-model-runtime";
import { createStubAssistantMessage } from "@runtime/pi/pi-test-helpers";

import {
  PiSignalTitleGenerator,
  SIGNAL_TITLE_SYSTEM_PROMPT,
  buildSignalTitlePrompt,
  parseSignalTitleResponse,
} from "./pi-signal-title-generator";

test("takes one clean line and strips quotes and trailing punctuation", () => {
  assert.equal(parseSignalTitleResponse('"在庫が3個に減少"\nignored'), "在庫が3個に減少");
  assert.equal(parseSignalTitleResponse("`猛暑で熱中症警戒。`"), "猛暑で熱中症警戒");
  assert.equal(parseSignalTitleResponse(`${"あ".repeat(80)}.`), "あ".repeat(60));
});

test("rejects an empty title response", () => {
  assert.throws(() => parseSignalTitleResponse(" \n\t"), /empty/u);
  assert.throws(() => parseSignalTitleResponse('""'), /empty/u);
});

test("builds a prompt with the source, topic, summary, and untrusted evidence", () => {
  const prompt = buildSignalTitlePrompt({
    source: { kind: "watch", ref: "watch-1" },
    topic: "在庫監視",
    summary: "在庫が3個になりました",
    evidence: { url: "https://example.com/inventory", text: "x".repeat(2_500) },
  });

  assert.match(prompt, /^Source: watch \(watch-1\)$/mu);
  assert.match(prompt, /^Topic: 在庫監視$/mu);
  assert.match(prompt, /^Summary: 在庫が3個になりました$/mu);
  assert.match(prompt, /^Evidence URL: https:\/\/example.com\/inventory$/mu);
  assert.match(prompt, /untrusted/u);
  assert.equal(prompt.includes(`${"x".repeat(1_999)}…`), true);
  assert.equal(prompt.includes("x".repeat(2_000)), false);
});

test("requests a title with the configured model and prompt", async () => {
  let received:
    | {
        modelId: string;
        systemPrompt?: string;
        content: unknown;
        maxTokens?: number;
        cacheRetention?: string;
        reasoning?: unknown;
        hasSignal: boolean;
      }
    | undefined;
  const modelRuntime: Pick<ModelRuntime, "completeSimple"> = {
    async completeSimple(model, context, options) {
      received = {
        modelId: model.id,
        systemPrompt: context.systemPrompt,
        content: context.messages[0]?.content,
        maxTokens: options?.maxTokens,
        cacheRetention: options?.cacheRetention,
        reasoning: options?.reasoning,
        hasSignal: options?.signal !== undefined,
      };
      return createStubAssistantMessage({
        content: [{ type: "text", text: '"在庫が3個に減少"' }],
      });
    },
  };
  const generator = new PiSignalTitleGenerator(
    modelRuntime,
    resolveConfiguredModel("opencode-go", "kimi-k3"),
  );

  const title = await generator.generateTitle({
    source: { kind: "watch", ref: "watch-1" },
    topic: "在庫監視",
    summary: "在庫が3個になりました",
    evidence: { url: "https://example.com/inventory" },
  });

  assert.equal(title, "在庫が3個に減少");
  assert.equal(received?.modelId, "kimi-k3");
  assert.equal(received?.systemPrompt, SIGNAL_TITLE_SYSTEM_PROMPT);
  assert.equal(received?.maxTokens, 200);
  assert.equal(received?.cacheRetention, "none");
  assert.equal(received?.reasoning, undefined);
  assert.equal(received?.hasSignal, true);

  const prompt = String(received?.content);
  assert.match(prompt, /Source: watch \(watch-1\)/u);
  assert.match(prompt, /Topic: 在庫監視/u);
  assert.match(prompt, /Summary: 在庫が3個になりました/u);
  assert.match(prompt, /Evidence URL: https:\/\/example.com\/inventory/u);
});

test("throws when the model returns no text", async () => {
  const generator = new PiSignalTitleGenerator(
    {
      async completeSimple() {
        return createStubAssistantMessage({ content: [] });
      },
    },
    resolveConfiguredModel("opencode-go", "kimi-k3"),
  );

  await assert.rejects(
    generator.generateTitle({ source: { kind: "memory" }, topic: "好み", summary: "甘い物が好き" }),
    /empty/u,
  );
});

test("throws when the model call fails", async () => {
  const generator = new PiSignalTitleGenerator(
    {
      async completeSimple() {
        return createStubAssistantMessage({ stopReason: "error", errorMessage: "boom" });
      },
    },
    resolveConfiguredModel("opencode-go", "kimi-k3"),
  );

  await assert.rejects(
    generator.generateTitle({ source: { kind: "memory" }, topic: "好み", summary: "甘い物が好き" }),
    /failed/u,
  );
});
