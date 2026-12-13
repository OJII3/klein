import assert from "node:assert/strict";
import test from "node:test";

import { resolveVoiceChatConfig } from "./voice-chat-config";

test("returns undefined when voice chat is not configured", () => {
  assert.equal(resolveVoiceChatConfig(undefined), undefined);
});

test("returns undefined when voice chat is disabled", () => {
  assert.equal(
    resolveVoiceChatConfig({ enabled: false, asrServerUrl: "ws://asr.local" }),
    undefined,
  );
});

test("defaults the language to Japanese", () => {
  assert.deepEqual(resolveVoiceChatConfig({ enabled: true, asrServerUrl: "ws://asr.local" }), {
    asrServerUrl: "ws://asr.local",
    language: "ja",
  });
});

test("keeps the configured language, model, and classifier", () => {
  assert.deepEqual(
    resolveVoiceChatConfig({
      enabled: true,
      asrServerUrl: "ws://asr.local",
      language: "en",
      llm: { provider: "google", model: "voice-model" },
      classifier: {
        provider: "google",
        model: "classifier-model",
      },
    }),
    {
      asrServerUrl: "ws://asr.local",
      language: "en",
      llm: { provider: "google", model: "voice-model" },
      classifier: {
        provider: "google",
        model: "classifier-model",
      },
    },
  );
});
