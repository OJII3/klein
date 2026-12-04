import { isSlackMessageAddressedToUser, type SlackMessage } from "../domain/slack-message";
import type { SlackMessageHandler } from "../ports/slack-gateway";

export interface SlackMessageIngestOptions {
  readonly selfUserId: string;
  readonly onMessage: SlackMessageHandler;
}

export class SlackMessageIngest {
  constructor(private readonly options: SlackMessageIngestOptions) {}

  async handle(message: SlackMessage): Promise<boolean> {
    if (!isSlackMessageAddressedToUser(message, this.options.selfUserId)) return false;
    await this.options.onMessage(message);
    return true;
  }
}
