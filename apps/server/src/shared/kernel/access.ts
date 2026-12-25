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
 * Security: Owner-scoped work without owner features must not act as the owner, so
 * capabilities derived from a scope also require ownerFeaturesAllowed for owner scopes.
 */
export function resolveAccessScopeUserId(
  scope: AccessScope | undefined,
  ownerFeaturesAllowed: boolean,
): string | undefined {
  const userId = accessScopeUserId(scope);
  if (userId === undefined) return undefined;
  if (scope?.startsWith("owner:") && !ownerFeaturesAllowed) return undefined;
  return userId;
}

export function isOwnerAccessScope(scope: string | undefined, userId: string | undefined): boolean {
  return userId !== undefined && scope === ownerAccessScope(userId);
}
