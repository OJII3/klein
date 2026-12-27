import type {
  DiscordAccess,
  DiscordAccessTarget,
  DiscordGuildAccessRule,
} from "../domain/discord-access-policy";
import type { DiscordChannelLink } from "../domain/discord-channel-link";

const ACCESS_LABELS: Readonly<Record<DiscordAccess, string>> = {
  allow: "allowed",
  deny: "denied",
  owner: "owner",
};

export interface DiscordAllowedChannelListDependencies {
  readonly getGuildRule: (guildId: string) => DiscordGuildAccessRule | undefined;
  readonly resolveAccess: (target: DiscordAccessTarget) => DiscordAccess;
  readonly resolveChannelOwner?: (target: {
    readonly channelId: string;
    readonly threadId?: string;
  }) => string | undefined;
  readonly listChannelLinks?: (guildId: string) => readonly DiscordChannelLink[];
}

function formatLinkedUser(access: DiscordAccess, userId: string): string {
  return access === "owner" ? `owner: <@${userId}>` : `user: <@${userId}>`;
}

function formatAccessLabel(access: DiscordAccess, linkedUserId: string | undefined): string {
  return linkedUserId ? formatLinkedUser(access, linkedUserId) : ACCESS_LABELS[access];
}

function channelTargetKey(channelId: string, threadId?: string): string {
  return `${channelId}:${threadId ?? ""}`;
}

export interface DiscordAllowedChannelListInput {
  readonly guildId: string;
  readonly userId: string;
  readonly userIsBot?: boolean;
}

export function buildAllowedDiscordChannelLines(
  input: DiscordAllowedChannelListInput,
  dependencies: DiscordAllowedChannelListDependencies,
): readonly string[] {
  const guildRule = dependencies.getGuildRule(input.guildId);
  const resolve = (target: { channelId: string; threadId?: string }): DiscordAccess =>
    dependencies.resolveAccess({
      guildId: input.guildId,
      userId: input.userId,
      ...(input.userIsBot === undefined ? {} : { userIsBot: input.userIsBot }),
      ...target,
    });

  const lines: string[] = ["### 許可されたチャンネルとスレッド"];
  if (guildRule?.access) {
    lines.push(`ギルド全体: ${ACCESS_LABELS[guildRule.access]}`);
  }

  let listed = 0;
  const listedTargets = new Set<string>();

  for (const [channelId, channelRule] of Object.entries(guildRule?.channels ?? {})) {
    const channelAccess = resolve({ channelId });
    const channelAllowed = channelAccess !== "deny";
    if (channelAllowed) {
      const ownerId = dependencies.resolveChannelOwner?.({ channelId });
      lines.push(`・<#${channelId}> (${formatAccessLabel(channelAccess, ownerId)})`);
      listedTargets.add(channelTargetKey(channelId));
      listed += 1;
    }

    for (const threadId of Object.keys(channelRule.threads ?? {})) {
      const threadAccess = resolve({ channelId, threadId });
      if (threadAccess === "deny") continue;
      const ownerId = dependencies.resolveChannelOwner?.({ channelId, threadId });
      const threadLabel = formatAccessLabel(threadAccess, ownerId);
      lines.push(
        channelAllowed
          ? `　└ <#${threadId}> (${threadLabel})`
          : `・<#${channelId}> / <#${threadId}> (${threadLabel})`,
      );
      listedTargets.add(channelTargetKey(channelId, threadId));
      listed += 1;
    }
  }

  for (const link of dependencies.listChannelLinks?.(input.guildId) ?? []) {
    const target = {
      channelId: link.channelId,
      ...(link.threadId ? { threadId: link.threadId } : {}),
    };
    if (listedTargets.has(channelTargetKey(link.channelId, link.threadId))) continue;
    const access = resolve(target);
    if (access === "deny") continue;
    const reference = `<#${link.threadId ?? link.channelId}>`;
    lines.push(`・${reference} (${formatAccessLabel(access, link.userId)})`);
    listed += 1;
  }

  if (listed === 0) {
    lines.push(
      guildRule?.access === "deny" || !guildRule
        ? "明示的に許可されたチャンネルやスレッドはありません。"
        : "個別に許可されたチャンネルやスレッドはありません。",
    );
  }

  return lines;
}

export interface DiscordChannelAccessStatusInput {
  readonly guildId: string;
  readonly channelId: string;
  readonly threadId?: string;
  readonly userId: string;
  readonly userIsBot?: boolean;
}

export interface DiscordChannelAccessStatusDependencies {
  readonly getGuildRule: (guildId: string) => DiscordGuildAccessRule | undefined;
  readonly resolveAccess: (target: DiscordAccessTarget) => DiscordAccess;
  readonly resolveChannelOwner?: (target: {
    readonly channelId: string;
    readonly threadId?: string;
  }) => string | undefined;
}

export function buildDiscordChannelAccessStatusLines(
  input: DiscordChannelAccessStatusInput,
  dependencies: DiscordChannelAccessStatusDependencies,
): readonly string[] {
  const access = dependencies.resolveAccess({
    guildId: input.guildId,
    channelId: input.channelId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    userId: input.userId,
    ...(input.userIsBot === undefined ? {} : { userIsBot: input.userIsBot }),
  });
  const ownerId = dependencies.resolveChannelOwner?.({
    channelId: input.channelId,
    ...(input.threadId ? { threadId: input.threadId } : {}),
  });
  const guildRule = dependencies.getGuildRule(input.guildId);
  const channelRule = guildRule?.channels?.[input.channelId];
  const threadRule = input.threadId ? channelRule?.threads?.[input.threadId] : undefined;

  let source: string;
  if (ownerId) {
    source = "ユーザーリンク";
  } else if (threadRule?.access) {
    source = "このスレッドの個別ルール";
  } else if (channelRule?.access) {
    source = input.threadId ? "親チャンネルのルール" : "このチャンネルの個別ルール";
  } else if (guildRule?.access) {
    source = "サーバー全体のルール";
  } else {
    source = "既定設定";
  }

  return [
    "### この場所のアクセス状態",
    `実効アクセス: ${ACCESS_LABELS[access]}`,
    `設定元: ${source}`,
    `ユーザーリンク: ${ownerId ? formatLinkedUser(access, ownerId) : "なし"}`,
  ];
}
