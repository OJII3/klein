import type { Api, Model } from "@earendil-works/pi-ai";
import type { CreateAgentSessionOptions, ExtensionFactory } from "@earendil-works/pi-coding-agent";

type ThinkingLevel = NonNullable<CreateAgentSessionOptions["thinkingLevel"]>;

export interface CodingAgentSessionOptions {
  readonly cwd: string;
  readonly model: Model<Api>;
  readonly sessionId: string;
  readonly systemPrompt?: string;
  readonly appendSystemPrompt?: string;
  readonly thinkingLevel?: ThinkingLevel;
  readonly toolNames: readonly string[];
  readonly tools: readonly [];
  readonly extensions?: readonly ExtensionFactory[];
  readonly sessionDir?: string;
  readonly sessionFile?: string;
  readonly projectContext?: boolean;
  readonly sessionName?: string;
  readonly skillPaths?: readonly string[];
  readonly excludedSkillNames?: ReadonlySet<string>;
}

export interface CodingAgentSessionPromptOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface CodingAgentSession {
  readonly sessionFile?: string;
  prompt(text: string, options?: CodingAgentSessionPromptOptions): Promise<string | undefined>;
  dispose(): void;
}

export interface CodingAgentSessionRunner {
  createSession(options: CodingAgentSessionOptions): Promise<CodingAgentSession>;
}
