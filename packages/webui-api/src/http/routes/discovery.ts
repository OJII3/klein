import { Elysia } from "elysia";

import type { DiscordNameReader } from "../../ports";
import { ChannelsResponseSchema, GuildsResponseSchema, WebUiErrorResponseMap } from "../schemas";

export interface DiscoveryRoutesDependencies {
  readonly channelNames?: DiscordNameReader;
  readonly guildNames?: DiscordNameReader;
}

export function createDiscoveryRoutes(dependencies: DiscoveryRoutesDependencies) {
  return new Elysia({ name: "klein-webui-discovery", prefix: "/api" })
    .get(
      "/channels",
      { response: { 200: ChannelsResponseSchema, ...WebUiErrorResponseMap } },
      async () => {
        if (!dependencies.channelNames) return { items: [] };
        const names = await dependencies.channelNames.read();
        return { items: [...names].map(([channelId, name]) => ({ channelId, name })) };
      },
    )
    .get(
      "/guilds",
      { response: { 200: GuildsResponseSchema, ...WebUiErrorResponseMap } },
      async () => {
        if (!dependencies.guildNames) return { items: [] };
        const names = await dependencies.guildNames.read();
        return { items: [...names].map(([guildId, name]) => ({ guildId, name })) };
      },
    );
}
