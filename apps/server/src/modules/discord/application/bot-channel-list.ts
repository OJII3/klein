import type { DiscordChannelLinkStore } from "../ports/discord-channel-link-store";

export interface BotChannel {
  readonly channelId: string;
  readonly channelName?: string;
}

export interface BotChannelListDependencies {
  readonly linkStore: Pick<DiscordChannelLinkStore, "listAllLinks">;
  readonly getSelfUserId: () => string | undefined;
  readonly getChannelLocation: (channelId: string) => Promise<{ readonly channelName?: string }>;
}

export function createBotChannelLister(
  dependencies: BotChannelListDependencies,
): () => Promise<readonly BotChannel[]> {
  return async () => {
    const selfUserId = dependencies.getSelfUserId();
    if (!selfUserId) return [];
    const seen = new Set<string>();
    const channels: BotChannel[] = [];
    for (const link of dependencies.linkStore.listAllLinks()) {
      if (link.userId !== selfUserId) continue;
      const channelId = link.threadId ?? link.channelId;
      if (seen.has(channelId)) continue;
      seen.add(channelId);
      let channelName: string | undefined;
      try {
        channelName = (await dependencies.getChannelLocation(channelId)).channelName;
      } catch {
        channelName = undefined;
      }
      channels.push({ channelId, ...(channelName ? { channelName } : {}) });
    }
    return channels;
  };
}
