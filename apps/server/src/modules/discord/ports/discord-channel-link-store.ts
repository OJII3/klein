import type { DiscordChannelLink, DiscordChannelLinkTarget } from "../domain/discord-channel-link";

export interface DiscordChannelLinkStore {
  load(): Promise<void>;
  getLink(target: DiscordChannelLinkTarget): DiscordChannelLink | undefined;
  listLinks(guildId: string): readonly DiscordChannelLink[];
  listAllLinks(): readonly DiscordChannelLink[];
  saveLink(link: DiscordChannelLink): Promise<void>;
  removeLink(target: DiscordChannelLinkTarget): Promise<void>;
}
