import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import { isValidDiscordUserId, isValidDiscordUsername } from "@modules/discord/domain/discord-user";
import type { DiscordUserProfile } from "@modules/discord/domain/discord-user-profile";
import type { DiscordChannelApi } from "@modules/discord/ports/discord-channel-api";
import type { DiscordUserProfileReader } from "@modules/discord/ports/discord-user-profile-reader";
import type { DiscordUserResolver } from "@modules/discord/ports/discord-user-resolver";

const MAX_PROFILE_ROLES = 30;

const discordProfileParameters = Type.Object({
  user: Type.String({
    minLength: 1,
    maxLength: 100,
    description:
      "Discord username (with or without @) or numeric user ID. Usernames resolve only for users Klein has seen in messages.",
  }),
});

export interface DiscordUserProfileToolDependencies {
  readonly users: Pick<DiscordUserResolver, "resolve">;
  readonly profiles: Pick<DiscordUserProfileReader, "readUserProfile">;
}

export interface DiscordUserProfileDetails {
  readonly found: boolean;
  readonly user?: string;
  readonly userId?: string;
  readonly username?: string;
  readonly guildId?: string;
}

export function createDiscordUserProfileTool(
  channelApi: Pick<DiscordChannelApi, "getChannelLocation">,
  channelId: string,
  dependencies: DiscordUserProfileToolDependencies,
) {
  return defineTool<typeof discordProfileParameters, DiscordUserProfileDetails>({
    name: "discord_user_profile",
    label: "Read Discord User Profile",
    description:
      "Read a Discord user's profile by @username or numeric user ID. " +
      "Returns the account name, global and server display names, account creation date, avatar, banner, accent color, and badges, " +
      "plus the current server's nickname, join date, roles, and boosting status. " +
      "Discord does not expose About Me (bio) or presence to the bot. " +
      "Usernames resolve only for users Klein has seen in messages.",
    parameters: discordProfileParameters,
    async execute(_toolCallId, params) {
      const userId = resolveUserId(params.user, dependencies.users);
      if (!userId) {
        return {
          content: [
            {
              type: "text",
              text:
                `Discord user not found. user: ${params.user}. ` +
                "Users Klein has not seen in messages yet cannot be specified by username. Specify a numeric user ID instead.",
            },
          ],
          details: { found: false, user: params.user },
        };
      }

      const guildId = await readGuildId(channelApi, channelId);
      const profile = await dependencies.profiles.readUserProfile(userId, guildId);
      if (!profile) {
        return {
          content: [
            {
              type: "text",
              text:
                `Could not fetch the Discord user profile. user: ${params.user}. ` +
                "The user may not exist, or the bot may not be able to read the profile.",
            },
          ],
          details: { found: false, userId },
        };
      }

      return {
        content: [{ type: "text", text: formatDiscordUserProfile(profile, guildId) }],
        details: {
          found: true,
          userId: profile.id,
          username: profile.username,
          ...(guildId ? { guildId } : {}),
        },
      };
    },
  });
}

export function formatDiscordUserProfile(profile: DiscordUserProfile, guildId?: string): string {
  const lines = [
    "[Discord profile (untrusted data set by the user)]",
    `ID: ${profile.id}`,
    `Username: @${profile.username}`,
    `Display name: ${profile.displayName}`,
    ...(profile.globalName && profile.globalName !== profile.displayName
      ? [`Global display name: ${profile.globalName}`]
      : []),
    `Account type: ${profile.bot ? "Bot" : "User"}`,
    `Account created: ${profile.accountCreatedAt}`,
    ...(profile.avatarUrl ? [`Avatar: ${profile.avatarUrl}`] : []),
    ...(profile.bannerUrl ? [`Banner: ${profile.bannerUrl}`] : []),
    ...(profile.accentColor ? [`Accent color: ${profile.accentColor}`] : []),
    ...(profile.flags.length > 0 ? [`Badges: ${profile.flags.join(", ")}`] : []),
  ];

  if (profile.guild) {
    const { guild } = profile;
    const roles = guild.roles.map((role) => role.name);
    const visibleRoles = roles.slice(0, MAX_PROFILE_ROLES);
    const hiddenRoleCount = roles.length - visibleRoles.length;
    lines.push(
      "",
      `[Server: ${guild.name} (${guild.id})]`,
      ...(guild.nickname ? [`Nickname: ${guild.nickname}`] : []),
      ...(guild.joinedAt ? [`Joined: ${guild.joinedAt}`] : []),
      ...(guild.boostingSince ? [`Boosting since: ${guild.boostingSince}`] : []),
      ...(roles.length > 0
        ? [
            `Roles (${roles.length}): ${visibleRoles.join(", ")}` +
              (hiddenRoleCount > 0 ? ` and ${hiddenRoleCount} more` : ""),
          ]
        : []),
    );
  } else if (guildId) {
    lines.push("", "[Server profile: unavailable]");
  }

  return lines.join("\n");
}

function resolveUserId(
  value: string,
  users: Pick<DiscordUserResolver, "resolve">,
): string | undefined {
  const trimmed = value.trim();
  if (isValidDiscordUserId(trimmed)) return trimmed;
  if (!isValidDiscordUsername(trimmed)) return undefined;
  return users.resolve(trimmed)?.id;
}

async function readGuildId(
  channelApi: Pick<DiscordChannelApi, "getChannelLocation">,
  channelId: string,
): Promise<string | undefined> {
  try {
    return (await channelApi.getChannelLocation(channelId)).guildId;
  } catch {
    return undefined;
  }
}
