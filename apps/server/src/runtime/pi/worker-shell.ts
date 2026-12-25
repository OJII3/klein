import { homedir } from "node:os";

import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_SECRET_MOUNT_PATH,
  createWorkerBashExtension,
  type BinaryResolver,
  type SandboxCommandOptions,
  type SandboxDns,
  type ShellCommandOptions,
  type ShellLimits,
  type WorkerBashExtensionOptions,
  type WorkerBashShell,
} from "@klein/pi-sandboxed-shell";

import type { AgentRole } from "@agents/core/agent-role";
import { userEnvironmentKey, type UserEnvironment } from "@shared/io/user-environment";

export type WorkerShell = WorkerBashShell;

export function hostHomeDirectory(): string {
  return homedir();
}

/**
 * Why: An owner worker runs on the host so it can use the owner's repositories,
 * dotfiles, and installed CLIs. Every other worker stays in its linked user's
 * bubblewrap sandbox. Both need the linked user's environment for the browser
 * profile and secret storage.
 */
export function resolveWorkerShell(input: {
  readonly role: AgentRole;
  readonly ownerFeaturesAllowed: boolean;
  readonly environment: UserEnvironment | undefined;
  readonly homeDirectory: string;
}): WorkerShell | undefined {
  if (input.role.kind !== "worker" || input.environment === undefined) return undefined;
  if (input.ownerFeaturesAllowed) return { kind: "host", homeDirectory: input.homeDirectory };
  return { kind: "sandbox", environment: input.environment };
}

export function workerShellCwd(shell: WorkerShell | undefined): string {
  if (shell === undefined) return process.cwd();
  return shell.kind === "host" ? shell.homeDirectory : shell.environment.workspaceDirectory;
}

/** Format: Sandbox shells present the linked user as a Discord-scoped Unix user. */
export function workerShellUserName(environment: Pick<UserEnvironment, "userId">): string {
  return `discord-${userEnvironmentKey(environment.userId)}`;
}

export interface WorkerShellBashOptions {
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly workerEnvironment?: Readonly<Record<string, string>>;
  readonly hostEnvironmentVariables?: readonly string[];
  readonly piSessionEnvironmentVariables?: readonly string[];
  readonly secretEnvironment?: Readonly<Record<string, string>>;
  readonly binaryResolver?: BinaryResolver;
  readonly resolveDns?: () => SandboxDns;
  readonly limits?: ShellLimits;
}

export function createWorkerShellBashExtension(
  shell: WorkerShell,
  options: WorkerShellBashOptions = {},
): ExtensionFactory {
  const extensionOptions: WorkerBashExtensionOptions = {
    hostEnvironment: options.hostEnvironment,
    workerEnvironment: options.workerEnvironment,
    hostEnvironmentVariables: options.hostEnvironmentVariables,
    piSessionEnvironmentVariables: options.piSessionEnvironmentVariables,
    secretEnvironment: options.secretEnvironment,
    secretMountPath: DEFAULT_SECRET_MOUNT_PATH,
    ...(shell.kind === "sandbox" ? { userName: workerShellUserName(shell.environment) } : {}),
    binaryResolver: options.binaryResolver,
    resolveDns: options.resolveDns,
    limits: options.limits,
  };
  return createWorkerBashExtension(shell, extensionOptions);
}

export function workerSandboxCommandOptions(
  environment: Pick<UserEnvironment, "userId">,
  options: ShellCommandOptions = {},
): SandboxCommandOptions {
  return {
    ...options,
    userName: workerShellUserName(environment),
    secretMountPath: DEFAULT_SECRET_MOUNT_PATH,
  };
}
