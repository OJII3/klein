import type { Logger } from "pino";

import { isValidDiscordUserId } from "@modules/discord/domain/discord-user";
import type { DiscordUserProfile } from "@modules/discord/domain/discord-user-profile";
import type { DiscordUserProfileReader } from "@modules/discord/ports/discord-user-profile-reader";
import type { DiscordServiceClient } from "./discord-js-client-types";
import {
  toDiscordUserProfile,
  type DiscordServiceProfileGuild,
  type DiscordServiceProfileGuildMember,
  type DiscordServiceProfileUser,
} from "./discord-js-user-profile";

export class DiscordJsUserProfileReader implements DiscordUserProfileReader {
  private readonly client: Pick<DiscordServiceClient, "users" | "guilds">;
  private readonly logger?: Logger;

  constructor(options: {
    readonly client: Pick<DiscordServiceClient, "users" | "guilds">;
    readonly logger?: Logger;
  }) {
    this.client = options.client;
    this.logger = options.logger;
  }

  async readUserProfile(userId: string, guildId?: string): Promise<DiscordUserProfile | undefined> {
    if (!isValidDiscordUserId(userId)) return undefined;

    let user: DiscordServiceProfileUser;
    try {
      user = await this.client.users.fetch(userId, { force: true });
    } catch (error) {
      this.logger?.warn(
        { err: error, event: "discord_user_profile_fetch_failed", userId },
        "Failed to fetch Discord user profile",
      );
      return undefined;
    }

    const membership = guildId ? await this.fetchGuildMembership(userId, guildId) : undefined;
    return toDiscordUserProfile({ user, ...membership });
  }

  private async fetchGuildMembership(
    userId: string,
    guildId: string,
  ): Promise<
    | {
        readonly guild: DiscordServiceProfileGuild;
        readonly member: DiscordServiceProfileGuildMember;
      }
    | undefined
  > {
    try {
      const guild = await this.client.guilds.fetch(guildId);
      const member = await guild.members.fetch(userId);
      return { guild, member };
    } catch (error) {
      this.logger?.warn(
        {
          err: error,
          event: "discord_guild_member_profile_fetch_failed",
          guildId,
          userId,
        },
        "Failed to fetch Discord guild member profile",
      );
      return undefined;
    }
  }
}
