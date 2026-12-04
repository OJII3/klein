export interface SlackAuthIdentity {
  readonly userId: string;
  readonly teamId?: string;
  readonly userName?: string;
}

export interface SlackPostThreadReplyInput {
  readonly channelId: string;
  readonly threadTs: string;
  readonly text: string;
}

export interface SlackPostedMessage {
  readonly channelId: string;
  readonly ts: string;
}

export interface SlackApi {
  authTest(): Promise<SlackAuthIdentity>;
  openSocketModeConnection(): Promise<string>;
  postThreadReply(input: SlackPostThreadReplyInput): Promise<SlackPostedMessage>;
}
