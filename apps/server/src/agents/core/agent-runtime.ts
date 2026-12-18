import type { AgentTurn } from "./agent-turn";

export interface AgentImage {
  readonly data: string;
  readonly mimeType: string;
}

export interface AgentPrompt {
  readonly traceId?: string;
  readonly text: string;
  readonly images: readonly AgentImage[];
  readonly focus?: string;
  readonly eventId?: string;
}

export type AgentTurnProgress = "none" | "started" | "uncertain" | "completed";

export interface AgentConversationMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface AgentRuntime {
  prompt(turn: AgentTurn): Promise<string | undefined>;
  steer?(turn: AgentTurn): Promise<void>;
  abort?(): Promise<void>;
  compactForHandoff?(): Promise<string>;
  isSessionBlocked?(): boolean;
  getTurnProgress?(eventId: string): AgentTurnProgress;
  /** Why: Leaves a model-visible note that the turn was interrupted after partial output. */
  markInterrupted?(eventId: string): Promise<void>;
  getRecentConversation?(limit?: number): readonly AgentConversationMessage[];
  dispose(): void;
}
