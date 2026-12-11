import { isRecord } from "@shared/type-guards";

export interface SlackDigestItem {
  readonly channel: string;
  readonly speaker: string;
  readonly at: string;
  readonly quote: string;
  readonly read?: string;
  readonly action?: string;
}

export interface SlackDigest {
  readonly version: 1;
  readonly postedAt: string;
  readonly discordChannelId: string;
  readonly discordMessageId: string;
  readonly items: readonly SlackDigestItem[];
}

const DISCORD_ID_PATTERN = /^\d{10,25}$/u;
const MAX_ITEMS = 10;

export function parseSlackDigest(value: unknown): SlackDigest {
  if (!isRecord(value)) {
    throw new TypeError('Slack digest field "version" must be present in an object.');
  }
  if (value.version !== 1) {
    throw new TypeError('Slack digest field "version" must be 1.');
  }

  const postedAt = requireString(value, "postedAt");
  if (!Number.isFinite(Date.parse(postedAt))) {
    throw new TypeError('Slack digest field "postedAt" must be a parseable ISO timestamp.');
  }

  return {
    version: 1,
    postedAt,
    discordChannelId: requireDiscordId(value, "discordChannelId"),
    discordMessageId: requireDiscordId(value, "discordMessageId"),
    items: parseItems(value.items),
  };
}

function requireString(value: Record<string, unknown>, key: string): string {
  const entry = value[key];
  if (typeof entry !== "string") {
    throw new TypeError(`Slack digest field "${key}" must be a string.`);
  }
  return entry;
}

function requireDiscordId(value: Record<string, unknown>, key: string): string {
  const entry = requireString(value, key);
  if (!DISCORD_ID_PATTERN.test(entry)) {
    throw new TypeError(`Slack digest field "${key}" must be a Discord id.`);
  }
  return entry;
}

function parseItems(value: unknown): readonly SlackDigestItem[] {
  if (!Array.isArray(value)) {
    throw new TypeError('Slack digest field "items" must be an array.');
  }
  if (value.length > MAX_ITEMS) {
    throw new TypeError(`Slack digest field "items" must contain at most ${MAX_ITEMS} items.`);
  }
  return value.map((item, index) => parseItem(item, index));
}

function parseItem(value: unknown, index: number): SlackDigestItem {
  if (!isRecord(value)) {
    throw new TypeError(`Slack digest field "items[${index}]" must be an object.`);
  }

  const quote = requireItemString(value, index, "quote");
  if (quote.length === 0) {
    throw new TypeError(`Slack digest field "items[${index}].quote" must not be empty.`);
  }

  return {
    channel: requireItemString(value, index, "channel"),
    speaker: requireItemString(value, index, "speaker"),
    at: requireItemString(value, index, "at"),
    quote,
    ...optionalItemString(value, index, "read"),
    ...optionalItemString(value, index, "action"),
  };
}

function requireItemString(value: Record<string, unknown>, index: number, key: string): string {
  const entry = value[key];
  if (typeof entry !== "string") {
    throw new TypeError(`Slack digest field "items[${index}].${key}" must be a string.`);
  }
  return entry;
}

function optionalItemString(
  value: Record<string, unknown>,
  index: number,
  key: string,
): { readonly [key: string]: string } {
  const entry = value[key];
  if (entry === undefined) return {};
  if (typeof entry !== "string") {
    throw new TypeError(`Slack digest field "items[${index}].${key}" must be a string.`);
  }
  return { [key]: entry };
}
