export interface StandaloneAgentDefinition {
  readonly systemPrompt: string;
  readonly toolNames?: readonly string[];
}

export interface StandaloneAgentPromptOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface StandaloneAgentSession {
  prompt(text: string, options?: StandaloneAgentPromptOptions): Promise<string | undefined>;
  dispose(): void;
}

export interface StandaloneAgentCreationOptions {
  readonly sessionKey: string;
}

export interface StandaloneAgentTool {
  readonly name: string;
}

export interface StandaloneAgentFactory {
  create(
    definition: StandaloneAgentDefinition,
    tools: readonly StandaloneAgentTool[],
    options: StandaloneAgentCreationOptions,
  ): Promise<StandaloneAgentSession>;
}
