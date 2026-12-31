import type { AgentDefinition } from "./agent-definition";
import type { AgentTool } from "./agent-tool";
import type {
  StandaloneAgentCreationOptions as SharedStandaloneAgentCreationOptions,
  StandaloneAgentFactory as SharedStandaloneAgentFactory,
  StandaloneAgentPromptOptions as SharedStandaloneAgentPromptOptions,
  StandaloneAgentSession,
} from "@shared/model/agent/standalone-agent";

export type StandaloneAgentPromptOptions = SharedStandaloneAgentPromptOptions;
export type StandaloneAgent = StandaloneAgentSession;
export type StandaloneAgentCreationOptions = SharedStandaloneAgentCreationOptions;

export type StandaloneAgentFactory<TTool extends AgentTool = AgentTool> =
  SharedStandaloneAgentFactory<TTool, AgentDefinition>;
