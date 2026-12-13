import type { AgentEvent } from "@shared/contracts/agent-event";

export const TURN_MARKER_CUSTOM_TYPE = "klein-turn";

export interface AgentContextBlock {
  readonly name: string;
  readonly content: string;
}

/**
 * Why: Reference material for one turn, kept separate from the event so the event stays a faithful
 * record of what happened. The runtime decides how to present it to the model.
 */
export interface AgentTurnContext {
  readonly userMemory?: string;
  readonly blocks?: readonly AgentContextBlock[];
  readonly requesterId?: string;
}

export interface AgentTurn {
  readonly event: AgentEvent;
  readonly context: AgentTurnContext;
}
