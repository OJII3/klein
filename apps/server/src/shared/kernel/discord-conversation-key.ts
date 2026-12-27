export type DiscordConversationKey = { readonly kind: "discord"; readonly channelId: string };

export function serializeDiscordConversationKey(key: DiscordConversationKey): string {
  return `discord:${encodeURIComponent(key.channelId)}`;
}

export function isDiscordConversationKey(value: unknown): value is DiscordConversationKey {
  if (typeof value !== "object" || value === null) return false;
  const key = value as Partial<DiscordConversationKey>;
  return key.kind === "discord" && typeof key.channelId === "string" && key.channelId.length > 0;
}

export function isSameDiscordConversationKey(
  a: DiscordConversationKey,
  b: DiscordConversationKey,
): boolean {
  return a.kind === b.kind && a.channelId === b.channelId;
}
