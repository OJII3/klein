import type { ImageContent, Message, SystemMessage, Tool } from "@earendil-works/pi-ai";
import type {
  ContextWithSystemEvent,
  CreateAgentSessionOptions,
  FileEntry,
  ModelRuntime,
} from "@earendil-works/pi-coding-agent";

import type { EvalFeedbackCase } from "@runtime/pi/session-eval-store";

export type AgentMessage = ContextWithSystemEvent["messages"][number];

export type SessionReplayMode = "turn-start" | "pre-message";

export interface CapturedAgentMessageEntry {
  readonly index: number;
  readonly role: string;
  readonly customType?: string;
  readonly toolName?: string;
  readonly isError?: boolean;
  readonly text: string;
  readonly imageCount: number;
}

export interface CapturedLlmRequest {
  readonly index: number;
  readonly label?: string;
  readonly model: {
    readonly provider: string;
    readonly id: string;
    readonly api: string;
  };
  readonly systemPrompt: string;
  readonly systemMessages: readonly SystemMessage[];
  readonly tools: readonly Tool[];
  readonly contextWithSystem: readonly CapturedAgentMessageEntry[];
  readonly transcriptMessages: readonly Message[];
  readonly providerPayload: unknown;
}

export interface AnalyzedSystemSection {
  readonly name: string;
  readonly chars: number;
  readonly tokens: number;
}

export interface AnalyzedToolSummary {
  readonly name: string;
  readonly description: string;
  readonly descriptionChars: number;
  readonly schemaChars: number;
  readonly totalChars: number;
  readonly estimatedTokens: number;
}

export interface AnalyzedMessageSummary {
  readonly index: number;
  readonly role: string;
  readonly kind: string;
  readonly customType?: string;
  readonly chars: number;
  readonly estimatedTokens: number;
  readonly imageCount: number;
  readonly preview: string;
}

export interface ProviderPayloadView {
  readonly api: string;
  readonly systemInstructionChars: number;
  readonly toolCount: number;
  readonly toolNames: readonly string[];
  readonly messageCount: number;
  readonly messageRoles: readonly string[];
}

export interface ContextTokenAnalysis {
  readonly requestIndex: number;
  readonly label?: string;
  readonly model: CapturedLlmRequest["model"];
  readonly systemPromptChars: number;
  readonly systemPromptTokens: number;
  readonly systemSections: readonly AnalyzedSystemSection[];
  readonly tools: readonly AnalyzedToolSummary[];
  readonly toolsTotalChars: number;
  readonly toolsTotalTokens: number;
  readonly messages: readonly AnalyzedMessageSummary[];
  readonly messagesTotalChars: number;
  readonly messagesTotalTokens: number;
  readonly totalChars: number;
  readonly totalEstimatedTokens: number;
  readonly providerView?: ProviderPayloadView;
}

export interface PrefixStabilityReport {
  readonly previousIndex: number;
  readonly currentIndex: number;
  readonly transcript: {
    readonly sharedPrefixChars: number;
    readonly previousTotalChars: number;
    readonly currentTotalChars: number;
    readonly ratio: number;
    readonly firstDiffIndex?: number;
    readonly firstDiffLabel?: string;
  };
  readonly providerPayload?: {
    readonly sharedPrefixChars: number;
    readonly previousTotalChars: number;
    readonly currentTotalChars: number;
    readonly ratio: number;
    readonly firstDiffPath?: string;
  };
}

export interface ContextJudgeFeedbackContext {
  readonly caseId?: string;
  readonly reaction?: EvalFeedbackCase["reaction"];
  readonly recordedResponse?: Pick<
    EvalFeedbackCase["recordedResponse"],
    "content" | "assistantTextBeforeCall"
  >;
  readonly replayedSentMessages?: readonly string[];
  readonly replayedFinalAssistantText?: string;
}

export interface RunContextJudgeOptions {
  readonly reportMarkdown: string;
  readonly feedbackContext?: ContextJudgeFeedbackContext;
  readonly provider: string;
  readonly model: string;
  readonly runtimeAgentDir?: string;
  readonly modelRuntime?: ModelRuntime;
}

export interface RecordedTurnStep {
  readonly entryId?: string;
  readonly timestamp?: string;
  readonly role: string;
  readonly customType?: string;
  readonly toolName?: string;
  readonly isError?: boolean;
  readonly thinking?: string;
  readonly text: string;
  readonly toolCalls?: readonly {
    readonly id: string;
    readonly name: string;
    readonly arguments: unknown;
  }[];
  readonly imageCount: number;
}

export interface RecordedTurnTrace {
  readonly turnIndex?: number;
  readonly turnStartEntryId?: string;
  readonly turnContextText?: string;
  readonly userText?: string;
  readonly steps: readonly RecordedTurnStep[];
  readonly recordedResponseContent?: string;
  readonly assistantTextBeforeCall?: string;
}

export interface ExtractedSessionTurn {
  readonly turnIndex: number;
  readonly userEntryId: string;
  readonly timestamp: string;
  readonly userText: string;
  readonly images: readonly ImageContent[];
  readonly turnContextEntryId?: string;
  readonly hasTurnContext: boolean;
  readonly firstAssistantEntryId?: string;
  readonly discordSendAssistantEntryId?: string;
  readonly assistantEntryId?: string;
  readonly assistantText?: string;
  readonly discordSendContents: readonly string[];
}

export interface InspectSessionOptions {
  readonly entries: readonly FileEntry[];
  readonly profile?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly thinkingLevel?: NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;
  readonly ownerFeaturesAllowed?: boolean;
  readonly ownerUserId?: string;
  readonly skillsDirectories?: readonly string[];
  readonly systemPromptFile?: string;
  readonly systemPromptOverride?: string;
  readonly sessionKey?: string;
  readonly mode?: SessionReplayMode;
  readonly turnIndex?: number;
  readonly allTurns?: boolean;
  readonly maxTurns?: number;
  readonly preSliced?: boolean;
  readonly runtimeAgentDir?: string;
  readonly captureProviderPayload?: boolean;
  readonly label?: string;
  readonly traceSourceEntries?: readonly FileEntry[];
  readonly targetAssistantEntryId?: string;
  readonly recordedResponseContent?: string;
  readonly assistantTextBeforeCall?: string;
}

export interface InspectSessionResult {
  readonly sessionId: string;
  readonly mode: SessionReplayMode;
  readonly turns: readonly ExtractedSessionTurn[];
  readonly trace?: RecordedTurnTrace;
  readonly requests: readonly CapturedLlmRequest[];
}

export interface ReplaySessionOptions extends InspectSessionOptions {
  readonly modelRuntime?: ModelRuntime;
}

export interface ReplaySessionResult {
  readonly sessionId: string;
  readonly mode: SessionReplayMode;
  readonly turns: readonly ExtractedSessionTurn[];
  readonly trace?: RecordedTurnTrace;
  readonly sentMessages: readonly string[];
  readonly finalAssistantText?: string;
  readonly replaySteps: readonly RecordedTurnStep[];
  readonly requests: readonly CapturedLlmRequest[];
}
