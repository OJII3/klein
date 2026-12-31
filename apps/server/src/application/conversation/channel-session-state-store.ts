import { readdir } from "node:fs/promises";
import { resolve } from "node:path";

import { writeFileAtomic } from "@shared/io/atomic-file";
import { withPathLock } from "@shared/io/path-lock";
import type { DiscordConversationKey } from "@shared/model/discord/conversation-key";
import {
  DISCORD_CHANNEL_SESSION_KEY_PREFIX,
  isDiscordConversationKey,
  serializeDiscordConversationKey,
} from "@modules/discord";
import type { ChannelSessionState } from "@shared/model/conversation/channel-session-state";
import type { ChannelSessionStateStore } from "./ports/channel-session-state-store";
import { japanDateKey, japanLocalParts } from "@shared/kernel/japan-time";
import { readJsonRecord } from "@shared/io/record-file";
import { isFileNotFound, isRecord } from "@shared/kernel/type-guards";

export function createDiscordConversationSessionKey(
  key: DiscordConversationKey,
  options: {
    readonly accessScope?: string;
    readonly useAccessScope?: boolean;
    readonly rotationBucket?: string;
  } = {},
): string {
  const sessionKey = `${DISCORD_CHANNEL_SESSION_KEY_PREFIX}${key.channelId}${options.useAccessScope ? `:${options.accessScope ?? "public"}` : ""}`;
  return options.rotationBucket ? `${sessionKey}:rotation:${options.rotationBucket}` : sessionKey;
}

export const CHANNEL_ROTATION_IDLE_MS = 60 * 60 * 1_000;

const CHANNEL_ROTATION_INTERVAL_HOURS = 4;

export function getChannelRotationBucket(timestamp: number): string {
  const { hour } = japanLocalParts(timestamp);
  const bucketHour = hour - (hour % CHANNEL_ROTATION_INTERVAL_HOURS);
  return `${japanDateKey(timestamp)}T${String(bucketHour).padStart(2, "0")}`;
}

export function isChannelRotationDue(state: ChannelSessionState, timestamp: number): boolean {
  return (
    state.hasActivitySinceRotation &&
    state.lastActivityAt !== null &&
    timestamp - state.lastActivityAt >= CHANNEL_ROTATION_IDLE_MS &&
    getChannelRotationBucket(timestamp) > state.lastRotationDate
  );
}

export class FileChannelSessionStateStore implements ChannelSessionStateStore {
  readonly getOrCreate: (
    conversationKey: DiscordConversationKey,
    rotationBucket: string,
  ) => Promise<ChannelSessionState>;
  readonly list: () => Promise<readonly ChannelSessionState[]>;
  readonly listChannelNames: () => Promise<ReadonlyMap<string, string>>;
  readonly save: (state: ChannelSessionState) => Promise<void>;

  constructor(directory: string) {
    const getFilePath = (conversationKey: DiscordConversationKey): string =>
      resolve(
        directory,
        `${encodeURIComponent(serializeDiscordConversationKey(conversationKey))}.json`,
      );

    this.getOrCreate = async (
      conversationKey: DiscordConversationKey,
      rotationBucket: string,
    ): Promise<ChannelSessionState> => {
      const state = await readJsonRecord(getFilePath(conversationKey), (value) =>
        parseChannelSessionState(value, conversationKey),
      );
      if (state !== undefined) return state;

      return {
        conversationKey,
        sessionKey: createDiscordConversationSessionKey(conversationKey),
        lastActivityAt: null,
        lastRotationDate: rotationBucket,
        hasActivitySinceRotation: true,
      };
    };

    this.list = async (): Promise<readonly ChannelSessionState[]> => {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (isFileNotFound(error)) return [];
        throw error;
      }

      const paths = entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map((entry) => resolve(directory, entry.name));

      const states = await Promise.all(
        paths.map((path) => readJsonRecord(path, parseChannelSessionState)),
      );
      return states.filter((state): state is ChannelSessionState => state !== undefined);
    };

    this.listChannelNames = async (): Promise<ReadonlyMap<string, string>> => {
      const states = await this.list();
      return new Map(
        states.flatMap((state) =>
          state.channelName ? [[state.conversationKey.channelId, state.channelName] as const] : [],
        ),
      );
    };

    this.save = async (state: ChannelSessionState): Promise<void> => {
      const path = getFilePath(state.conversationKey);
      await withPathLock(path, async () => {
        await writeFileAtomic(path, `${JSON.stringify(state, null, 2)}\n`);
      });
    };
  }
}

function isChannelSessionState(value: unknown): value is ChannelSessionState {
  if (!isRecord(value)) return false;
  return (
    isDiscordConversationKey(value.conversationKey) &&
    typeof value.sessionKey === "string" &&
    value.sessionKey.length > 0 &&
    (value.accessScope === undefined || typeof value.accessScope === "string") &&
    (value.ownerFeaturesAllowed === undefined || typeof value.ownerFeaturesAllowed === "boolean") &&
    (value.channelName === undefined || typeof value.channelName === "string") &&
    (value.lastActivityAt === null || typeof value.lastActivityAt === "number") &&
    typeof value.lastRotationDate === "string" &&
    typeof value.hasActivitySinceRotation === "boolean" &&
    (value.handoffContext === undefined || typeof value.handoffContext === "string")
  );
}

function parseChannelSessionState(
  value: unknown,
  expectedKey?: DiscordConversationKey,
): ChannelSessionState {
  if (!isChannelSessionState(value)) throw new Error("Invalid channel session state");
  if (
    expectedKey !== undefined &&
    (value.conversationKey.kind !== expectedKey.kind ||
      value.conversationKey.channelId !== expectedKey.channelId)
  ) {
    throw new Error(
      `Invalid channel session state: ${serializeDiscordConversationKey(expectedKey)}`,
    );
  }
  return value;
}
