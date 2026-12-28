import type { AgentEvent } from "@shared/model/agent/agent-event";
import type { AgentConversationMessage } from "./agent-runtime";
import type { AgentTurn, AgentTurnContext } from "./agent-turn";
export interface ConversationAgent {
  prompt(turn: AgentTurn): Promise<void>;
  promptEvent(event: AgentEvent, context?: AgentTurnContext): Promise<void>;
  steer(turn: AgentTurn): Promise<void>;
  abort?(): Promise<void>;
  compactForHandoff(): Promise<string> | undefined;
  isSessionBlocked?(): boolean;
  getRecentConversation?(limit?: number): readonly AgentConversationMessage[];
  dispose(): void;
}
