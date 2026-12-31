export type AccessLevel = "allow" | "deny" | "owner";

export function isAccessAllowed(level: AccessLevel, ownerSession: boolean): boolean {
  return level === "allow" || (level === "owner" && ownerSession);
}
