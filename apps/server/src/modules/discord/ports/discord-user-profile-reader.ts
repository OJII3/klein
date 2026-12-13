import type { DiscordUserProfile } from "../domain/discord-user-profile";

export interface DiscordUserProfileReader {
  readUserProfile(userId: string, guildId?: string): Promise<DiscordUserProfile | undefined>;
}
