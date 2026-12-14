export interface ChannelNameSource {
  listChannelNames(): Promise<ReadonlyMap<string, string>>;
}
