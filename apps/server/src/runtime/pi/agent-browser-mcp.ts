import { existsSync, mkdirSync, renameSync } from "node:fs";
import { resolve } from "node:path";

import type { AgentRole } from "@agents/core/agent-role";
import { userEnvironmentKey, type UserEnvironment } from "@shared/io/user-environment";

/**
 * Security: Browser use reaches the open web and local services, so it stays limited to
 * workers whose conversation belongs to a linked Discord user. The conversation
 * agent delegates browsing to a worker instead of holding a browser itself.
 */
export function enablesAgentBrowser(role: AgentRole, browserUserId: string | undefined): boolean {
  return role.kind === "worker" && browserUserId !== undefined;
}

/** Why: The profile dir keeps cookies, storage, and service workers between runs. */
export function agentBrowserProfileDirectory(environment: UserEnvironment): string {
  return resolve(environment.credentialsDirectory, "browser");
}

/** Why: Moves a profile written before per-user environments so existing logins survive. */
export function migrateLegacyAgentBrowserProfile(
  agentDir: string,
  environment: UserEnvironment,
): string {
  const profileDirectory = agentBrowserProfileDirectory(environment);
  const legacyDirectory = resolve(
    agentDir,
    "browser-profiles",
    userEnvironmentKey(environment.userId),
  );
  if (!existsSync(profileDirectory) && existsSync(legacyDirectory)) {
    mkdirSync(environment.credentialsDirectory, { recursive: true, mode: 0o700 });
    renameSync(legacyDirectory, profileDirectory);
  }
  return profileDirectory;
}

/** Why: Keeps one browser daemon per linked Discord user across Klein sessions. */
export function agentBrowserSessionName(userId: string): string {
  return `discord-user-${userEnvironmentKey(userId)}`;
}
