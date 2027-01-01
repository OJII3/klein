import assert from "node:assert/strict";
import test from "node:test";

import { SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import { createBackgroundCompactionExtension } from "@klein/pi-background-compaction";
import { isRecord } from "@shared/kernel/type-guards";

import {
  buildHandoffSummaryRequest,
  buildHandoffSummarySystemPrompt,
  createHandoffSummarizer,
  extractHandoffSource,
  extractHandoffSummaryResponse,
  formatHandoffSummary,
  HANDOFF_COMPACTION_INSTRUCTIONS,
} from "./pi-handoff-summary";
import {
  createStubAssistantMessage,
  createStubCompactionPreparation,
  createStubExtensionContext,
  createStubModel,
  createStubSessionBeforeCompactEvent,
  createStubUsage,
  createTestModelRegistry,
  loadTestExtension,
} from "./pi-test-helpers";

test("extracts user messages and carries forward the previous compaction summary", () => {
  const result = extractHandoffSource([
    {
      kind: "pi.user",
      model: [{ role: "user", content: [{ type: "text", text: "ユーザーの依頼" }] }],
    },
    {
      kind: "pi.assistant",
      model: [{ role: "assistant", content: [{ type: "text", text: "assistantの説明" }] }],
    },
    {
      kind: "pi.compaction",
      model: [{ role: "user", content: "過去の要約" }],
    },
    {
      kind: "klein.event",
      model: [{ role: "user", content: "続きの依頼" }],
    },
  ]);

  assert.deepEqual(result, {
    source: "ユーザーの依頼\n\n続きの依頼",
    previousSummary: "過去の要約",
  });
});

test("formats at most ten bullets within 800 characters", () => {
  const summary = formatHandoffSummary(
    ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven"]
      .map((item) => `- ${item.repeat(100)}`)
      .join("\n"),
    "クライン",
  );
  const handoffBullets = summary.split("## 引き継ぎ\n")[1];
  assert.ok(handoffBullets !== undefined);

  assert.ok(handoffBullets.split("\n").length <= 10);
  assert.ok(handoffBullets.length <= 800);
  assert.match(handoffBullets, /^- /);
  assert.doesNotMatch(handoffBullets, /eleven/);
});

test("uses the provided character name in handoff system prompt and Goal", () => {
  const prompt = buildHandoffSummarySystemPrompt("月見ヤチヨ");
  const summary = formatHandoffSummary("- 継続中の話題", "月見ヤチヨ");

  assert.match(prompt, /^あなたは月見ヤチヨの次セッション向け引き継ぎメモを作ります。/);
  assert.equal(summary, "## Goal\n月見ヤチヨとして振る舞う\n\n## 引き継ぎ\n- 継続中の話題");
});

test("rejects blank character names", () => {
  assert.throws(() => buildHandoffSummarySystemPrompt("   "), /Handoff character name is required/);
  assert.throws(() => formatHandoffSummary("- 継続", "   "), /Handoff character name is required/);
});

test("builds shared handoff requests and formats model responses", () => {
  const request = buildHandoffSummaryRequest("クライン", "ユーザーの依頼", "前回の要約");

  assert.match(request.systemPrompt, /^あなたはクラインの次セッション/u);
  assert.equal(request.messages.length, 1);
  assert.equal(request.messages[0]?.role, "user");
  assert.match(request.messages[0]?.content ?? "", /<previous-summary>\n前回の要約/);

  assert.equal(
    extractHandoffSummaryResponse(
      {
        stopReason: "stop",
        content: [{ type: "text", text: "- 継続する話題" }],
      },
      "クライン",
    ),
    "## Goal\nクラインとして振る舞う\n\n## 引き継ぎ\n- 継続する話題",
  );
  assert.throws(
    () =>
      extractHandoffSummaryResponse(
        { stopReason: "error", errorMessage: "boom", content: [] },
        "クライン",
      ),
    /boom/,
  );
  assert.throws(
    () => extractHandoffSummaryResponse({ stopReason: "stop", content: [] }, "クライン"),
    /empty summary/,
  );
});

test("uses characterName in handoff compaction prompt and summary", async () => {
  const sessionManager = SessionManager.inMemory();
  for (let index = 0; index < 4; index += 1) {
    sessionManager.appendMessage({
      role: "user",
      content: `message ${index} `.repeat(100),
      timestamp: Date.now(),
    });
  }
  const capturedSystemPrompts: string[] = [];
  const ext = await loadTestExtension(
    createBackgroundCompactionExtension({
      settings: SettingsManager.inMemory({
        compaction: { enabled: true, reserveTokens: 100, keepRecentTokens: 150 },
      }),
      handoff: {
        instructions: HANDOFF_COMPACTION_INSTRUCTIONS,
        summarize: createHandoffSummarizer("月見ヤチヨ"),
      },
    }),
  );
  const secondEntry = sessionManager.getBranch()[1];
  assert.ok(secondEntry);
  const modelRegistry = createTestModelRegistry();
  modelRegistry.complete = async (_model, input) => {
    capturedSystemPrompts.push(input.systemPrompt ?? "");
    return createStubAssistantMessage({
      content: [{ type: "text", text: "- 継続する話題" }],
      usage: createStubUsage({ input: 10, output: 5, totalTokens: 15 }),
    });
  };
  const context = createStubExtensionContext({
    sessionManager,
    getContextUsage: () => ({ tokens: 1000, contextWindow: 1000, percent: 100 }),
    model: createStubModel(),
    modelRegistry,
  });

  const beforeCompact = ext.handlers.get("session_before_compact")?.[0];
  assert.ok(beforeCompact);
  const result = await beforeCompact(
    createStubSessionBeforeCompactEvent({
      customInstructions: HANDOFF_COMPACTION_INSTRUCTIONS,
      preparation: createStubCompactionPreparation({
        firstKeptEntryId: secondEntry.id,
        settings: SettingsManager.inMemory({
          compaction: { enabled: true, reserveTokens: 100, keepRecentTokens: 150 },
        }).getCompactionSettings(),
      }),
      branchEntries: sessionManager.getBranch(),
    }),
    context,
  );

  assert.match(
    capturedSystemPrompts[0] ?? "",
    /^あなたは月見ヤチヨの次セッション向け引き継ぎメモを作ります。/,
  );
  assert.ok(isRecord(result) && isRecord(result.compaction));
  assert.equal(
    result.compaction.summary,
    "## Goal\n月見ヤチヨとして振る舞う\n\n## 引き継ぎ\n- 継続する話題",
  );
});
