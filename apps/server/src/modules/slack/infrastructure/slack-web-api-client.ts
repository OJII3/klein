import { WebClient } from "@slack/web-api";

import type {
  SlackApi,
  SlackAuthIdentity,
  SlackPostThreadReplyInput,
  SlackPostedMessage,
} from "../ports/slack-api";

export class SlackWebApiClient implements SlackApi {
  private readonly userClient: WebClient;
  private readonly appClient: WebClient;

  constructor(userToken: string, appToken: string) {
    this.userClient = new WebClient(userToken);
    this.appClient = new WebClient(appToken);
  }

  async authTest(): Promise<SlackAuthIdentity> {
    const response = await this.userClient.auth.test();
    if (!response.ok || !response.user_id) {
      throw new Error("Slack auth.test did not return a user id");
    }
    return {
      userId: response.user_id,
      ...(response.team_id ? { teamId: response.team_id } : {}),
      ...(response.user ? { userName: response.user } : {}),
    };
  }

  async openSocketModeConnection(): Promise<string> {
    const response = await this.appClient.apps.connections.open();
    if (!response.ok || !response.url) {
      throw new Error("Slack apps.connections.open did not return a WebSocket URL");
    }
    return response.url;
  }

  async postThreadReply(input: SlackPostThreadReplyInput): Promise<SlackPostedMessage> {
    const postMessage = this.userClient.chat.postMessage.bind(this.userClient.chat);
    const response = await postMessage({
      channel: input.channelId,
      text: input.text,
      thread_ts: input.threadTs,
      unfurl_links: false,
      unfurl_media: false,
    });
    if (!response.ok || !response.ts) {
      throw new Error("Slack chat.postMessage did not return a message timestamp");
    }
    return {
      channelId: response.channel ?? input.channelId,
      ts: response.ts,
    };
  }
}
