import { uuidv7 } from "@earendil-works/pi-ai";
import { convertToLlm, serializeConversation } from "@earendil-works/pi-coding-agent";
import type { BackgroundCompactionSummarizer } from "@klein/pi-background-compaction";

function requireHandoffCharacterName(characterName: string): string {
  const trimmed = characterName.trim();
  if (!trimmed) {
    throw new Error("Handoff character name is required");
  }
  return trimmed;
}

export function buildHandoffSummarySystemPrompt(characterName: string): string {
  const resolvedName = requireHandoffCharacterName(characterName);
  return `あなたは${resolvedName}の次セッション向け引き継ぎメモを作ります。
日本語で、ユーザーが次に話しかけられた時に必要な情報だけを短く残してください。
ユーザーの好み・継続中の話題・未解決の依頼や質問だけを最大10項目でまとめてください。
会話本文、引用、assistantの返信・説明・検索結果・送信文は引き継がないでください。
assistantが過去に述べた内容を、ユーザーが確認した事実や決定として扱わないでください。
Goalの文は呼び出し側で固定するため、出力には箇条書きだけを含めてください。
固有名詞、コード、識別子以外に日本語以外の言語を使わないでください。`;
}

export const HANDOFF_SUMMARY_MAX_TOKENS = 10_000;

export const HANDOFF_COMPACTION_INSTRUCTIONS =
  "Create the concise Japanese handoff summary requested by Klein's handoff extension.";

export const HANDOFF_SUMMARY_MAX_ITEMS = 10;

const HANDOFF_SUMMARY_MAX_CHARS = 800;

export function buildHandoffSummaryPrompt(source: string, previousSummary?: string): string {
  return [
    "ユーザー発言と前回の要約を参考に、継続に必要な項目だけを箇条書きでまとめてください。",
    "各項目は短くし、全体を日本語で800字以内にしてください。引用や会話の再現は不要です。",
    previousSummary ? `<previous-summary>\n${previousSummary}\n</previous-summary>` : undefined,
    `<user-messages>\n${source || "（ユーザー発言なし）"}\n</user-messages>`,
  ]
    .filter((part): part is string => part !== undefined)
    .join("\n\n");
}

export interface HandoffSummaryRequest {
  readonly systemPrompt: string;
  readonly messages: {
    readonly role: "user";
    readonly content: string;
    readonly timestamp: number;
  }[];
}

export function buildHandoffSummaryRequest(
  characterName: string,
  source: string,
  previousSummary?: string,
): HandoffSummaryRequest {
  return {
    systemPrompt: buildHandoffSummarySystemPrompt(characterName),
    messages: [
      {
        role: "user",
        content: buildHandoffSummaryPrompt(source, previousSummary),
        timestamp: Date.now(),
      },
    ],
  };
}

export interface HandoffSummaryCompletionResponse {
  readonly stopReason: string;
  readonly errorMessage?: string;
  readonly content: readonly unknown[];
}

export function extractHandoffSummaryResponse(
  response: HandoffSummaryCompletionResponse,
  characterName: string,
): string {
  if (response.stopReason !== "stop") {
    throw new Error(
      `${response.errorMessage ?? "Handoff summarization did not complete"} ` +
        `(stop reason: ${response.stopReason})`,
    );
  }

  const summaryBody = extractTextContent(response.content);
  if (!summaryBody) throw new Error("Handoff summarization returned an empty summary");

  return formatHandoffSummary(summaryBody, characterName);
}

export function createHandoffSummarizer(characterName: string): BackgroundCompactionSummarizer {
  return async (preparation, context, signal) => {
    const model = context.model;
    if (!model) throw new Error("Cannot summarize handoff without a configured model");

    const userMessages = context.sessionManager
      .buildSessionProjection()
      .messages.filter((message) => "role" in message && message.role === "user");
    const userMessagesText = serializeConversation(convertToLlm(userMessages));
    const response = await context.modelRegistry.complete(
      model,
      buildHandoffSummaryRequest(characterName, userMessagesText, preparation.previousSummary),
      {
        maxTokens: HANDOFF_SUMMARY_MAX_TOKENS,
        signal,
        cacheRetention: "none",
        sessionId: uuidv7(),
      },
    );
    if (signal.aborted) return undefined;

    return {
      summary: extractHandoffSummaryResponse(response, characterName),
      firstKeptEntryId: preparation.firstKeptEntryId,
      tokensBefore: preparation.tokensBefore,
      usage: response.usage,
    };
  };
}

export function extractTextContent(content: readonly unknown[]): string {
  return content
    .map((block) => {
      if (
        typeof block !== "object" ||
        block === null ||
        !("type" in block) ||
        block.type !== "text" ||
        !("text" in block)
      ) {
        return "";
      }
      return String(block.text);
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

export function extractHandoffSource(
  entries: readonly { readonly kind: string; readonly model?: readonly unknown[] }[],
): { source: string; previousSummary?: string } {
  const userMessages: string[] = [];
  let previousSummary: string | undefined;

  for (const entry of entries) {
    for (const message of entry.model ?? []) {
      if (typeof message !== "object" || message === null || !("role" in message)) continue;
      if (message.role !== "user" || !("content" in message)) continue;
      const content = message.content;
      const text =
        typeof content === "string"
          ? content.trim()
          : Array.isArray(content)
            ? extractTextContent(content)
            : "";
      if (!text) continue;

      if (entry.kind === "pi.compaction") previousSummary = text;
      else userMessages.push(text);
    }
  }

  return {
    source: userMessages.join("\n\n"),
    ...(previousSummary ? { previousSummary } : {}),
  };
}

export function formatHandoffSummary(summary: string, characterName: string): string {
  const resolvedName = requireHandoffCharacterName(characterName);
  let summaryChars = 0;
  const bullets = summary
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[-*•]\s*/.test(line))
    .slice(0, HANDOFF_SUMMARY_MAX_ITEMS)
    .map((line) => {
      const text = line.replace(/^[-*•]\s*/, "");
      const separatorLength = summaryChars > 0 ? 1 : 2;
      const remaining = HANDOFF_SUMMARY_MAX_CHARS - summaryChars - separatorLength - 2;
      if (remaining <= 0) return "";
      const bullet = `- ${text.slice(0, remaining)}`;
      summaryChars += (summaryChars > 0 ? 1 : 0) + bullet.length;
      return bullet;
    })
    .filter(Boolean);

  return [
    "## Goal",
    `${resolvedName}として振る舞う`,
    "",
    "## 引き継ぎ",
    ...(bullets.length > 0 ? bullets : ["- 継続事項なし"]),
  ].join("\n");
}
