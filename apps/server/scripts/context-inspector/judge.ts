import { resolve } from "node:path";

import {
  createPiModelRuntime,
  ensureConfiguredModels,
  resolveConfiguredModel,
} from "@runtime/pi/pi-agent-runtime";

import type {
  ContextJudgeFeedbackContext,
  RunContextJudgeOptions,
} from "./context-inspector-types";

export function buildContextJudgePrompt(
  reportMarkdown: string,
  feedbackContext?: ContextJudgeFeedbackContext,
): {
  readonly systemPrompt: string;
  readonly userPrompt: string;
} {
  const systemPrompt = [
    "You are an expert LLM context engineer investigating why a Discord communication agent behaved as it did.",
    "Analyze strictly what is visible in the raw context report: system prompt, tool definitions, turn context, tool calls/results, and message history.",
    "Respond in Japanese using valid JSON matching the requested schema.",
  ].join("\n");

  const feedbackLines: string[] = [];
  if (feedbackContext?.caseId || feedbackContext?.reaction || feedbackContext?.recordedResponse) {
    feedbackLines.push("", "記録されたネガティブフィードバック情報:");
    if (feedbackContext.caseId) feedbackLines.push(`- Case ID: ${feedbackContext.caseId}`);
    if (feedbackContext.reaction) {
      feedbackLines.push(
        `- Reaction: ${feedbackContext.reaction.emoji} by ${feedbackContext.reaction.userId} (isOwner=${feedbackContext.reaction.isOwner}, occurredAt=${feedbackContext.reaction.occurredAt})`,
      );
    }
    if (feedbackContext.recordedResponse) {
      feedbackLines.push(
        `- Recorded Discord Response: ${JSON.stringify(feedbackContext.recordedResponse.content)}`,
      );
      if (feedbackContext.recordedResponse.assistantTextBeforeCall) {
        feedbackLines.push(
          `- Assistant Text Before Call: ${JSON.stringify(feedbackContext.recordedResponse.assistantTextBeforeCall)}`,
        );
      }
    }
    feedbackLines.push(
      "このコンテキスト状態でなぜ上記の応答が出力され、不適切・不十分と評価されたかを、具体的な根拠を挙げて分析してください。",
    );
  }
  if (
    feedbackContext?.replayedSentMessages !== undefined ||
    feedbackContext?.replayedFinalAssistantText !== undefined
  ) {
    feedbackLines.push("", "実API再現での出力:");
    feedbackLines.push(
      `- Replayed discord_send: ${JSON.stringify(feedbackContext.replayedSentMessages ?? [])}`,
    );
    if (feedbackContext.replayedFinalAssistantText) {
      feedbackLines.push(
        `- Replayed Final Assistant Text: ${JSON.stringify(feedbackContext.replayedFinalAssistantText)}`,
      );
    }
    feedbackLines.push("元の応答と比較して再現結果がどう変化したかも評価してください。");
  }

  const userPrompt = [
    "以下の生コンテキスト調査レポートを読み解き、モデルに何がどう伝わってその振る舞いに至ったか、またコンテキスト設計・プロンプト・ツール・キャッシュ効率上の課題がないかを評価してください。",
    "",
    "評価観点:",
    "1. root_cause_and_context_flow: どの記憶・ルール・過去履歴・ツール結果・システム指示が問題の判断を誘発したか。",
    "2. instruction_and_tool_clarity: SOUL.md・スキル・ツール説明・チャンネルルールの間で矛盾・曖昧さ・過剰さがないか。",
    "3. boundary_and_target_clarity: 複数ユーザー発言・過去要約・外部データの境界や宛先認識が明確か。",
    "4. token_and_cache_efficiency: トークン配分やPrefix Cacheの観点から無駄やキャッシュ破壊がないか。",
    ...feedbackLines,
    "",
    "出力JSONスキーマ:",
    "{",
    '  "summary": "全体の要約と原因の仮説",',
    '  "scores": { "root_cause_clarity": 1-5, "instruction_consistency": 1-5, "tool_clarity_and_budget": 1-5, "boundary_and_target_clarity": 1-5, "token_and_cache_efficiency": 1-5 },',
    '  "findings": [{ "severity": "high|medium|low", "area": "...", "evidence": "...", "recommendation": "..." }]',
    "}",
    "",
    "--- REPORT ---",
    reportMarkdown,
  ].join("\n");

  return { systemPrompt, userPrompt };
}

export async function runContextJudge(options: RunContextJudgeOptions): Promise<string> {
  const runtime =
    options.modelRuntime ??
    (await createPiModelRuntime(resolve(options.runtimeAgentDir ?? ".runtime/pi")));
  await ensureConfiguredModels(runtime, [{ provider: options.provider, model: options.model }]);
  const model = resolveConfiguredModel(options.provider, options.model, runtime);
  const prompt = buildContextJudgePrompt(options.reportMarkdown, options.feedbackContext);

  const response = await runtime.completeSimple(
    model,
    {
      systemPrompt: prompt.systemPrompt,
      messages: [
        {
          role: "user",
          content: prompt.userPrompt,
          timestamp: Date.now(),
        },
      ],
    },
    {
      cacheRetention: "none",
      maxTokens: 2048,
    },
  );

  return response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}
