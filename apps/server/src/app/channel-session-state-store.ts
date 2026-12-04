import { randomUUID } from "node:crypto";
import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  isConversationKey,
  serializeConversationKey,
  type ConversationKey,
} from "@shared/conversation-key";
import { DISCORD_CHANNEL_SESSION_KEY_PREFIX } from "@shared/discord-channel-session-key";
import { readJsonRecord } from "@shared/record-file";
import { isFileNotFound, isRecord } from "@shared/type-guards";

export { serializeConversationKey, type ConversationKey };

export function createConversationSessionKey(
  key: ConversationKey,
  options: {
    readonly accessScope?: string;
    readonly useAccessScope?: boolean;
    readonly rotationBucket?: string;
  } = {},
): string {
  const sessionKey = `${DISCORD_CHANNEL_SESSION_KEY_PREFIX}${key.channelId}${options.useAccessScope ? `:${options.accessScope ?? "public"}` : ""}`;
  return options.rotationBucket ? `${sessionKey}:rotation:${options.rotationBucket}` : sessionKey;
}

export interface ChannelSessionState {
  readonly conversationKey: ConversationKey;
  readonly accessScope?: string;
  /** Last known Discord channel name, persisted so the web UI can label sessions without calling Discord. */
  readonly channelName?: string;
  readonly sessionKey: string;
  readonly lastActivityAt: number | null;
  readonly lastRotationDate: string;
  readonly hasActivitySinceRotation: boolean;
  readonly handoffContext?: string;
}

export const CHANNEL_ROTATION_IDLE_MS = 60 * 60 * 1_000;

const ROTATION_TIME_ZONE = "Asia/Tokyo";
const CHANNEL_ROTATION_INTERVAL_HOURS = 4;
const rotationDateFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
  month: "2-digit",
  timeZone: ROTATION_TIME_ZONE,
  year: "numeric",
});

export function getChannelRotationBucket(timestamp: number): string {
  const parts = Object.fromEntries(
    rotationDateFormatter
      .formatToParts(new Date(timestamp))
      .map(({ type, value }) => [type, value]),
  );
  const hour = Number(parts.hour);
  const bucketHour = hour - (hour % CHANNEL_ROTATION_INTERVAL_HOURS);
  return `${parts.year}-${parts.month}-${parts.day}T${String(bucketHour).padStart(2, "0")}`;
}

export function isChannelRotationDue(state: ChannelSessionState, timestamp: number): boolean {
  return (
    state.hasActivitySinceRotation &&
    state.lastActivityAt !== null &&
    timestamp - state.lastActivityAt >= CHANNEL_ROTATION_IDLE_MS &&
    getChannelRotationBucket(timestamp) > state.lastRotationDate
  );
}

export interface ChannelSessionStateStore {
  readonly getOrCreate: (
    conversationKey: ConversationKey,
    rotationBucket: string,
  ) => Promise<ChannelSessionState>;
  readonly list: () => Promise<readonly ChannelSessionState[]>;
  readonly listChannelNames: () => Promise<ReadonlyMap<string, string>>;
  readonly save: (state: ChannelSessionState) => Promise<void>;
}

export class FileChannelSessionStateStore implements ChannelSessionStateStore {
  readonly getOrCreate: (
    conversationKey: ConversationKey,
    rotationBucket: string,
  ) => Promise<ChannelSessionState>;
  readonly list: () => Promise<readonly ChannelSessionState[]>;
  readonly listChannelNames: () => Promise<ReadonlyMap<string, string>>;
  readonly save: (state: ChannelSessionState) => Promise<void>;

  constructor(directory: string) {
    const getFilePath = (conversationKey: ConversationKey): string =>
      resolve(directory, `${encodeURIComponent(serializeConversationKey(conversationKey))}.json`);

    this.getOrCreate = async (
      conversationKey: ConversationKey,
      rotationBucket: string,
    ): Promise<ChannelSessionState> => {
      const state = await readJsonRecord(getFilePath(conversationKey), (value) =>
        parseChannelSessionState(value, conversationKey),
      );
      if (state !== undefined) return state;

      return {
        conversationKey,
        sessionKey: createConversationSessionKey(conversationKey),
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
      await mkdir(directory, { recursive: true });
      const filePath = getFilePath(state.conversationKey);
      const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
      await rename(temporaryPath, filePath);
    };
  }
}

function isChannelSessionState(value: unknown): value is ChannelSessionState {
  if (!isRecord(value)) return false;
  return (
    isConversationKey(value.conversationKey) &&
    typeof value.sessionKey === "string" &&
    value.sessionKey.length > 0 &&
    (value.accessScope === undefined || typeof value.accessScope === "string") &&
    (value.channelName === undefined || typeof value.channelName === "string") &&
    (value.lastActivityAt === null || typeof value.lastActivityAt === "number") &&
    typeof value.lastRotationDate === "string" &&
    typeof value.hasActivitySinceRotation === "boolean" &&
    (value.handoffContext === undefined || typeof value.handoffContext === "string")
  );
}

function parseChannelSessionState(
  value: unknown,
  expectedKey?: ConversationKey,
): ChannelSessionState {
  if (!isChannelSessionState(value)) throw new Error("Invalid channel session state");
  if (
    expectedKey !== undefined &&
    (value.conversationKey.kind !== expectedKey.kind ||
      value.conversationKey.channelId !== expectedKey.channelId)
  ) {
    throw new Error(`Invalid channel session state: ${serializeConversationKey(expectedKey)}`);
  }
  return value;
}
