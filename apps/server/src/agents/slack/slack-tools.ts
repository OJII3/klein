import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { SlackThreadReplier } from "@modules/slack/ports/slack-thread-replier";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { createSlackSendTool } from "./tools/slack-send";

export interface SlackAgentToolsOptions {
  readonly replier: SlackThreadReplier;
  readonly getMessage: () => SlackMessage;
  readonly onMessageSent?: () => void;
}

export function createSlackAgentTools(options: SlackAgentToolsOptions): readonly ToolDefinition[] {
  return [createSlackSendTool(options.replier, options.getMessage, options.onMessageSent)];
}
