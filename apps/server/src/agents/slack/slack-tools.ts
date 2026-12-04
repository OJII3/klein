import type { ToolDefinition } from "@earendil-works/pi-coding-agent";

import type { SlackThreadReplier } from "@modules/slack/application/slack-thread-replier";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { createSlackSendTool } from "./tools/slack-send";

export interface SlackAgentToolsOptions {
  readonly replier: Pick<SlackThreadReplier, "reply">;
  readonly getMessage: () => SlackMessage;
  readonly onMessageSent?: () => void;
}

export function createSlackAgentTools(options: SlackAgentToolsOptions): readonly ToolDefinition[] {
  return [createSlackSendTool(options.replier, options.getMessage, options.onMessageSent)];
}
