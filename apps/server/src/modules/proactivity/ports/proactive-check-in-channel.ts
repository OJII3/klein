export interface ProactiveCheckInChannelMessage {
  readonly author: { readonly bot: boolean };
  readonly content: string;
}

export interface ProactiveCheckInChannel {
  getOrCreateDirectMessageChannel(userId: string): Promise<string | undefined>;
  readMessages(
    request: { readonly channelId: string; readonly limit: number },
    requester?: { readonly userId: string },
  ): Promise<readonly ProactiveCheckInChannelMessage[]>;
}
