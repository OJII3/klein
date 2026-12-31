import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";

export interface ChannelSessionStateReader {
  readonly list: () => Promise<readonly ChannelSessionState[]>;
}
