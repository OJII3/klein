import type { SlackMessage } from "../domain/slack-message";
import type { SlackPostedMessage } from "./slack-api";

export interface SlackThreadReplier {
  reply(message: SlackMessage, text: string): Promise<SlackPostedMessage | undefined>;
}
