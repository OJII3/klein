import { Type } from "typebox";

import type { SlackThreadReplier } from "@modules/slack/application/slack-thread-replier";
import type { SlackMessage } from "@modules/slack/domain/slack-message";
import { defineSurfaceTool } from "../../core/surface-tool";

export function createSlackSendTool(
  replier: Pick<SlackThreadReplier, "reply">,
  getMessage: () => SlackMessage,
  onMessageSent?: () => void,
) {
  return defineSurfaceTool(
    {
      name: "slack_send",
      label: "Send Slack Message",
      exposure: "direct",
      description:
        "Send a visible reply in the current Slack thread. Use this for every reply; message text outside tool calls is not shown.",
      parameters: Type.Object({
        content: Type.String({ minLength: 1 }),
      }),
      async execute(_toolCallId, params) {
        const content = params.content.trim();
        if (!content) throw new Error("slack_send requires non-empty content");

        const message = getMessage();
        const sent = await replier.reply(message, content);
        if (!sent) {
          throw new Error("Slack did not accept the reply. Retry with slack_send.");
        }
        onMessageSent?.();

        return {
          content: [
            {
              type: "text" as const,
              text: `The message was sent to Slack.\nSent content:\n${content}`,
            },
          ],
          details: { channelId: sent.channelId, messageTs: sent.ts },
        };
      },
    },
    { primary: true, outcome: "Sent a message to Slack." },
  );
}
