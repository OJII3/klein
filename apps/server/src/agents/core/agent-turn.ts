import type { AgentEvent } from "@shared/model/agent/agent-event";

export { TURN_MARKER_CUSTOM_TYPE } from "@shared/model/session/session-custom-types";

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
