import {
  accessScopeUserId,
  isOwnerAccessScope,
  PUBLIC_ACCESS_SCOPE,
  type AccessScope,
} from "@shared/model/access";

import { isAccessAllowed, type AccessLevel } from "./access-level";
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
  /** Why: a direct message has no channel link for a stored scope to match. */
  allowsAccessScope(target: DiscordAccessTarget, accessScope: AccessScope): boolean;
  isBotChannel?(target: DiscordAccessTarget): boolean;
}

function isOwner(ownerUserId: string | undefined, target: DiscordAccessTarget): boolean {
  return !!ownerUserId && target.userId === ownerUserId && !target.userIsBot;
}

function isBotLinkedOwner(
  linkedOwner: string | undefined,
  selfUserId: (() => string | undefined) | undefined,
): boolean {
  const botUserId = selfUserId?.();
  return Boolean(botUserId && linkedOwner === botUserId);
}

function resolveAccess(
  configuration: DiscordAccessConfiguration,
  rules: DiscordAccessRules | undefined,
  ownerUserId: string | undefined,
  resolveChannelOwner: DiscordChannelOwnerResolver | undefined,
  selfUserId: (() => string | undefined) | undefined,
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
    return linkedOwner === ownerUserId || isBotLinkedOwner(linkedOwner, selfUserId)
      ? "owner"
      : "allow";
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
      selfUserId,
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
    return linkedUser === target.userId ? linkedUser : undefined;
  };

  const resolveAdmission = (target: DiscordAccessTarget): DiscordAdmission => {
    const access = resolveAccess(
      configuration,
      rules,
      ownerUserId,
      resolveChannelOwner,
      selfUserId,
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

  const canReceive = (target: DiscordAccessTarget): boolean =>
    isAccessAllowed(
      resolveAccess(
        configuration,
        rules,
        ownerUserId,
        resolveChannelOwner,
        selfUserId,
        resolveDmDecision,
        target,
      ),
      canUseOwnerFeatures(target),
    );

  const allowsAccessScope = (target: DiscordAccessTarget, accessScope: AccessScope): boolean => {
    if (accessScope === PUBLIC_ACCESS_SCOPE) {
      return (
        resolveAccess(
          configuration,
          rules,
          ownerUserId,
          resolveChannelOwner,
          selfUserId,
          resolveDmDecision,
          target,
        ) === "allow"
      );
    }

    if (accessScope.startsWith("owner:")) {
      return (
        isOwnerAccessScope(accessScope, ownerUserId) &&
        canUseOwnerFeatures({ ...target, userId: ownerUserId, userIsBot: false })
      );
    }

    const userId = accessScopeUserId(accessScope);
    if (userId === undefined) return false;
    const userTarget = { ...target, userId, userIsBot: false };
    if (!target.guildId) return canReceive(userTarget);
    return resolveLinkedUser(userTarget) === userId;
  };

  return {
    canReceive,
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
        selfUserId,
        resolveDmDecision,
        target,
      ),
    canUseOwnerFeatures,
    resolveLinkedUser,
    allowsAccessScope,
    isBotChannel(target) {
      if (!target.guildId) return false;
      const linkedOwner = resolveChannelOwner?.({
        guildId: target.guildId,
        channelId: target.channelId,
        ...(target.threadId ? { threadId: target.threadId } : {}),
      });
      return isBotLinkedOwner(linkedOwner, selfUserId);
    },
  };
}
