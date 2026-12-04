import type { SlackMessage } from "../domain/slack-message";

export type SlackMessageHandler = (message: SlackMessage) => Promise<void>;

export interface SlackGateway {
  start(onMessage: SlackMessageHandler): Promise<void>;
  stop(): Promise<void>;
}
