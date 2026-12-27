import type { DiscordChannelLinkTarget } from "@modules/channel-access/domain/discord-channel-link";

export interface DiscordCommandChannel {
  readonly id: string;
  readonly name?: string | null;
  readonly parentId?: string | null;
  isThread(): boolean;
}

export interface DiscordCommandLocationInteraction {
  readonly channelId: string;
  readonly channel: DiscordCommandChannel | null;
  readonly client: { readonly channels: { fetch(id: string): Promise<unknown> } };
}

export interface ResolvedDiscordCommandLocation {
  readonly target: DiscordChannelLinkTarget;
  readonly pendingChannelId: string;
  readonly channelName?: string;
}

function isCommandChannel(value: unknown): value is DiscordCommandChannel {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "isThread" in value &&
    typeof value.isThread === "function"
  );
}

export async function resolveCommandChannel(
  interaction: DiscordCommandLocationInteraction,
): Promise<DiscordCommandChannel | undefined> {
  if (interaction.channel) return interaction.channel;
  const fetched = await interaction.client.channels.fetch(interaction.channelId).catch(() => null);
  return isCommandChannel(fetched) ? fetched : undefined;
}

export async function resolveCommandLocation(
  interaction: DiscordCommandLocationInteraction,
  guildId: string,
): Promise<ResolvedDiscordCommandLocation> {
  const channel = await resolveCommandChannel(interaction);
  const thread = channel?.isThread() && channel.parentId ? channel : undefined;
  return {
    target: {
      guildId,
      channelId: thread?.parentId ?? channel?.id ?? interaction.channelId,
      ...(thread ? { threadId: thread.id } : {}),
    },
    pendingChannelId: channel?.id ?? interaction.channelId,
    ...(channel?.name ? { channelName: channel.name } : {}),
  };
}
