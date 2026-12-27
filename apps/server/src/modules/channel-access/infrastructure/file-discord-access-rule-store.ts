import { Type } from "typebox";

import { JsonFileStore } from "@shared/io/json-file-store";

import type {
  DiscordAccessRuleLevel,
  DiscordChannelAccessRule,
  DiscordGuildAccessRule,
} from "../domain/discord-access-policy";
import type {
  DiscordAccessRuleStore,
  DiscordAccessRuleTarget,
} from "../ports/discord-access-rule-store";

const DiscordIdSchema = Type.String({ minLength: 1, pattern: "^[0-9]+$" });
const DiscordAccessRuleSchema = Type.Union([Type.Literal("allow"), Type.Literal("deny")]);

const DiscordThreadAccessSchema = Type.Object(
  {
    access: Type.Optional(DiscordAccessRuleSchema),
  },
  { additionalProperties: false },
);

const DiscordChannelAccessSchema = Type.Object(
  {
    access: Type.Optional(DiscordAccessRuleSchema),
    threads: Type.Optional(
      Type.Record(DiscordIdSchema, DiscordThreadAccessSchema, { additionalProperties: false }),
    ),
  },
  { additionalProperties: false },
);

const DiscordGuildAccessSchema = Type.Object(
  {
    access: Type.Optional(DiscordAccessRuleSchema),
    channels: Type.Optional(
      Type.Record(DiscordIdSchema, DiscordChannelAccessSchema, { additionalProperties: false }),
    ),
  },
  { additionalProperties: false },
);

const DiscordAccessFileSchema = Type.Object(
  {
    guilds: Type.Optional(
      Type.Record(DiscordIdSchema, DiscordGuildAccessSchema, { additionalProperties: false }),
    ),
  },
  { additionalProperties: false },
);

type DiscordAccessState = Readonly<Record<string, DiscordGuildAccessRule>>;

export class FileDiscordAccessRuleStore implements DiscordAccessRuleStore {
  private readonly store: JsonFileStore<DiscordAccessState, typeof DiscordAccessFileSchema>;

  constructor(filePath: string) {
    this.store = new JsonFileStore<DiscordAccessState, typeof DiscordAccessFileSchema>({
      path: filePath,
      schema: DiscordAccessFileSchema,
      label: "Discord access rules",
      initial: () => ({}),
      parse: (value) => value.guilds ?? {},
      serialize: (guilds) => ({ guilds }),
      throwOnInvalid: true,
    });
  }

  async load(): Promise<void> {
    await this.store.load();
  }

  getGuildRule(guildId: string): DiscordGuildAccessRule | undefined {
    return this.store.getState()[guildId];
  }

  async setAccess(target: DiscordAccessRuleTarget, access: DiscordAccessRuleLevel): Promise<void> {
    /**
     * Why: the mutator runs again against the latest state after a retry, so it
     * must compute the next rules from its argument instead of a stale snapshot.
     */
    await this.store.update((guilds) => {
      const guild = guilds[target.guildId] ?? {};
      const channel = guild.channels?.[target.channelId] ?? {};
      const nextChannel: DiscordChannelAccessRule = target.threadId
        ? {
            ...channel,
            threads: {
              ...channel.threads,
              [target.threadId]: { ...channel.threads?.[target.threadId], access },
            },
          }
        : { ...channel, access };
      return {
        ...guilds,
        [target.guildId]: {
          ...guild,
          channels: { ...guild.channels, [target.channelId]: nextChannel },
        },
      };
    });
  }

  async clearAccess(target: DiscordAccessRuleTarget): Promise<void> {
    await this.store.update((guilds) => {
      const guild = guilds[target.guildId];
      const channel = guild?.channels?.[target.channelId];
      if (!guild || !channel) return guilds;

      let nextChannel: DiscordChannelAccessRule | undefined;
      if (target.threadId) {
        if (!channel.threads || !(target.threadId in channel.threads)) return guilds;
        const { [target.threadId]: _removedThread, ...remainingThreads } = channel.threads;
        const hasThreads = Object.keys(remainingThreads).length > 0;
        if (channel.access !== undefined || hasThreads) {
          nextChannel = {
            ...(channel.access !== undefined ? { access: channel.access } : {}),
            ...(hasThreads ? { threads: remainingThreads } : {}),
          };
        }
      } else {
        if (channel.access === undefined) return guilds;
        const hasThreads = channel.threads !== undefined && Object.keys(channel.threads).length > 0;
        if (hasThreads) {
          nextChannel = { threads: channel.threads };
        }
      }

      const existingChannels = guild.channels ?? {};
      const nextChannels = nextChannel
        ? { ...existingChannels, [target.channelId]: nextChannel }
        : omitRecordKey(existingChannels, target.channelId);
      const hasChannels = Object.keys(nextChannels).length > 0;

      return guild.access !== undefined || hasChannels
        ? {
            ...guilds,
            [target.guildId]: {
              ...(guild.access !== undefined ? { access: guild.access } : {}),
              ...(hasChannels ? { channels: nextChannels } : {}),
            },
          }
        : omitRecordKey(guilds, target.guildId);
    });
  }
}

function omitRecordKey<T>(
  record: Readonly<Record<string, T>>,
  keyToRemove: string,
): Readonly<Record<string, T>> {
  const { [keyToRemove]: _removed, ...rest } = record;
  return rest;
}
