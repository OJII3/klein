import type { ExtensionFactory, ToolDefinition } from "@earendil-works/pi-coding-agent";

import { createHostBashTool } from "./host";
import { createSandboxedBashTool, type SandboxDns } from "./sandbox";
import type { BinaryResolver, ShellLimits, WorkerBashShell } from "./types";

export interface WorkerBashExtensionOptions {
  readonly hostEnvironment?: Readonly<Record<string, string | undefined>>;
  readonly workerEnvironment?: Readonly<Record<string, string>>;
  readonly hostEnvironmentVariables?: readonly string[];
  readonly piSessionEnvironmentVariables?: readonly string[];
  readonly secretMountPath?: string;
  /** Security: Values are exported to every command in this shell; pass only per-session secrets. */
  readonly secretEnvironment?: Readonly<Record<string, string>>;
  readonly userName?: string;
  readonly binaryResolver?: BinaryResolver;
  readonly resolveDns?: () => SandboxDns;
  readonly limits?: ShellLimits;
}

/**
 * Why: Registers a `bash` tool under the built-in tool's name so Pi replaces the
 * built-in shell with the host or sandboxed backend without extra tool wiring.
 */
export function createWorkerBashExtension(
  shell: WorkerBashShell,
  options: WorkerBashExtensionOptions = {},
): ExtensionFactory {
  return (pi) => {
    const tool: ToolDefinition =
      shell.kind === "host"
        ? createHostBashTool(shell.homeDirectory, {
            hostEnvironment: options.hostEnvironment,
            workerEnvironment: options.workerEnvironment,
            hostEnvironmentVariables: options.hostEnvironmentVariables,
            piSessionEnvironmentVariables: options.piSessionEnvironmentVariables,
            secretEnvironment: options.secretEnvironment,
          })
        : createSandboxedBashTool(shell.environment, {
            hostEnvironment: options.hostEnvironment,
            secretMountPath: options.secretMountPath,
            secretEnvironment: options.secretEnvironment,
            userName: options.userName,
            binaryResolver: options.binaryResolver,
            resolveDns: options.resolveDns,
            limits: options.limits,
          });
    pi.registerTool(tool);
  };
}
