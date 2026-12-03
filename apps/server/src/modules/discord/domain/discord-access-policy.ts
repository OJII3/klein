import { isAccessAllowed, type AccessLevel } from "@shared/access";

import type { DiscordChannelLinkTarget } from "./discord-channel-link";

export type DiscordAccess = AccessLevel;

export type DiscordDmAccess = DiscordAccess | "approval";

export type DiscordAccessRuleLevel = "allow" | "deny";

export type DiscordDmAccessDecision = "allow" | "deny";

export type DiscordDmAccessDecisionResolver = (
  userId: string,
) => DiscordDmAccessDecision | undefined;

export interface DiscordThreadAccessRule {
  readonly access?: DiscordAccessRuleLevel;
}

export interface DiscordChannelAccessRule {
  readonly access?: DiscordAccessRuleLevel;
  readonly threads?: Readonly<Record<string, DiscordThreadAccessRule>>;
}

export interface DiscordGuildAccessRule {
  readonly access?: DiscordAccessRuleLevel;
  readonly channels?: Readonly<Record<string, DiscordChannelAccessRule>>;
}

export interface DiscordAccessConfiguration {
  readonly default: DiscordAccess;
  readonly directMessages: DiscordDmAccess;
}

export interface DiscordAccessRules {
  getGuildRule(guildId: string): DiscordGuildAccessRule | undefined;
}

export type DiscordChannelOwnerResolver = (target: DiscordChannelLinkTarget) => string | undefined;

export interface DiscordAccessTarget {
  readonly guildId?: string;
  /** The guild channel, or the parent channel when the target is a thread. */
  readonly channelId: string;
  readonly threadId?: string;
  readonly userId?: string;
  readonly userIsBot?: boolean;
}

/**
 * Why: the message path admits a non-owner human into an owner channel, while interaction,
 * reaction, choice, and voice paths keep using `canReceive` and deny that sender.
 */
export type DiscordAdmission = "owner" | "dm" | "linked" | "public" | "bystander" | "denied";

export interface DiscordAccessPolicy {
  canReceive(target: DiscordAccessTarget): boolean;
  /** Why: the message path needs a separate gate so bystanders reach only the owner session. */
  canReceiveMessage(target: DiscordAccessTarget): boolean;
  resolveAdmission(target: DiscordAccessTarget): DiscordAdmission;
  resolveAccess(target: DiscordAccessTarget): DiscordAccess;
  canUseOwnerFeatures(target: DiscordAccessTarget): boolean;
  resolveLinkedUser(target: DiscordAccessTarget): string | undefined;
}

function isOwner(ownerUserId: string | undefined, target: DiscordAccessTarget): boolean {
  return !!ownerUserId && target.userId === ownerUserId && !target.userIsBot;
}

function resolveAccess(
  configuration: DiscordAccessConfiguration,
  rules: DiscordAccessRules | undefined,
  ownerUserId: string | undefined,
  resolveChannelOwner: DiscordChannelOwnerResolver | undefined,
  resolveDmDecision: DiscordDmAccessDecisionResolver | undefined,
  target: DiscordAccessTarget,
): DiscordAccess {
  if (!target.guildId) {
    if (isOwner(ownerUserId, target)) return "owner";
    switch (configuration.directMessages) {
      case "allow":
        return "allow";
      case "owner":
      case "deny":
        return "deny";
      case "approval":
        return !target.userIsBot &&
          target.userId !== undefined &&
          resolveDmDecision?.(target.userId) === "allow"
          ? "allow"
          : "deny";
    }
  }

  const linkedOwner = resolveChannelOwner?.({
    guildId: target.guildId,
    channelId: target.channelId,
    ...(target.threadId ? { threadId: target.threadId } : {}),
  });
  if (linkedOwner) {
    return linkedOwner === ownerUserId ? "owner" : "allow";
  }

  const guildRule = rules?.getGuildRule(target.guildId);
  const channelRule = guildRule?.channels?.[target.channelId];
  const threadRule = target.threadId ? channelRule?.threads?.[target.threadId] : undefined;

  return threadRule?.access ?? channelRule?.access ?? guildRule?.access ?? configuration.default;
}

export function createDiscordAccessPolicy(
  configuration: DiscordAccessConfiguration,
  ownerUserId?: string,
  rules?: DiscordAccessRules,
  resolveChannelOwner?: DiscordChannelOwnerResolver,
  selfUserId?: () => string | undefined,
  resolveDmDecision?: DiscordDmAccessDecisionResolver,
): DiscordAccessPolicy {
  const canUseOwnerFeatures = (target: DiscordAccessTarget): boolean =>
    resolveAccess(
      configuration,
      rules,
      ownerUserId,
      resolveChannelOwner,
      resolveDmDecision,
      target,
    ) === "owner" && isOwner(ownerUserId, target);

  const resolveLinkedUser = (target: DiscordAccessTarget): string | undefined => {
    if (target.userIsBot || !target.guildId || !target.userId) return undefined;
    const linkedUser = resolveChannelOwner?.({
      guildId: target.guildId,
      channelId: target.channelId,
      ...(target.threadId ? { threadId: target.threadId } : {}),
    });
    // Why: the bot never authors an inbound message, so a location linked to the bot runs every human speaker in the bot's private session.
    if (linkedUser && linkedUser === selfUserId?.()) return linkedUser;
    return linkedUser === target.userId ? linkedUser : undefined;
  };

  const resolveAdmission = (target: DiscordAccessTarget): DiscordAdmission => {
    const access = resolveAccess(
      configuration,
      rules,
      ownerUserId,
      resolveChannelOwner,
      resolveDmDecision,
      target,
    );
    if (access === "deny") return "denied";
    if (!target.guildId) {
      if (isOwner(ownerUserId, target)) return "owner";
      return configuration.directMessages === "approval" ? "dm" : "public";
    }
    if (access === "allow") return resolveLinkedUser(target) ? "linked" : "public";

    // Why: without a configured owner there is no way to tell the owner from a bystander.
    if (!ownerUserId) return "denied";
    if (isOwner(ownerUserId, target)) return "owner";
    // Security: a non-owner human joins only as a bystander, never as the owner session.
    if (!target.userId || target.userIsBot) return "denied";
    return "bystander";
  };

  return {
    canReceive(target) {
      return isAccessAllowed(
        resolveAccess(
          configuration,
          rules,
          ownerUserId,
          resolveChannelOwner,
          resolveDmDecision,
          target,
        ),
        canUseOwnerFeatures(target),
      );
    },
    canReceiveMessage(target) {
      if (
        !target.guildId &&
        configuration.directMessages === "approval" &&
        target.userId &&
        !target.userIsBot
      ) {
        return true;
      }
      return resolveAdmission(target) !== "denied";
    },
    resolveAdmission,
    resolveAccess: (target) =>
      resolveAccess(
        configuration,
        rules,
        ownerUserId,
        resolveChannelOwner,
        resolveDmDecision,
        target,
      ),
    canUseOwnerFeatures,
    resolveLinkedUser,
  };
}
