import { Type } from "typebox";

import { JsonFileStore } from "@shared/io/json-file-store";

import {
  discordChannelLinkLocationKey,
  type DiscordChannelLink,
  type DiscordChannelLinkTarget,
} from "../domain/discord-channel-link";
import type { DiscordChannelLinkStore } from "../ports/discord-channel-link-store";

const DiscordIdSchema = Type.String({ minLength: 1, pattern: "^[0-9]+$" });

const DiscordChannelLinkSchema = Type.Object(
  {
    guildId: DiscordIdSchema,
    channelId: DiscordIdSchema,
    threadId: Type.Optional(DiscordIdSchema),
    userId: DiscordIdSchema,
    linkedAt: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false },
);

const DiscordChannelLinkFileSchema = Type.Object(
  {
    links: Type.Optional(Type.Array(DiscordChannelLinkSchema)),
  },
  { additionalProperties: false },
);

export class FileDiscordChannelLinkStore implements DiscordChannelLinkStore {
  private readonly store: JsonFileStore<
    Map<string, DiscordChannelLink>,
    typeof DiscordChannelLinkFileSchema
  >;

  constructor(filePath: string) {
    this.store = new JsonFileStore<
      Map<string, DiscordChannelLink>,
      typeof DiscordChannelLinkFileSchema
    >({
      path: filePath,
      schema: DiscordChannelLinkFileSchema,
      label: "Discord channel links",
      initial: () => new Map(),
      parse: (value) => {
        return new Map(
          (value.links ?? []).map((link) => [discordChannelLinkLocationKey(link), link]),
        );
      },
      serialize: (links) => ({ links: [...links.values()] }),
      throwOnInvalid: true,
    });
  }

  async load(): Promise<void> {
    await this.store.load();
  }

  getLink(target: DiscordChannelLinkTarget): DiscordChannelLink | undefined {
    return this.store.getState().get(discordChannelLinkLocationKey(target));
  }

  listLinks(guildId: string): readonly DiscordChannelLink[] {
    return [...this.store.getState().values()].filter((link) => link.guildId === guildId);
  }

  listAllLinks(): readonly DiscordChannelLink[] {
    return [...this.store.getState().values()];
  }

  async saveLink(link: DiscordChannelLink): Promise<void> {
    await this.store.update((links) => {
      links.set(discordChannelLinkLocationKey(link), link);
    });
  }

  async removeLink(target: DiscordChannelLinkTarget): Promise<void> {
    const key = discordChannelLinkLocationKey(target);
    if (!this.store.getState().has(key)) return;
    await this.store.update((links) => {
      links.delete(key);
    });
  }
}
