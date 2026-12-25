export type AccessLevel = "allow" | "deny" | "owner";

export function isAccessAllowed(level: AccessLevel, ownerSession: boolean): boolean {
  return level === "allow" || (level === "owner" && ownerSession);
}

export type AccessScope = "public" | `owner:${string}` | `user:${string}`;

export const PUBLIC_ACCESS_SCOPE: AccessScope = "public";

export function ownerAccessScope(userId: string): AccessScope {
  return `owner:${userId}`;
}

export function userAccessScope(userId: string): AccessScope {
  return `user:${userId}`;
}

export function parseAccessScope(value: unknown): AccessScope | undefined {
  if (value === PUBLIC_ACCESS_SCOPE) return PUBLIC_ACCESS_SCOPE;
  if (typeof value !== "string") return undefined;
  for (const prefix of ["owner:", "user:"] as const) {
    if (!value.startsWith(prefix)) continue;
    const userId = value.slice(prefix.length);
    if (userId.length === 0) return undefined;
    return `${prefix}${userId}`;
  }
  return undefined;
}

export function accessScopeUserId(scope: AccessScope | undefined): string | undefined {
  if (!scope) return undefined;
  for (const prefix of ["owner:", "user:"] as const) {
    if (scope.startsWith(prefix)) return scope.slice(prefix.length);
  }
  return undefined;
}

/**
 * Security: Bystanders share the owner access scope but must not receive owner-only
 * capabilities, so an owner scope without owner features is never treated as the owner.
 */
export function isOwnerScopeWithoutFeatures(
  accessScope: AccessScope | undefined,
  ownerFeaturesAllowed: boolean,
): boolean {
  return accessScope?.startsWith("owner:") === true && !ownerFeaturesAllowed;
}

/**
 * Security: Owner-scoped work without owner features must not act as the owner, so
 * capabilities derived from a scope also require ownerFeaturesAllowed for owner scopes.
 */
export function resolveAccessScopeUserId(
  scope: AccessScope | undefined,
  ownerFeaturesAllowed: boolean,
): string | undefined {
  const userId = accessScopeUserId(scope);
  if (userId === undefined) return undefined;
  if (isOwnerScopeWithoutFeatures(scope, ownerFeaturesAllowed)) return undefined;
  return userId;
}

export function isOwnerAccessScope(scope: string | undefined, userId: string | undefined): boolean {
  return userId !== undefined && scope === ownerAccessScope(userId);
}

export interface ConversationPrincipalInput {
  readonly accessScope?: AccessScope | undefined;
  readonly ownerUserId?: string | undefined;
  readonly ownerFeaturesAllowed: boolean;
}

export interface ConversationPrincipal {
  readonly accessScope: AccessScope | undefined;
  readonly ownerFeaturesAllowed: boolean;
  readonly ownerUserId: string | undefined;
  readonly ownerScopeWithoutFeatures: boolean;
  readonly hasPrivateScope: boolean;
}

/**
 * Security: Owner features require both an admission decision and a configured owner, and a
 * bystander who shares the owner scope must never be treated as the owner. Resolve these
 * rules once so every conversation path derives the same capabilities.
 */
export function resolveConversationPrincipal(
  input: ConversationPrincipalInput,
): ConversationPrincipal {
  const ownerFeaturesAllowed = input.ownerFeaturesAllowed && input.ownerUserId !== undefined;
  return {
    accessScope: input.accessScope,
    ownerFeaturesAllowed,
    ownerUserId: ownerFeaturesAllowed ? input.ownerUserId : undefined,
    ownerScopeWithoutFeatures: isOwnerScopeWithoutFeatures(input.accessScope, ownerFeaturesAllowed),
    // Why: an absent scope is not private; callers that default the scope check it separately.
    hasPrivateScope: input.accessScope !== undefined && input.accessScope !== PUBLIC_ACCESS_SCOPE,
  };
}
