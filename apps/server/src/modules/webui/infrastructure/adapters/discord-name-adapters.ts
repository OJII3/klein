import type { DiscordNameReader } from "@klein/webui-api";

import type { ChannelNameSource } from "../../ports/channel-name-source";
import type { GuildNameSource } from "../../ports/guild-name-source";

export function createChannelNameReader(source: ChannelNameSource): DiscordNameReader {
  return { read: () => source.listChannelNames() };
}

export function createGuildNameReader(source: GuildNameSource): DiscordNameReader {
  return { read: async () => source.listGuildNames() };
}
