import assert from "node:assert/strict";
import test from "node:test";

import {
  buildHandoffSummaryRequest,
  buildHandoffSummarySystemPrompt,
  extractHandoffSource,
  extractHandoffSummaryResponse,
  formatHandoffSummary,
} from "./handoff-summary";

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
