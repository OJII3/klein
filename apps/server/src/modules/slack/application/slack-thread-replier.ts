import type { Logger } from "pino";

import { slackReplyThreadTs, type SlackMessage } from "../domain/slack-message";
import type { SlackApi, SlackPostedMessage } from "../ports/slack-api";
import type { SlackThreadReplier as SlackThreadReplierPort } from "../ports/slack-thread-replier";

export class SlackThreadReplier implements SlackThreadReplierPort {
  constructor(
    private readonly api: Pick<SlackApi, "postThreadReply">,
    private readonly logger?: Logger,
  ) {}

  async reply(message: SlackMessage, text: string): Promise<SlackPostedMessage | undefined> {
    const content = text.trim();
    if (!content) return undefined;

    try {
      return await this.api.postThreadReply({
        channelId: message.channelId,
        threadTs: slackReplyThreadTs(message),
        text: content,
      });
    } catch (error) {
      this.logger?.warn(
        {
          channelId: message.channelId,
          err: error,
          event: "slack_thread_reply_failed",
          messageTs: message.id,
        },
        "Failed to send a Slack thread reply",
      );
      return undefined;
    }
  }
}
